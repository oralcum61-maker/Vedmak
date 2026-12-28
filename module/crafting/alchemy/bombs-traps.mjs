// Бомбы, ловушки, клей, воспламенение газа и алхимические составы-препараты (корник стр. 166, 250–255).

import { ALCHEMY_KINDS } from "../../config/crafting.mjs";
import { resolveActor, asGM, registerGMHandler, userOwnsAny, findRecentMessage, notifyUser, actorVisibleOnScene } from "../../core/sockets.mjs";
import { registerChatAction } from "../../core/chat-actions.mjs";
import { tokenDistance, actorToken, defaultMessageMode, proxyMessageMode } from "../../combat/common.mjs";
import { parseArea, parseZoneDuration, zonesAvailable, placeZone, createZone, moveZone, zoneTokens, zoneTokensInScene, pointInZone, resolveZoneLevelId, ZONE_COLORS, removeZones } from "../../combat/zones.mjs";
import { sameOrVisibleLevel, tokenDistance3D, levelBaseElevation, tokenElevation } from "../../core/levels.mjs";
import { zoneAuraFor } from "../../config/magic.mjs";
import { manualDamage, executeManualDamageAsGM, DAMAGE_STATUSES, MAX_PLAYER_MANUAL_DAMAGE } from "../../combat/manual.mjs";
import { applyStatus } from "../../combat/damage.mjs";
import { defend } from "../../combat/defense.mjs";
import { alchemyAuto, rollCount } from "../../config/alchemy-auto.mjs";
import { peEnabled, peNorm, ANTIVENOMS } from "../../config/performance-enhancing.mjs";
import { rollStunSave } from "../../combat/saves.mjs";
import { inCombat, spendOne, esc } from "../../util.mjs";
import { equippedProstheses, prostheticStats, wearProsthesis, wearLine } from "../../combat/prosthetics.mjs";
import {
  card, enduranceCheck, physiqueCheck, baseAlchemyName, canTriggerAlchemyCard, activeCardActions, markAlchemyCardFlag,
  statusLabel, roundsText, spanText, TRIGGER_KEYS, alchemyEffect, scatterOffset
} from "./common.mjs";
export { scatterOffset };
import { applyAntivenom, coatWeapon } from "./oils-antivenoms.mjs";

const { DialogV2 } = foundry.applications.api;

/* ------------------------------- Применить ------------------------------- */

/** Составы, которые наносят на рану, на цель или дают понюхать: цель — выбранный токен или сам персонаж. */
export async function applyPreparation(actor, item, { skipDialog = false, weaponId = null, targetActor = null, mod = 0 } = {}) {
  const s = item.system;
  const auto = alchemyAuto(item.name) ?? {};
  // Противоядия хоумрула «Расширенная алхимия»: Первая помощь СЛ 10, доза тратится ТОЛЬКО при успехе или фамбле
  const antivenom = peEnabled() ? ANTIVENOMS[peNorm(item.name)] : null;
  if (antivenom) return applyAntivenom(actor, item, antivenom, { skipDialog, targetActor, mod });
  // Яд на клинок (чёрный, трупный, бурое/кринфридское масло, зангвебарский яд): окно выбора оружия
  if (auto.coat) {
    const chosen = await coatWeapon(actor, item, auto.coat, { skipDialog, weaponId });
    if (chosen !== "target") return chosen;
  }
  const chosenTarget = targetActor ?? (auto.selfOnly ? null : ([...game.user.targets][0]?.actor ?? null));
  if (auto.needTarget && (!chosenTarget || chosenTarget === actor)) {
    return ui.notifications.warn(`«${item.name}»: выберите цель — на себя не применяется.`);
  }
  const target = chosenTarget ?? actor;
  const lines = [`${target === actor ? actor.name : `${actor.name} → ${target.name}`}: ${s.effect}`];
  const rolls = [];
  if (target.isOwner) lines.push(...await preparationOnTarget(target, s.use, item, { self: target === actor, rolls }));
  else {
    // Чужая цель (порошок на раненого товарища): состояние меняет ведущий — по предмету отправителя, а не по запросу
    if (!game.users.activeGM) return ui.notifications.warn("Нужен ведущий в игре: состав на чужую цель накладывает он.");
    // Заряд тратит тоже ведущий — после применения: иначе последний заряд исчез бы раньше, чем он прочтёт предмет
    await asGM("alchemyPreparation", { actorUuid: actor.uuid, itemId: item.id, targetUuid: target.token?.uuid ?? target.uuid });
    lines.push("Действие на цель применяет ведущий.");
  }
  if (target.isOwner) await spendOne(item);
  return card(actor, item.name, lines, { subtitle: ALCHEMY_KINDS[s.kind], rolls, flags: { fx: { kind: "apply" } } });
}

/** Снять и наложить состояния состава на цель, эффекты справочника. @returns {string[]} строки карточки */
async function preparationOnTarget(target, use, item, { self = true, rolls = [] } = {}) {
  const lines = [];
  const auto = alchemyAuto(item?.name) ?? {};
  for (const st of new Set([...(use.removeStatuses ?? []), ...(auto.removeStatuses ?? [])])) {
    if (target.statuses.has(st)) {
      await target.toggleStatusEffect(st, { active: false });
      lines.push(`Снято: ${statusLabel(st)}.`);
    }
  }
  if (use.status) {
    await applyStatus(target, use.status, use.statusRounds);
    lines.push(`Эффект: ${statusLabel(use.status)}.`);
  }
  for (const st of [auto.targetStatus ?? []].flat()) {
    await applyStatus(target, st);
    lines.push(`Эффект: ${statusLabel(st)}.`);
  }
  // Бросок срока без эффекта на персонаже («Могила Адды» — 1d10 дней для продуктов или трупа)
  if (auto.rollDays) {
    const r = await new Roll(String(auto.rollDays)).evaluate();
    rolls.push(r);
    lines.push(`Срок сохранности: ${r.total} дн.`);
  }
  // Щелочной порошок: кислота «Раны в живот» больше не жжёт
  if (auto.neutralizeAcid) {
    const burning = (target.itemTypes.critWound ?? []).filter(w => w.system.mods?.acid && !w.flags?.vedmak?.acidNeutralized);
    if (burning.length) await target.updateEmbeddedDocuments("Item", burning.map(w => ({ _id: w.id, "flags.vedmak.acidNeutralized": true })));
    lines.push(burning.length ? `Кислота нейтрализована: ${burning.map(w => w.name).join(", ")} больше не жжёт.` : "Кислотной раны нет — порошок только на одну порцию кислоты.");
  }
  // Обеззараживающая жидкость: метка на персонаже до заживления ран — её читает «Дни отдыха» (combat/manual.mjs)
  if (auto.disinfect && item) {
    const had = target.effects.some(e => e.flags?.vedmak?.disinfected);
    if (!had) {
      await target.createEmbeddedDocuments("ActiveEffect", [{ name: item.name, img: item.img,
        description: "Раны обработаны: +2 ПЗ в день отдыха с уходом, заживление каждого критического ранения на 2 дня короче.",
        flags: { vedmak: { disinfected: true } } }]);
    }
    lines.push(had ? "Раны уже обработаны — повторное применение не суммируется."
      : "Раны обработаны: +2 ПЗ в день отдыха с уходом, заживление критических ранений на 2 дня короче.");
  }
  // Пиявки (недуги BS): час лечения открывает сепсис для Первой помощи / Лечащего прикосновения; не чаще раза в 2 дня
  if (auto.leeches && item) {
    const cooldownDays = auto.leeches.cooldownDays ?? 2;
    const prev = target.effects.find(e => e.active && e.flags?.vedmak?.leeches);
    await alchemyEffect(target, item, {
      minutes: cooldownDays * 1440,
      triggers: { leeches: { sepsisTreated: true, overuse: !!prev } }
    });
    if (prev) lines.push(`Повторное применение раньше чем через ${cooldownDays} дн. — больной истощён из-за потери крови!`);
    else lines.push(`Рана с сепсисом обработана пиявками (1 ч): снова доступна Первая помощь и Лечащее прикосновение. Следующее применение — не раньше чем через ${cooldownDays} дн.`);
  }
  // Дыхание суккуба: на себя — +2 Соблазнение; в питьё другой цели — −5 к Сопротивлению убеждению против Соблазнения
  if (auto.succubusBreath && item) {
    const cfg = auto.succubusBreath;
    const changes = self
      ? [{ key: "system.skills.seduction.mod", type: "add", value: cfg.selfMod ?? 2, phase: "initial" }]
      : [{ key: "system.skills.resistCoercion.mod", type: "add", value: cfg.targetMod ?? -5, phase: "initial" }];
    const minutes = cfg.minutes ?? 60;
    await alchemyEffect(target, item, { changes, minutes });
    lines.push(self
      ? `Втерто в кожу: +${cfg.selfMod ?? 2} к Соблазнению (${spanText(0, minutes)}).`
      : `Подлито в питьё: ${cfg.targetMod ?? -5} против Соблазнения (${spanText(0, minutes)}); заметить в питье — Внимание СЛ 16.`);
  }
  // Хлороформ: испытание Уст с поправкой; провал — без сознания, пока не пройдёт испытание (кнопка в начале хода)
  if (auto.stunSave) {
    const msg = await rollStunSave(target, { mod: auto.stunSave.mod ?? 0, reason: item.name, applyStatus: false,
      outcomes: { ok: "Не подействовало", fail: statusLabel(auto.stunSave.status) } });
    const ok = msg?.flags?.vedmak?.save?.success;
    if (ok === false) {
      await alchemyEffect(target, item, { statuses: [auto.stunSave.status], triggers: { wakeSave: { mod: 0 } } });
      lines.push(`Испытание Уст провалено: ${statusLabel(auto.stunSave.status)}, пока не пройдёт испытание.`);
    } else if (ok) lines.push("Испытание Уст пройдено — не подействовало.");
  }
  // Эффект на время (пепельная мазь, быстрый огонь, обезболивающие травы, цитрусовая и летняя мази)
  const triggers = Object.fromEntries(TRIGGER_KEYS.filter(k => auto[k]).map(k => [k, foundry.utils.deepClone(auto[k])]));
  delete triggers.wakeSave;
  delete triggers.leeches;
  if (item && !auto.noEffect && !auto.leeches && !auto.succubusBreath
    && (auto.changes?.length || Object.keys(triggers).length) && !auto.stunSave) {
    const rounds = await rollCount(auto.rounds);
    const minutes = rounds ? 0 : await rollCount(auto.minutes) + 60 * await rollCount(auto.hours) + 1440 * await rollCount(auto.days);
    for (const st of auto.immune ?? []) {
      if (target.statuses.has(st)) { await target.toggleStatusEffect(st, { active: false }); lines.push(`Снято: ${statusLabel(st)}.`); }
    }
    const created = await alchemyEffect(target, item, { changes: foundry.utils.deepClone(auto.changes ?? []), rounds, minutes, triggers });
    if (created && (rounds || minutes)) lines.push(`Действует ${spanText(rounds, minutes)}.`);
  }
  if (auto.note) lines.push(auto.note);
  return lines;
}

// Ведущий: состав игрока на чужую цель. Отправитель должен владеть персонажем с этим составом; что снять и что
// наложить — из самого предмета
const applyingPreparations = new Set();

/** Что снимают книжные составы (и справочник alchemy-auto): только это игрок может снять с чужой цели. */
const PREP_REMOVABLE = new Set(["bleeding", "unconscious", "disoriented", "nauseated", "poisoned", "intoxicated", "hallucinating"]);


registerGMHandler("alchemyPreparation", async ({ actorUuid, itemId, targetUuid }, userId) => {
  const key = `${actorUuid}|${itemId}`;
  if (applyingPreparations.has(key)) return;
  const actor = resolveActor(actorUuid);
  const item = actor?.items.get(itemId);
  const target = resolveActor(targetUuid);
  if (!item || item.type !== "alchemical" || (item.system.quantity ?? 0) <= 0
    || !target || !["character", "monster"].includes(target.type)
    || item.system.use?.action !== "apply" || !userOwnsAny(userId, actor)) {
    return console.warn(`vedmak | отклонён состав на цель от ${game.users.get(userId)?.name ?? userId}`);
  }
  const user = game.users.get(userId);
  const validStatus = id => CONFIG.statusEffects.some(s => s.id === id);
  // Аудит R3 (SEC-6): предмет игрок может отредактировать сам, поэтому у игрока наложить можно только
  // боевые несмертельные состояния, а снять — только то, что снимают книжные составы; цель — на сцене и видна.
  const okStatus = id => validStatus(id) && (user?.isGM || DAMAGE_STATUSES.includes(id));
  const okRemove = id => validStatus(id) && (user?.isGM || PREP_REMOVABLE.has(id));
  if (!user?.isGM && !userOwnsAny(userId, target) && !actorVisibleOnScene(target)) {
    return console.warn(`vedmak | отклонён состав на невидимую цель от ${user?.name ?? userId}`);
  }
  const use = {
    ...item.system.use,
    status: okStatus(item.system.use.status) ? item.system.use.status : "",
    removeStatuses: (item.system.use.removeStatuses ?? []).filter(okRemove)
  };
  applyingPreparations.add(key);
  try {
    await preparationOnTarget(target, use, item, { self: target === actor });
    await spendOne(item);
  } finally {
    applyingPreparations.delete(key);
  }
});

/** Хлороформ: испытание Уст в начале хода; успех — приходит в себя. */
registerChatAction("wakeSave", async (message, button) => {
  const actor = resolveActor(button?.dataset.actor) ?? resolveActor(button?.dataset.fallback);
  if (!actor?.isOwner) return ui.notifications.warn("Бросок делает владелец персонажа или ведущий.");
  const effect = actor.effects.find(e => e.active && e.flags?.vedmak?.wakeSave);
  const msg = await rollStunSave(actor, { mod: effect?.flags.vedmak.wakeSave.mod ?? 0, reason: effect?.name ?? "Очнуться", applyStatus: false,
    outcomes: { ok: "Очнулся", fail: "Без сознания" } });
  if (msg?.flags?.vedmak?.save?.success && effect) {
    await effect.delete();
    ui.notifications.info(`${actor.name} приходит в себя.`);
  }
});

/* ------------------------------ Бросок склянки ------------------------------ */

/** Цели в зоне: выбранные токены; если выбрана одна цель и есть радиус — все токены в радиусе от неё. */
function areaTargets(radius) {
  const targets = [...game.user.targets];
  if (targets.length !== 1 || !radius || !canvas?.ready) return targets.map(t => t.actor).filter(Boolean);
  const center = targets[0];
  return canvas.tokens.placeables.filter(t => t.actor && (game.user.isGM || !t.document.hidden)
    && sameOrVisibleLevel(center, t)
    && tokenDistance(center, t) <= radius).map(t => t.actor);
}

/**
 * Зона склянки или ловушки на сцене: круг или конус ставится мышью.
 * @returns {Promise<{victims: Actor[]}|null|false>} false — отменили, null — зоны недоступны
 */
async function zoneVictims(actor, name, u, effect, color = ZONE_COLORS.bomb, { excludeSelf = false, levelId = null } = {}) {
  const area = parseArea(u.area, { plainIsRadius: true });
  if (!area || !zonesAvailable()) return null;
  const effLevelId = levelId ?? resolveZoneLevelId([...(game.user.targets ?? [])], canvas?.level?.id ?? null);
  const placed = await placeZone(area, { name, color, levelId: effLevelId });
  if (placed?.cancelled) return false;
  if (!placed) return null;
  const shape = placed.shape;
  const zoneLvlId = placed.levelId ?? effLevelId;
  // Облака без урона (двимерит, «Лунная пыль», «Сон дракона») висят столько раундов, сколько сказано в описании
  const lingering = !(u.damage || u.status);
  const duration = lingering ? (await parseZoneDuration(effect.match(/\d+\s*(?:раунд|ход)\S*/)?.[0] ?? "")) : { instant: true };
  // Облако с аурой («Лунная пыль» проявляет невидимое) — ставит и снимает ведущий (magic/zone-effects.mjs)
  const auraDef = zoneAuraFor(name);
  const extra = { ...(auraDef ? { aura: { ...auraDef, value: 0, img: "" } } : {}), ...(alchemyAuto(name)?.zone ?? {}) };
  const region = await createZone(shape, { name, color, actor, itemName: name, duration, extra, levelId: zoneLvlId });
  // Конус из своей руки (ручная пушка) стрелка не задевает
  const exclude = excludeSelf ? actorToken(actor) : null;
  return { victims: zoneTokens(shape, { region, exclude, levelId: zoneLvlId }).map(t => t.actor), shape, region, levelId: zoneLvlId };
}

/**
 * Ручная пушка («Лавка Клауса и Нострадамуса»): бомба, собранная в протезе (час работы), подрывается полным ходом
 * конусом длиной в радиус бомбы; попадание — Атлетика. Взрыв отнимает у протеза 10 Надёжности, а без Надёжности
 * протез отлетает на 1d6 м (снимается).
 */
export async function handCannon(actor, mod) {
  const bombs = actor.itemTypes.alchemical.filter(i => i.system.kind === "bomb" && (i.system.quantity ?? 0) > 0);
  if (!bombs.length) return ui.notifications.warn("Нет бомбы: ручная пушка заряжается бомбой из снаряжения (собрать её в руке — час).");
  let bomb = bombs[0];
  if (bombs.length > 1) {
    const id = await DialogV2.wait({
      window: { title: mod.name }, classes: ["vedmak", "vedmak-dialog"],
      content: `<div class="vedmak-roll-dialog"><p>${esc(mod.system.effect)}</p><div class="form-group"><label>Бомба</label>
        <select name="bomb">${bombs.map(b => `<option value="${b.id}">${esc(b.name)} (${esc(b.system.use.area || "—")})</option>`).join("")}</select></div></div>`,
      buttons: [{ action: "ok", label: "Подорвать", default: true, callback: (e, b) => b.form.elements.bomb.value },
        { action: "cancel", label: "Отмена" }],
      rejectClose: false
    });
    if (!id || id === "cancel") return null;
    bomb = actor.items.get(id);
  }
  const u = bomb.system.use;
  const radius = Number(String(u.area).match(/\d+(?:[.,]\d+)?/)?.[0]?.replace(",", ".") ?? 0) || 2;
  const name = `${mod.name}: ${bomb.name}`;
  const zone = await zoneVictims(actor, name, { ...u, area: `конус ${radius} м` }, bomb.system.effect ?? "", ZONE_COLORS.bomb, { excludeSelf: true });
  if (zone === false) return null;
  const attack = await actor.rollSkill("athletics", { subtitle: `${name} (конус ${radius} м)` });
  // Передумали бросать — поставленный конус не нужен
  if (!attack) { if (zone?.region) await removeZones([zone.region]); return null; }
  await spendOne(bomb);
  const victims = zone?.victims ?? [...game.user.targets].map(t => t.actor).filter(Boolean);
  const lines = [bomb.system.effect, `Конус ${radius} м (радиус бомбы). Попадание — Атлетика.`];
  const buttons = [];
  if ((u.damage || u.status) && victims.length && (game.user.isGM || victims.every(v => v.isOwner))) {
    await manualDamage(victims, { formula: u.damage, reason: name, damageType: u.damageType, where: "all",
      status: u.status, statusChance: u.statusChance, statusRounds: u.statusRounds });
  } else if (u.damage || u.status) {
    lines.push(victims.length
      ? `Попали в конус: ${victims.map(v => v.name).join(", ")}. Нажмите кнопку ниже, чтобы применить урон.`
      : "Цели не выбраны: выберите пострадавших и нажмите кнопку ниже.");
    buttons.push({ action: "trapTrigger", label: victims.length ? "Урон по пострадавшим" : "Урон по выбранным целям" });
  }
  // Протез: тот, на котором стоит пушка, иначе первый надетый
  const pros = actor.items.get(mod.flags?.vedmak?.prosthesis) ?? equippedProstheses(actor)[0] ?? null;
  if (pros) {
    if (prostheticStats(actor, pros).reliability) lines.push(wearLine(pros, await wearProsthesis(actor, pros, 10)));
    else {
      const meters = (await new Roll("1d6").evaluate()).total;
      if (pros.system.equipped) await pros.update({ "system.equipped": false });
      lines.push(`${pros.name}: Надёжности нет — протез отлетает на ${meters} м в случайную сторону (снят).`);
    }
  }
  return card(actor, mod.name, lines, {
    subtitle: "Ручная пушка", buttons,
    flags: {
      zoneId: zone?.region?.id ?? null,
      sceneId: zone?.region?.parent?.id ?? null,
      fx: { kind: "throw" },
      ...(buttons.length ? { trap: { name, use: foundry.utils.deepClone(u), effect: bomb.system.effect, victims: victims.map(v => v.token?.uuid ?? v.uuid) } } : {})
    }
  });
}

/** Поправка дистанции броска склянки/бомбы (стр. 164, 166): сверх ¼ макс. дистанции — штраф. */
function throwRangePart(distMeters, maxMeters) {
  if (!Number.isFinite(distMeters) || !(maxMeters > 0) || distMeters <= maxMeters * 0.25) return null;
  const shown = Math.round(distMeters * 10) / 10;
  if (distMeters <= maxMeters * 0.5) return { label: `Средняя дистанция (${shown} м)`, value: -2 };
  if (distMeters <= maxMeters) return { label: `Дальняя дистанция (${shown} м)`, value: -4 };
  if (distMeters <= maxMeters * 2) return { label: `Экстремальная дистанция (${shown} м)`, value: -6 };
  return { label: `За пределом дистанции (${shown} м)`, value: -6 };
}

export async function throwItem(actor, item) {
  const s = item.system;
  const u = s.use;
  const body = actor.system.stats.body.total;
  // По корнику (стр. 166) дальность броска бомбы — Тел × 2 м (устаревшие карточки с «Тел×4 м» также приводим к Тел×2 м)
  const rawRange = String(u.range ?? "").trim();
  const rangeText = s.kind === "bomb" && (!rawRange || /^Тел\s*[×xх*]\s*4\s*м?$/i.test(rawRange))
    ? "Тел×2 м"
    : (rawRange || "Тел×2 м");
  const mult = Number(rangeText.match(/Тел\s*[×xх*]\s*(\d+)/i)?.[1] ?? 0);
  const meters = mult ? body * mult : Number(rangeText.match(/\d+/)?.[0] ?? 0);
  // Сначала — куда бросаем (зона на сцене), потом бросок: отмена зоны ничего не тратит
  const zone = await zoneVictims(actor, item.name, u, s.effect ?? "");
  if (zone === false) return null;

  const thrower = actorToken(actor);
  const firstTarget = [...game.user.targets][0] ?? null;
  const pxPerM = canvas?.ready && canvas.scene?.grid?.distance
    ? (canvas.scene.grid.size / canvas.scene.grid.distance) : 0;
  const aimCenter = zone?.shape
    ? { x: zone.shape.x, y: zone.shape.y }
    : (firstTarget?.center ? { x: firstTarget.center.x, y: firstTarget.center.y } : null);
  const aimElev = zone?.levelId
    ? levelBaseElevation(canvas?.scene, zone.levelId)
    : (firstTarget ? tokenElevation(firstTarget) : (thrower ? tokenElevation(thrower) : 0));
  const distM = thrower?.center && aimCenter && pxPerM > 0
    ? Math.hypot(Math.hypot(aimCenter.x - thrower.center.x, aimCenter.y - thrower.center.y) / pxPerM, Math.abs(aimElev - tokenElevation(thrower)))
    : (thrower && firstTarget ? (tokenDistance3D(thrower, firstTarget) ?? tokenDistance(thrower, firstTarget)) : null);
  const rangePart = throwRangePart(distM, meters);

  const baseDc = 16;
  const attack = await actor.rollSkill("athletics", {
    dc: baseDc,
    editDc: true,
    extraParts: rangePart ? [rangePart] : [],
    subtitle: `Бросок: ${item.name} (дистанция ${meters} м${distM !== null ? `, цель ~${Math.round(distM)} м` : ""})`
  });
  // Передумали бросать — поставленная зона не нужна
  if (!attack) { if (zone?.region) await removeZones([zone.region]); return null; }
  await spendOne(item);

  const radius = Number(String(u.area).match(/\d+(?:[.,]\d+)?/)?.[0]?.replace(",", ".") ?? 0);
  const effectiveDc = attack.dc ?? baseDc;
  const missed = !!(attack.fumble || (attack.dc !== null && (attack.total < effectiveDc || !attack.success)));
  const scatterRolls = [];
  let victims;
  const lines = [s.effect];

  if (missed) {
    const dirRoll = await new Roll("1d10").evaluate();
    const distRoll = await new Roll("1d6").evaluate();
    scatterRolls.push(dirRoll, distRoll);
    const offset = scatterOffset(dirRoll.total, distRoll.total, { from: thrower?.center ?? null, to: aimCenter });
    lines.push(`Промах (СЛ ${effectiveDc}): разброс 1d10 → ${offset.label}, 1d6 → ${distRoll.total} м.`);
    if (zone?.shape && pxPerM > 0) {
      const newShape = {
        ...zone.shape,
        x: Math.round(zone.shape.x + offset.dx * pxPerM),
        y: Math.round(zone.shape.y + offset.dy * pxPerM)
      };
      const moved = zone.region ? await moveZone(zone.region, newShape) : false;
      zone.shape = newShape;
      const sh0 = zone.region?.shapes?.[0];
      const regionSynced = moved === "local" && sh0 && Math.abs(sh0.x - newShape.x) < 1 && Math.abs(sh0.y - newShape.y) < 1;
      victims = zoneTokens(newShape, { region: regionSynced ? zone.region : null, levelId: zone.levelId }).map(t => t.actor);
    } else if (!zone && radius > 0 && pxPerM > 0 && aimCenter) {
      const scatteredShape = {
        type: "circle",
        x: Math.round(aimCenter.x + offset.dx * pxPerM),
        y: Math.round(aimCenter.y + offset.dy * pxPerM),
        radius: Math.max(radius * pxPerM, canvas.scene.grid.size * 0.45)
      };
      const scLvl = resolveZoneLevelId(firstTarget ? [firstTarget] : [], canvas?.level?.id ?? null);
      victims = zoneTokens(scatteredShape, { levelId: scLvl }).map(t => t.actor);
    } else {
      victims = [];
    }
    if (!victims.length) lines.push("В точке падения после разброса никого не задело (при необходимости ведущий может нанести урон вручную).");
  } else {
    victims = zone?.victims ?? areaTargets(radius);
    lines.push(`Зона: ${u.area || "—"}.${attack.dc !== null ? ` Попадание (СЛ ${effectiveDc}).` : ""}`);
  }

  const buttons = [];
  const isBomb = s.kind === "bomb";
  const bombAttack = isBomb ? {
    kind: "attack",
    attacker: { actorUuid: actor.uuid, tokenUuid: thrower?.document?.uuid ?? null, name: actor.name },
    source: { kind: "alchemy", itemId: item.id },
    label: item.name,
    img: item.img,
    weapon: {
      name: item.name,
      damageTypes: [u.damageType || "elemental"],
      effects: [],
      silverDamage: "",
      isRanged: true
    },
    skill: "athletics",
    attackType: "thrown",
    typeLabel: ALCHEMY_KINDS[s.kind] ?? "Бомба",
    typeHint: "",
    aim: "",
    band: "",
    isRanged: true,
    damageFormula: u.damage || "",
    damageMult: 1,
    nonLethal: false,
    noDamage: true,
    fixedLocation: "",
    hitText: (u.damage || u.status)
      ? "Защита не удалась — примените урон бомбы по всем частям тела кнопкой на карточке броска."
      : (s.effect || ""),
    hitStatus: "",
    hitStatus2: "",
    stunSaveMod: null,
    roll: { total: attack.total, dice: attack.dice ?? [], parts: attack.parts ?? [] },
    targets: victims.map(v => ({
      actorUuid: v.uuid,
      tokenUuid: v.token?.uuid ?? actorToken(v)?.document?.uuid ?? null,
      name: v.name,
      img: v.img
    })),
    notes: []
  } : null;

  if (isBomb) {
    lines.push(`Бросок: ${attack.total}. Цели в зоне могут защититься: Смена позиции, Блок щитом или Отбивание стрел.`);
    buttons.push(
      { action: "bombDefendReposition", label: "Защита: Смена позиции" },
      { action: "bombDefendBlock", label: "Защита: Щит" },
      { action: "bombDefendDeflect", label: "Защита: Отбивание" }
    );
    if (u.damage || u.status) {
      if (victims.length) {
        lines.push(`Попали в зону: ${victims.map(v => v.name).join(", ")}. После защит нажмите кнопку ниже, чтобы применить урон.`);
      } else {
        lines.push("Цели не выбраны: выберите пострадавших (или одну цель — центр зоны) и нажмите кнопку ниже.");
      }
      buttons.push({ action: "trapTrigger", label: victims.length ? "Урон по пострадавшим" : "Урон по выбранным целям" });
    }
  } else if ((u.damage || u.status) && victims.length && (game.user.isGM || victims.every(v => v.isOwner))) {
    await manualDamage(victims, {
      formula: u.damage, reason: item.name, damageType: u.damageType, where: "all",
      status: u.status, statusChance: u.statusChance, statusRounds: u.statusRounds
    });
  } else if (u.damage || u.status) {
    lines.push(victims.length
      ? `Попали в зону: ${victims.map(v => v.name).join(", ")}. Нажмите кнопку ниже, чтобы применить урон.`
      : "Цели не выбраны: выберите пострадавших (или одну цель — центр зоны) и нажмите кнопку ниже.");
    buttons.push({ action: "trapTrigger", label: victims.length ? "Урон по пострадавшим" : "Урон по выбранным целям" });
  }
  const auto = alchemyAuto(item.name) ?? {};
  // Алхимический клей: обездвиживает склеенные цели; вырваться — Сила СЛ 16 (через 2 раунда затвердевает навсегда)
  const glueForeign = [];
  if (auto.glue) {
    const dc = auto.glue.breakDc ?? 16;
    const harden = auto.glue.hardenRounds ?? 2;
    if (victims.length) {
      for (const v of victims) {
        if (v.isOwner) {
          await applyGlueEffect(v, auto.glue, item.name, item.img);
          lines.push(`${v.name}: в алхимическом клее (обездвижен).`);
        } else {
          glueForeign.push(v);
        }
      }
      if (glueForeign.length) lines.push(`Остальных (${glueForeign.map(v => v.name).join(", ")}) склеивает ведущий.`);
    } else {
      lines.push("Цели не выбраны: выберите пострадавших и нажмите кнопку ниже.");
      buttons.push({ action: "glueApply", label: "Склеить выбранных" });
    }
    lines.push(`Через ${roundsText(harden)} клей затвердевает навсегда. Разъединить склеенное — проверка Силы СЛ ${dc}.`);
    buttons.push({ action: "glueBreak", label: `Вырваться (Сила СЛ ${dc})` });
  }
  if (auto.ignite) {
    lines.push(`Огонь в облаке — взрыв: ${auto.ignite.formula} по всем в нём, горение ${auto.ignite.chance}%.`);
    buttons.push({ action: "gasIgnite", label: "Газ вспыхнул" });
  }
  if (auto.zone?.noMagic && zone?.region) lines.push("В облаке нельзя творить магию.");
  const msg = await card(actor, item.name, lines, { subtitle: ALCHEMY_KINDS[s.kind], buttons, rolls: scatterRolls,
    flags: { zoneId: zone?.region?.id ?? null, sceneId: zone?.region?.parent?.id ?? null, ignite: auto.ignite ?? null,
      ...(bombAttack ? { bombAttack } : {}),
      ...(auto.glue ? { glue: { ...auto.glue, name: item.name, img: item.img }, glueVictims: victims.map(v => v.token?.uuid ?? v.uuid) } : {}),
      trap: { name: item.name, use: foundry.utils.deepClone(u), effect: s.effect, victims: victims.map(v => v.token?.uuid ?? v.uuid) },
      fx: { kind: "bomb", zone: zone?.shape ? { x: zone.shape.x, y: zone.shape.y, radius: zone.shape.radius, level: zone.levelId ?? null, regionId: zone.region?.id ?? null } : null,
        element: u.damageType === "elemental" ? "fire" : "" } } });
  if (glueForeign.length && msg) {
    await asGM("glueVictims", { messageId: msg.id, uuids: glueForeign.map(v => v.token?.uuid ?? v.uuid) });
  }
  return msg;
}

/** Защита от броска бомбы (Смена позиции / Щит / Отбивание стрел) против результата Атлетики бросавшего. */
async function handleBombDefense(message, defense, event) {
  const bombAttack = message.flags?.vedmak?.alchemy?.bombAttack;
  if (!bombAttack) return ui.notifications.warn("На этой карточке нет данных броска бомбы для защиты.");
  const proxyMsg = {
    id: message.id,
    isOwner: message.isOwner,
    flags: { vedmak: { ...(message.flags?.vedmak ?? {}), attack: bombAttack } },
    update: (...args) => message.update(...args)
  };
  return defend(proxyMsg, null, defense, { skipDialog: !!event?.shiftKey });
}

registerChatAction("bombDefendReposition", (m, _b, e) => handleBombDefense(m, "reposition", e));
registerChatAction("bombDefendBlock", (m, _b, e) => handleBombDefense(m, "block", e));
registerChatAction("bombDefendDeflect", (m, _b, e) => handleBombDefense(m, "deflect", e));

/* ---------------------------------- Клей ---------------------------------- */

/** Наложить эффект «Алхимический клей» (обездвиживание; через 2 раунда клей затвердевает навсегда). */
async function applyGlueEffect(target, glue, name = "Алхимический клей", img = "icons/consumables/potions/potion-bottle-corked-white.webp") {
  const hardenRounds = Math.max(1, Number(glue?.hardenRounds ?? 2));
  const roundSec = CONFIG.time.roundTime || 3;
  const fighting = inCombat(target);
  const pseudo = { name, img, system: { kind: "preparation" } };
  return alchemyEffect(target, pseudo, {
    statuses: ["immobilized"],
    triggers: {
      glue: {
        dc: glue?.breakDc ?? 16,
        hardenRounds,
        roundsToHarden: hardenRounds,
        hardenAt: fighting ? 0 : (game.time.worldTime ?? 0) + hardenRounds * roundSec,
        hardened: false
      }
    }
  });
}

const CONSUMED_GLUE_MSGS = new Set();
const CONSUMED_TRAP_VICTIM_MSGS = new Set();
const CONSUMED_DETONATE_MSGS = new Set();

function markConsumed(set, key) {
  set.add(key);
  if (set.size > 500) set.delete(set.values().next().value);
}

/** Серверный справочник книжных бомб, ловушек и метательных составов (защита от подделки `f.trap.use` игроком). */
const CANONICAL_DETONATE_SPECS = {
  "кислотный раствор":  { action: "throw", damage: "2d6", damageType: "elemental",   area: "конус 2 м", status: "",              statusChance: 100, statusRounds: "" },
  "ярость бредана":     { action: "throw", damage: "2d6", damageType: "elemental",   area: "2 м",       status: "",              statusChance: 100, statusRounds: "" },
  "галлюциноген":       { action: "throw", damage: "",    damageType: "elemental",   area: "",          status: "hallucinating", statusChance: 100, statusRounds: "1d10" },
  "слезы тальгара":     { action: "throw", damage: "",    damageType: "elemental",   area: "конус 2 м", status: "frozen",        statusChance: 100, statusRounds: "" },
  "зерриканский огонь": { action: "throw", damage: "",    damageType: "elemental",   area: "конус 2 м", status: "burning",       statusChance: 100, statusRounds: "" },
  "танцующая звезда":   { action: "throw", damage: "5d6", damageType: "elemental",   area: "4 м",       status: "burning",       statusChance: 100, statusRounds: "" },
  "чертов гриб":        { action: "throw", damage: "",    damageType: "elemental",   area: "4 м",       status: "poisoned",      statusChance: 100, statusRounds: "" },
  "картечь":            { action: "throw", damage: "7d6", damageType: "piercing",    area: "4 м",       status: "burning",       statusChance: 25,  statusRounds: "" },
  "самум":              { action: "throw", damage: "",    damageType: "bludgeoning", area: "4 м",       status: "blind",         statusChance: 100, statusRounds: "6" },
  "северный ветер":     { action: "throw", damage: "",    damageType: "elemental",   area: "4 м",       status: "frozen",        statusChance: 100, statusRounds: "8" },
  "кусач":              { action: "trap",  damage: "7d6", damageType: "piercing",    area: "4 м",       status: "",              statusChance: 100, statusRounds: "" },
  "когтезуб":           { action: "trap",  damage: "5d6", damageType: "slashing",    area: "4 м",       status: "bleeding",      statusChance: 60,  statusRounds: "" },
  "пожарище":           { action: "trap",  damage: "5d6", damageType: "elemental",   area: "4 м",       status: "burning",       statusChance: 75,  statusRounds: "" },
  "талгарская зима":    { action: "trap",  damage: "",    damageType: "elemental",   area: "4 м",       status: "frozen",        statusChance: 100, statusRounds: "8" },
  "солнце зеррикании":  { action: "throw", damage: "",    damageType: "elemental",   area: "4 м",       status: "blind",         statusChance: 100, statusRounds: "5" }
};

/** Найти серверные параметры бомбы/ловушки по имени: `alchemyAuto` → книжный справочник → системный компендиум `vedmak.alchemy`. */
async function resolveTrustedTrapUse(rawName) {
  const raw = String(rawName ?? "").trim();
  if (!raw) return null;
  const stripped = raw.replace(/^ручная\s+пушка\s*:\s*/i, "").trim();
  const key = baseAlchemyName(stripped);
  const auto = alchemyAuto(stripped) ?? alchemyAuto(raw);
  if (auto?.use && (auto.use.damage || auto.use.status)) return auto.use;
  if (auto?.damage || auto?.status) {
    return {
      action: auto.action || "throw",
      damage: auto.damage ?? "",
      damageType: auto.damageType ?? "elemental",
      area: auto.area ?? "",
      status: auto.status ?? "",
      statusChance: auto.statusChance ?? 100,
      statusRounds: auto.statusRounds ?? ""
    };
  }
  if (CANONICAL_DETONATE_SPECS[key]) return CANONICAL_DETONATE_SPECS[key];
  const pack = game.packs?.get("vedmak.alchemy");
  if (pack) {
    const idx = await pack.getIndex({ fields: ["type"] });
    const entry = idx.find(e => e.type === "alchemical" && baseAlchemyName(e.name) === key);
    if (entry) {
      const doc = await pack.getDocument(entry._id);
      const u = doc?.system?.use;
      if (u && (u.action === "throw" || u.action === "trap") && (u.damage || u.status)) return u;
    }
  }
  return null;
}

/** Сверить радиус живой области Region с книжным радиусом бомбы/ловушки. */
function regionWithinRadius(scene, region, areaText) {
  const shape = region?.shapes?.[0];
  if (!shape) return false;
  const parsed = parseArea(areaText, { plainIsRadius: true });
  const maxM = Math.min(10, Math.max(2, Number(parsed?.size) || 4));
  const gridSize = Number(scene?.grid?.size) || 0;
  const gridDist = Number(scene?.grid?.distance) || 0;
  if (gridSize > 0 && gridDist > 0 && Number.isFinite(Number(shape.radius))) {
    const radiusM = Number(shape.radius) / (gridSize / gridDist);
    if (radiusM > maxM + 1.5) return false;
  }
  return true;
}

/** Найти токен-документ актёра на конкретной сцене. */
function sceneTokenOf(scene, actor) {
  if (!scene || !actor) return null;
  if (actor.token?.parent === scene) return actor.token;
  return scene.tokens?.find(td => td.actor === actor || (td.actorId === actor.id && td.actorLink))
    ?? scene.tokens?.find(td => td.actorId === actor.id)
    ?? null;
}

// Ведущий: клей игрока на чужих целях — только по карточке этого игрока (или ведущего), один раз, с проверкой владельца и дистанции
registerGMHandler("glueVictims", async ({ messageId, uuids }, userId) => {
  const user = game.users.get(userId);
  const message = game.messages.get(messageId);
  const f = message?.flags?.vedmak?.alchemy;
  const owner = resolveActor(f?.actorUuid);
  const trustedAuthor = !!(user?.isGM || message?.author?.isGM);
  const ownerOk = trustedAuthor || (owner && ["character", "monster"].includes(owner.type) && userOwnsAny(userId, owner) && message?.author?.id === userId);
  if (!f?.glue || !ownerOk || f.glueDone || CONSUMED_GLUE_MSGS.has(messageId) || !Array.isArray(uuids)) {
    return console.warn(`vedmak | отклонён клей от ${user?.name ?? userId}`);
  }
  const autoGlue = alchemyAuto(f.glue.name)?.glue ?? null;
  if (!trustedAuthor && !autoGlue) {
    return console.warn(`vedmak | отклонён клей без справочной записи от ${user?.name ?? userId}`);
  }
  // Аудит R3 (SEC-10): СЛ и срок затвердевания — из справочника, а не с карточки; цели — видимые токены в зоне/дистанции броска
  const glue = { ...f.glue, ...(autoGlue ?? { hardenRounds: 2, breakDc: 16 }) };
  markConsumed(CONSUMED_GLUE_MSGS, messageId);
  await message.setFlag("vedmak", "alchemy.glueDone", true);

  let victims = uuids.slice(0, 12).map(u => resolveActor(u))
    .filter(a => a && ["character", "monster"].includes(a.type));
  if (!trustedAuthor) {
    const ownerScene = game.scenes.get(f.sceneId) ?? owner.token?.parent ?? game.combat?.scene ?? canvas?.scene;
    const region = f.zoneId ? ownerScene?.regions?.get(f.zoneId) : null;
    const rz = region?.flags?.vedmak?.zone;
    const hasRegion = !!(region && rz && region.shapes?.[0] && rz.actorUuid === owner.uuid);
    if (hasRegion) {
      const allowed = new Set(regionActors(ownerScene, region, { showHidden: false }));
      victims = victims.filter(a => allowed.has(a));
    } else {
      const ownerTok = sceneTokenOf(ownerScene, owner);
      const maxRangeM = Math.min(40, Math.max(6, (Number(owner.system?.stats?.body?.total) || 5) * 2 + 2));
      victims = ownerTok ? victims.filter(a => {
        if (!userOwnsAny(userId, a) && !actorVisibleOnScene(a)) return false;
        const td = sceneTokenOf(ownerScene, a);
        return td && !td.hidden && tokenDistanceM(ownerScene, ownerTok, td) <= maxRangeM;
      }) : [];
    }
  }
  for (const v of victims) await applyGlueEffect(v, glue, f.glue.name, f.glue.img);
}, { lockKey: ({ messageId }) => messageId || null });

/** «Алхимический клей»: склеить выбранные цели из карточки броска. */
registerChatAction("glueApply", async message => {
  const f = message.flags.vedmak?.alchemy;
  if (!f?.glue) return;
  const targets = [...game.user.targets].map(t => t.actor).filter(Boolean);
  if (!targets.length) return ui.notifications.warn("Выберите цели для алхимического клея.");
  const foreign = [];
  for (const v of targets) {
    if (v.isOwner) await applyGlueEffect(v, f.glue, f.glue.name, f.glue.img);
    else foreign.push(v);
  }
  if (foreign.length) await asGM("glueVictims", { messageId: message.id, uuids: foreign.map(v => v.token?.uuid ?? v.uuid) });
  ui.notifications.info(`Алхимический клей: ${targets.map(v => v.name).join(", ")}.`);
});

/** «Алхимический клей»: вырваться / разъединить склеенное проверкой Силы СЛ 16. */
registerChatAction("glueBreak", async message => {
  const f = message.flags.vedmak?.alchemy ?? {};
  const glued = a => a?.effects?.some(e => e.active && e.flags?.vedmak?.glue);
  const candidates = [
    ...(canvas?.tokens?.controlled ?? []).map(t => t.actor),
    ...[...game.user.targets].map(t => t.actor),
    ...(f.glueVictims ?? []).map(u => resolveActor(u)),
    resolveActor(f.actorUuid)
  ].filter(Boolean);
  const actor = candidates.find(glued) ?? candidates[0];
  if (!actor) return ui.notifications.warn("Выберите склеенного персонажа.");
  if (!actor.isOwner) return ui.notifications.warn("Проверку Силы делает владелец персонажа или ведущий.");
  const effect = actor.effects.find(e => e.active && e.flags?.vedmak?.glue);
  if (!effect) return ui.notifications.info(`${actor.name}: клея уже нет.`);
  const dc = effect.flags.vedmak.glue.dc ?? f.glue?.breakDc ?? 16;
  const hardened = !!effect.flags.vedmak.glue.hardened;
  const check = await physiqueCheck(actor, dc, `${effect.name}: ${hardened ? "разъединить затвердевший клей" : "вырваться"}`);
  if (!check) return;
  if (check.success) {
    await effect.delete();
    ui.notifications.info(`${actor.name}: клей сорван — освободился!`);
  } else {
    ui.notifications.info(`${actor.name}: Сила не пройдена — ${hardened ? "затвердевший клей" : "клей"} держит крепко.`);
  }
});

/* -------------------------------- Ловушка -------------------------------- */

export async function setTrap(actor, item, { skipDialog = false } = {}) {
  const s = item.system;
  const check = await actor.rollSkill("trapcraft", {
    skipDialog,
    toChat: false,
    subtitle: `Установка ловушки: ${item.name}`
  });
  if (!check) return null;
  const dc = check.total;
  await spendOne(item);
  return card(actor, `Ловушка ${item.name}`, [
    s.effect,
    `Знание ловушек: ${dc} (СЛ обнаружения и обезвреживания: ${dc}).`,
    `Зона: ${s.use.area || "—"}. Заметить растяжку — Внимание против СЛ ${dc}.`
  ], {
    subtitle: `Установлена · СЛ ${dc}`,
    rolls: check.rolls ?? [],
    buttons: [{ action: "trapTrigger", label: "Сработала (выбранные цели)" }],
    flags: {
      trap: {
        name: item.name,
        use: s.use.toObject?.() ?? foundry.utils.deepClone(s.use),
        effect: s.effect,
        detectDc: dc,
        disarmDc: dc
      }
    }
  });
}

registerChatAction("trapTrigger", async (message, button) => {
  const f = message.flags.vedmak?.alchemy ?? {};
  const trap = f.trap;
  if (!trap) return;
  if (!canTriggerAlchemyCard(message)) return ui.notifications.warn("Активировать ловушку может владелец карточки или ведущий.");
  const lockKey = `trap:${message.id}`;
  if (f.triggered || activeCardActions.has(lockKey)) return ui.notifications.info("Ловушка на этой карточке уже сработала.");
  activeCardActions.add(lockKey);
  try {
    const radius = Number(String(trap.use.area).match(/\d+/)?.[0] ?? 0);
    const owner = resolveActor(f.actorUuid) ?? game.user.character;
    let victims;
    let triggerZone = null;
    if (f.bombAttack || trap.victims?.length) {
      const selected = [...game.user.targets].map(t => t.actor).filter(Boolean);
      if (selected.length) {
        victims = selected;
      } else {
        const dodged = new Set();
        if (f.bombAttack) {
          const msgs = game.messages.contents;
          for (let i = msgs.length - 1, lim = Math.max(0, msgs.length - 200); i >= lim; i--) {
            const def = msgs[i].flags?.vedmak?.defense;
            if (def?.attackMessageId === message.id && !def.hit) {
              if (def.defender?.tokenUuid) dodged.add(def.defender.tokenUuid);
              if (def.defender?.actorUuid) dodged.add(def.defender.actorUuid);
            }
          }
        }
        const saved = (trap.victims ?? [])
          .filter(u => !dodged.has(u))
          .map(u => resolveActor(u))
          .filter(a => a && !dodged.has(a.uuid) && !dodged.has(a.token?.uuid));
        victims = saved.length ? saved : areaTargets(radius);
      }
    } else {
      const zone = await zoneVictims(owner, trap.name, trap.use, trap.effect ?? "", ZONE_COLORS.trap);
      if (zone === false) return;
      triggerZone = zone;
      victims = zone?.victims ?? areaTargets(radius);
    }
    if (!victims.length) return ui.notifications.warn("Выберите цели в зоне (или одну — центр взрыва).");
    const auto = alchemyAuto(trap.name) ?? {};
    if (auto.trapSave || auto.mark) {
      const res = await trapOnVictims(owner, trap, victims, auto, message, {
        zoneId: triggerZone?.region?.id ?? null,
        sceneId: triggerZone?.region?.parent?.id ?? null
      });
      if (res) {
        await markAlchemyCardFlag(message, "triggered");
        if (button) button.disabled = true;
      }
      return res;
    }
    if (game.user.isGM) {
      const dmgCard = await manualDamage(victims, {
        formula: trap.use.damage, reason: trap.name, damageType: trap.use.damageType, where: "all",
        status: trap.use.status, statusChance: trap.use.statusChance, statusRounds: trap.use.statusRounds
      });
      if (!dmgCard) return null;
      await markAlchemyCardFlag(message, "triggered");
      if (button) button.disabled = true;
      return dmgCard;
    }
    const res = await asGM("alchemyDetonate", {
      messageId: message.id,
      kind: "trap",
      victimUuids: victims.map(v => v.token?.uuid ?? v.uuid),
      zoneId: triggerZone?.region?.id ?? null,
      sceneId: triggerZone?.region?.parent?.id ?? null
    });
    if (res?.ok && button) button.disabled = true;
    return res;
  } finally {
    activeCardActions.delete(lockKey);
  }
});

/** Ловушки без урона: «Бешенство» — Стойкость, провал — исступление; «Метка» — эффект на сутки. */
async function trapOnVictims(owner, trap, victims, auto, message = null, { zoneId = null, sceneId = null } = {}) {
  const lines = [];
  const rolls = [];
  const pseudo = { name: trap.name, img: "icons/magic/control/fear-fright-monster-grin-red-orange.webp", system: { kind: "trap" } };
  // Чужие цели (чудовища ведущего) проверяет ведущий — по карточке этой ловушки
  const foreign = victims.filter(v => !v.isOwner);
  if (foreign.length && message) {
    await asGM("trapVictims", { messageId: message.id, uuids: foreign.map(v => v.token?.uuid ?? v.uuid), zoneId, sceneId });
    lines.push(`Остальных (${foreign.map(v => v.name).join(", ")}) проверяет ведущий.`);
  }
  for (const v of victims) {
    if (!v.isOwner) continue;
    if (auto.trapSave) {
      const check = await enduranceCheck(v, auto.trapSave.dc, `${trap.name}: Стойкость`);
      if (!check) continue;
      if (check.success) { lines.push(`${v.name}: Стойкость ${check.total} — держится.`); continue; }
      await alchemyEffect(v, pseudo, { triggers: { berserk: { dc: auto.trapSave.dc, endOnSave: true } } });
      lines.push(`${v.name}: Стойкость ${check.total} — бросается на ближайшего, пока не пройдёт Стойкость СЛ ${auto.trapSave.dc} (кнопка в начале хода).`);
    }
    if (auto.mark) {
      await alchemyEffect(v, { ...pseudo, img: "icons/magic/symbols/runes-star-orange.webp" }, { minutes: auto.mark.minutes });
      lines.push(`${v.name}: помечен на сутки.`);
    }
  }
  if (auto.note) lines.push(auto.note);
  return card(owner ?? victims[0], `Ловушка ${trap.name}`, [trap.effect, ...lines], { subtitle: "Сработала", rolls });
}

// Ведущий: ловушка игрока сработала на чужих целях. Один раз на карточку, только по карточке ведущего или владельца с проверкой зоны/дистанции
registerGMHandler("trapVictims", async ({ messageId, uuids, zoneId = null, sceneId = null }, userId) => {
  const user = game.users.get(userId);
  const message = game.messages.get(messageId);
  const f = message?.flags?.vedmak?.alchemy;
  const auto = alchemyAuto(f?.trap?.name);
  const owner = resolveActor(f?.actorUuid);
  const trustedAuthor = !!(user?.isGM || message?.author?.isGM);
  const ownerOk = trustedAuthor || (owner && ["character", "monster"].includes(owner.type) && userOwnsAny(userId, owner) && message?.author?.id === userId);
  if (!f?.trap || !(auto?.trapSave || auto?.mark) || !ownerOk || f.trapDone || CONSUMED_TRAP_VICTIM_MSGS.has(messageId) || !Array.isArray(uuids)) {
    return console.warn(`vedmak | отклонена ловушка от ${user?.name ?? userId}`);
  }
  markConsumed(CONSUMED_TRAP_VICTIM_MSGS, messageId);
  await message.setFlag("vedmak", "alchemy.trapDone", true);
  // Аудит R3 (SEC-10): только видимые токены в живой зоне ловушки или в её радиусе
  let victims = uuids.slice(0, 12).map(u => resolveActor(u))
    .filter(a => a && ["character", "monster"].includes(a.type));
  if (!trustedAuthor) {
    const ownerScene = game.scenes.get(f.sceneId) ?? game.scenes.get(sceneId) ?? owner.token?.parent ?? game.combat?.scene ?? canvas?.scene;
    const candZoneId = f.zoneId || zoneId;
    const region = candZoneId ? ownerScene?.regions?.get(candZoneId) : null;
    const rz = region?.flags?.vedmak?.zone;
    const hasRegion = !!(region && rz && region.shapes?.[0] && rz.actorUuid === owner.uuid
      && (!f.trap.name || !rz.itemName || rz.itemName === f.trap.name)
      && regionWithinRadius(ownerScene, region, "8 м"));
    if (hasRegion) {
      const allowed = new Set(regionActors(ownerScene, region, { showHidden: false }));
      victims = victims.filter(a => allowed.has(a));
    } else {
      const ownerTok = sceneTokenOf(ownerScene, owner);
      victims = ownerTok ? victims.filter(a => {
        if (!userOwnsAny(userId, a) && !actorVisibleOnScene(a)) return false;
        const td = sceneTokenOf(ownerScene, a);
        return td && !td.hidden && tokenDistanceM(ownerScene, ownerTok, td) <= 10;
      }) : [];
    }
  }
  if (victims.length) await trapOnVictims(null, f.trap, victims, auto);
}, { lockKey: ({ messageId }) => messageId || null });

/** «Сон дракона»: газ вспыхнул — урон и горение всем в облаке, облако исчезает. */
registerChatAction("gasIgnite", async (message, button) => {
  const f = message.flags.vedmak?.alchemy ?? {};
  if (!canTriggerAlchemyCard(message)) return ui.notifications.warn("Подорвать облако газа может владелец карточки или ведущий.");
  const lockKey = `ignite:${message.id}`;
  if (f.ignited || activeCardActions.has(lockKey)) return ui.notifications.info("Газ на этой карточке уже взорвался.");
  activeCardActions.add(lockKey);
  try {
    const scene = game.scenes.get(f.sceneId) ?? canvas.scene;
    const region = scene?.regions?.get(f.zoneId);
    const shape = region?.shapes?.[0];
    const victims = region && shape && scene === canvas.scene
      ? zoneTokens(shape, { region, showHidden: game.user.isGM }).map(t => t.actor).filter(Boolean)
      : [...game.user.targets].map(t => t.actor).filter(Boolean);
    if (!victims.length) return ui.notifications.warn("В облаке никого нет: выберите пострадавших целями.");
    const ignite = f.ignite ?? { formula: "5d6", status: "burning", chance: 75 };
    if (game.user.isGM) {
      const dmgCard = await manualDamage(victims, {
        formula: ignite.formula, reason: `${f.trap?.name ?? "Газ"}: взрыв`, damageType: "elemental",
        where: "all", status: ignite.status, statusChance: ignite.chance
      });
      if (!dmgCard) return null;
      await markAlchemyCardFlag(message, "ignited");
      if (button) button.disabled = true;
      if (region) await removeZones([region]);
      return dmgCard;
    }
    const res = await asGM("alchemyDetonate", {
      messageId: message.id,
      kind: "ignite",
      victimUuids: victims.map(v => v.token?.uuid ?? v.uuid)
    });
    if (res?.ok && button) button.disabled = true;
    return res;
  } finally {
    activeCardActions.delete(lockKey);
  }
});

/** Самая сильная книжная бомба или ловушка — 7d6 («Картечь», «Кусач»): потолок на часть тела для карточек игроков. */
const MAX_PLAYER_ALCHEMY_ZONE = 42;

/** Расстояние между центрами двух токенов сцены в метрах с учётом этажа и высоты (v14). */
function tokenDistanceM(scene, a, b) {
  if (!sameOrVisibleLevel(a, b, scene)) return Infinity;
  const d = tokenDistance3D(a, b, scene);
  return d ?? Infinity;
}

const ALLOWED_DETONATE_WHERE = new Set(["all", "torso", "head", "rightArm", "leftArm", "rightLeg", "leftLeg", "random"]);

/** Собрать актёров внутри живой области Region на стороне ведущего (в том числе на другом этаже или неактивной сцене). */
function regionActors(scene, region, { showHidden = false } = {}) {
  const shape = region?.shapes?.[0];
  if (!scene || !region || !shape) return [];
  const defeatedId = CONFIG.specialStatusEffects?.DEFEATED ?? "dead";
  return zoneTokensInScene(scene, region, { showHidden })
    .map(td => td.actor)
    .filter(a => a && ["character", "monster"].includes(a.type) && !a.statuses?.has(defeatedId));
}

// Ведущий: проверенный подрыв бомбы, ловушки или газового облака от игрока.
// Формула, тип урона и статус читаются строго из сохранённых флагов карточки алхимии, цели сверяются
// на стороне ведущего (область Region / записанные цели / активная сцена), а флаг triggered/ignited
// и удаление облака выполняются атомарно ПОСЛЕ успешного нанесения урона.
registerGMHandler("alchemyDetonate", async ({ messageId, kind, victimUuids, zoneId, sceneId }, userId) => {
  if (kind !== "trap" && kind !== "ignite") return { ok: false };
  const user = game.users.get(userId);
  if (!user?.active && !user?.isGM) return { ok: false };
  const message = game.messages.get(messageId)
    ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
  const f = message?.flags?.vedmak?.alchemy;
  if (!f) return { ok: false };
  const owner = resolveActor(f.actorUuid);
  if (!owner || !["character", "monster"].includes(owner.type)) {
    console.warn(`vedmak | отклонён подрыв алхимии (${kind}) без владельца от ${user?.name ?? userId}`);
    return { ok: false };
  }
  if (!user.isGM && (!userOwnsAny(userId, owner) || !(message.author?.isGM || userOwnsAny(message.author?.id, owner)))) {
    console.warn(`vedmak | отклонён подрыв алхимии (${kind}) от ${user?.name ?? userId}`);
    return { ok: false };
  }
  const flagKey = kind === "ignite" ? "ignited" : "triggered";
  const detonateKey = `${messageId}:${kind}`;
  if (f[flagKey] || CONSUMED_DETONATE_MSGS.has(detonateKey)) {
    notifyUser(userId, kind === "ignite" ? "Газ на этой карточке уже взорвался." : "Ловушка на этой карточке уже сработала.", "info");
    return { ok: false };
  }
  if (kind === "trap" && !f.trap) return { ok: false };
  if (kind === "ignite" && !f.ignite) return { ok: false };

  const dedupeActors = list => {
    const seen = new Set();
    const out = [];
    for (const a of list) {
      if (!a || !["character", "monster"].includes(a.type)) continue;
      const k = a.token?.uuid ?? a.uuid;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(a);
    }
    return out;
  };

  let victims = [];
  let igniteRegion = null;
  const trustedCard = !!(user.isGM || message.author?.isGM);
  let trustedTrapUse = null;

  if (kind === "ignite") {
    // «Сон дракона»: цели всегда вычисляются ведущим из живой области Region газового облака этой карточки
    const scene = game.scenes.get(f.sceneId) ?? canvas?.scene;
    const region = f.zoneId ? scene?.regions?.get(f.zoneId) : null;
    const rz = region?.flags?.vedmak?.zone;
    const zoneMatches = !!(region && rz && region.shapes?.[0]
      && rz.actorUuid === owner.uuid
      && (!f.trap?.name || !rz.itemName || rz.itemName === f.trap.name));
    if (!zoneMatches) {
      notifyUser(userId, "Облако газа на сцене не найдено или уже рассеялось.", "warn");
      return { ok: false };
    }
    igniteRegion = region;
    victims = dedupeActors(regionActors(scene, region, { showHidden: !!user.isGM }));
  } else {
    // Для карточек игроков не доверяем клиентским `f.trap.use` и `f.trap.victims`: берём параметры строго с сервера
    trustedTrapUse = trustedCard ? (f.trap.use ?? {}) : await resolveTrustedTrapUse(f.trap.name);
    if (!trustedCard && !trustedTrapUse) {
      console.warn(`vedmak | отклонён подрыв алхимии без справочной записи («${f.trap.name}») от ${user?.name ?? userId}`);
      return { ok: false };
    }

    const hasRecorded = trustedCard && Array.isArray(f.trap.victims) && f.trap.victims.length > 0;
    const candZoneId = f.zoneId || (!hasRecorded ? zoneId : null);
    const ownerScene = game.scenes.get(f.sceneId)
      ?? game.scenes.get(!f.zoneId && !hasRecorded ? sceneId : null)
      ?? owner.token?.parent
      ?? game.combat?.scene
      ?? canvas?.scene;
    const region = candZoneId ? ownerScene?.regions?.get(candZoneId) : null;
    const rz = region?.flags?.vedmak?.zone;
    const hasValidRegion = !!(region && rz && region.shapes?.[0]
      && rz.actorUuid === owner.uuid
      && (!f.trap.name || !rz.itemName || rz.itemName === f.trap.name)
      && (trustedCard || regionWithinRadius(ownerScene, region, trustedTrapUse?.area)));

    const regionSet = hasValidRegion
      ? new Set(regionActors(ownerScene, region, { showHidden: !!user.isGM }))
      : null;
    const recordedSet = hasRecorded
      ? new Set(f.trap.victims.slice(0, 50).map(u => resolveActor(u)).filter(a => a && ["character", "monster"].includes(a.type)))
      : null;

    const sceneAllowed = new Set();
    for (const td of ownerScene?.tokens ?? []) {
      if (!td.actor || !["character", "monster"].includes(td.actor.type)) continue;
      if (!user.isGM && td.hidden) continue;
      sceneAllowed.add(td.actor);
    }
    if (!sceneAllowed.size && game.combat?.started) {
      for (const c of game.combat.combatants) {
        if (!c.actor || !["character", "monster"].includes(c.actor.type)) continue;
        if (!user.isGM && c.hidden) continue;
        sceneAllowed.add(c.actor);
      }
    }

    let allowedPool = null;
    const parsedArea = parseArea(trustedTrapUse?.area, { plainIsRadius: true });
    const blastMaxM = Math.min(10, Math.max(2, Number(parsedArea?.size) || 4));
    let enforceSpread = false;

    if (regionSet) {
      allowedPool = (trustedCard && recordedSet)
        ? new Set([...regionSet].filter(a => recordedSet.has(a)))
        : regionSet;
    } else if (trustedCard) {
      allowedPool = recordedSet ?? (sceneAllowed.size ? sceneAllowed : null);
    } else {
      // Резервный расчёт для собственной бомбы/ловушки игрока вне боя после автоудаления 15-сек. мгновенной зоны
      // или на сцене без областей Region: проверяем координаты взрыва на карточке / дистанцию от владельца / видимость целей.
      const fallbackPool = new Set();
      const fxZone = f.fx?.zone;
      const gridSize = Number(ownerScene?.grid?.size) || 0;
      const gridDist = Number(ownerScene?.grid?.distance) || 0;
      const pxPerM = gridSize > 0 && gridDist > 0 ? gridSize / gridDist : 0;

      if (ownerScene && fxZone && Number.isFinite(Number(fxZone.x)) && Number.isFinite(Number(fxZone.y)) && pxPerM > 0) {
        const zx = Number(fxZone.x);
        const zy = Number(fxZone.y);
        const limitPx = (blastMaxM + 2) * pxPerM;
        for (const td of ownerScene.tokens ?? []) {
          if (!td.actor || !["character", "monster"].includes(td.actor.type) || td.hidden) continue;
          if (fxZone.level && td.level && td.level !== fxZone.level) continue;
          const cx = td.x + ((td.width ?? 1) * gridSize) / 2;
          const cy = td.y + ((td.height ?? 1) * gridSize) / 2;
          if (Math.hypot(cx - zx, cy - zy) <= limitPx) fallbackPool.add(td.actor);
        }
        // Если цели из снимка карточки успели чуть сдвинуться — принимаем видимые на той же сцене в пределах +2 м
        for (const u of (Array.isArray(f.trap.victims) ? f.trap.victims.slice(0, 50) : [])) {
          const a = resolveActor(u);
          if (!a || !sceneAllowed.has(a)) continue;
          const td = sceneTokenOf(ownerScene, a);
          if (!td || td.hidden) continue;
          const cx = td.x + ((td.width ?? 1) * gridSize) / 2;
          const cy = td.y + ((td.height ?? 1) * gridSize) / 2;
          if (Math.hypot(cx - zx, cy - zy) <= (blastMaxM + 4) * pxPerM) fallbackPool.add(a);
        }
      } else if (ownerScene && (ownerScene.tokens?.size ?? 0) > 0) {
        const ownerTok = sceneTokenOf(ownerScene, owner);
        const maxThrowM = Math.max(20, (Number(owner.system?.stats?.body?.total) || 10) * 3 + 12);
        for (const td of ownerScene.tokens ?? []) {
          if (!td.actor || !["character", "monster"].includes(td.actor.type) || td.hidden) continue;
          if (ownerTok && tokenDistanceM(ownerScene, ownerTok, td) > maxThrowM) continue;
          fallbackPool.add(td.actor);
        }
        enforceSpread = true;
      } else {
        // «Театр разума» без токенов на сцене: разрешаем видимых участников боя или записанные/видимые цели
        for (const a of sceneAllowed) fallbackPool.add(a);
        for (const u of (Array.isArray(f.trap.victims) ? f.trap.victims.slice(0, 50) : [])) {
          const a = resolveActor(u);
          if (a && ["character", "monster"].includes(a.type) && (userOwnsAny(userId, a) || a.testUserPermission(user, "LIMITED") || actorVisibleOnScene(a))) {
            fallbackPool.add(a);
          }
        }
        for (const u of (Array.isArray(victimUuids) ? victimUuids.slice(0, 20) : [])) {
          const a = resolveActor(u);
          if (a && ["character", "monster"].includes(a.type) && (userOwnsAny(userId, a) || a.testUserPermission(user, "LIMITED") || actorVisibleOnScene(a))) {
            fallbackPool.add(a);
          }
        }
      }

      if (!fallbackPool.size) {
        console.warn(`vedmak | отклонён подрыв алхимии без доступных целей от ${user?.name ?? userId}`);
        notifyUser(userId, "Не найдены видимые цели в зоне срабатывания.", "warn");
        return { ok: false };
      }
      allowedPool = fallbackPool;
    }

    const clientVictims = (Array.isArray(victimUuids) ? victimUuids : [])
      .slice(0, 50)
      .map(u => resolveActor(u))
      .filter(a => a && ["character", "monster"].includes(a.type));
    let filtered = clientVictims.length
      ? clientVictims.filter(a => !allowedPool || allowedPool.has(a))
      : (allowedPool ? [...allowedPool] : []);
    // При резервном подрыве на сцене без координат зоны ограничиваем разброс целей диаметром взрыва
    if (enforceSpread && filtered.length > 1 && ownerScene) {
      const anchorTok = sceneTokenOf(ownerScene, filtered[0]);
      if (anchorTok) {
        const maxSpread = blastMaxM * 2 + 2;
        filtered = filtered.filter((a, idx) => {
          if (idx === 0) return true;
          const td = sceneTokenOf(ownerScene, a);
          return td && tokenDistanceM(ownerScene, anchorTok, td) <= maxSpread;
        });
      }
    }
    victims = dedupeActors(filtered);
  }

  if (!victims.length) {
    notifyUser(userId, "Не найдены цели для срабатывания.", "warn");
    return { ok: false };
  }

  const mode = proxyMessageMode(owner, defaultMessageMode());
  let cfg;
  if (kind === "ignite") {
    const ig = trustedCard ? (f.ignite ?? {}) : alchemyAuto(f.trap?.name)?.ignite;
    if (!ig) {
      console.warn(`vedmak | отклонён подрыв газа без справочной записи от ${user?.name ?? userId}`);
      return { ok: false };
    }
    const status = DAMAGE_STATUSES.includes(ig.status) ? ig.status : (ig.status ? "" : "burning");
    cfg = {
      formula: String(ig.formula ?? "5d6").trim(),
      reason: `${f.trap?.name ?? "Газ"}: взрыв`,
      damageType: "elemental",
      where: "all",
      ignoreArmor: false,
      nonLethal: false,
      status,
      statusChance: Math.max(0, Math.min(100, Number(ig.chance) || 75)),
      statusRounds: "",
      messageMode: mode
    };
  } else {
    const u = trustedTrapUse ?? {};
    if (!user.isGM && u.action && u.action !== "throw" && u.action !== "trap") {
      console.warn(`vedmak | отклонён подрыв алхимии с недопустимым действием (${u.action}) от ${user?.name ?? userId}`);
      return { ok: false };
    }
    const validTypes = Object.keys(CONFIG.VEDMAK?.DAMAGE_TYPES ?? { slashing: 1, piercing: 1, bludgeoning: 1, elemental: 1 });
    const damageType = validTypes.includes(u.damageType) ? u.damageType : "elemental";
    const where = ALLOWED_DETONATE_WHERE.has(u.where)
      ? u.where
      : ((u.area || f.bombAttack || f.zoneId) ? "all" : "torso");
    const status = DAMAGE_STATUSES.includes(u.status) ? u.status : "";
    const rawRounds = String(u.statusRounds ?? "").trim();
    const statusRounds = rawRounds && Roll.validate(rawRounds) ? rawRounds : "";
    cfg = {
      formula: String(u.damage ?? "").trim(),
      reason: String(f.trap.name || "Ловушка"),
      damageType,
      where,
      ignoreArmor: false,
      nonLethal: false,
      status,
      statusChance: Math.max(0, Math.min(100, Number(u.statusChance) || 100)),
      statusRounds,
      messageMode: mode
    };
  }

  if (!cfg.formula && !cfg.status) return { ok: false };
  if (cfg.formula) {
    if (!Roll.validate(cfg.formula)) {
      console.warn(`vedmak | некорректная формула алхимии (${kind}): ${cfg.formula}`);
      return { ok: false };
    }
    const maxTotal = (await new Roll(cfg.formula).evaluate({ maximize: true })).total;
    // Аудит R3 (SEC-2): у игрока формула не больше самой сильной книжной бомбы/ловушки (7d6 на часть тела),
    // а при уроне «по всем частям» суммарный максимум (×6) тоже в общем лимите ручного урона.
    const playerCard = !trustedCard;
    const zones = cfg.where === "all" ? 6 : 1;
    if (!Number.isFinite(maxTotal) || maxTotal < 0 || maxTotal > MAX_PLAYER_MANUAL_DAMAGE
      || (playerCard && (maxTotal > MAX_PLAYER_ALCHEMY_ZONE || maxTotal * zones > MAX_PLAYER_MANUAL_DAMAGE))) {
      console.warn(`vedmak | формула алхимии вне лимита (${kind}): ${cfg.formula}`);
      return { ok: false };
    }
  }

  const dmgCard = await executeManualDamageAsGM(victims, cfg);
  if (!dmgCard) return { ok: false };

  markConsumed(CONSUMED_DETONATE_MSGS, detonateKey);
  await message.setFlag("vedmak", `alchemy.${flagKey}`, true);
  if (kind === "ignite" && igniteRegion) {
    await removeZones([igniteRegion]);
  }
  return { ok: true, cardId: dmgCard.id };
}, { lockKey: ({ messageId, kind }) => (messageId ? `${messageId}:${kind}` : null) });
