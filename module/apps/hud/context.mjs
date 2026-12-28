// Подготовка контекста шаблона худа «Медальон на цепи» (templates/hud/combat-hud.hbs).
// Строит секции по запросу: тяжёлые списки (магия, алхимия, действия, защиты, тактика) считаются только для открытого попапа.

import { SYSTEM_ID, compareRu, setting, esc } from "../../util.mjs";
import { isAway } from "../../config/containers.mjs";
import { SKILLS } from "../../config/skills.mjs";
import { GRAPPLE_MANEUVERS, CRIT_LEVELS, CRIT_STATES } from "../../config/combat.mjs";
import { MONSTER_CLASSES } from "../../data/actor/monster.mjs";
import { levelLabel } from "../../config/magic.mjs";
import { describeChanges } from "../../config/effects.mjs";
import { voEnabled, VO_HUD_QUICK } from "../../config/verbal-overhaul-core.mjs";
import { ctOpt } from "../../config/combat-techniques.mjs";
import { STATUS_EFFECTS, STATUS_HINTS, statusRollMods } from "../../combat/statuses.mjs";
import { attackSources, isWeaponUnloaded } from "../../combat/attack.mjs";
import { usesArm, listAvailableAmmo } from "../../combat/attack/common.mjs";
import { armWoundParts } from "../../combat/common.mjs";
import { weaponMount } from "../../combat/prosthetics.mjs";
import { aimBonus } from "../../combat/aim.mjs";
import { activeVerbalGroups, currentResolve } from "../../combat/verbal.mjs";
import { getMountState } from "../../combat/mounted-state.mjs";
import { analyzeMonsterTactics } from "../../combat/tactics-analyze.mjs";
import { bestiaryHudHintFor } from "../../campaign/party-bestiary.mjs";
import { reactionTechniques } from "../../combat/combat-techniques.mjs";
import { vigorUsed, maintainedSpells } from "../../magic/cast.mjs";
import { canFlip } from "../token-flip.mjs";
import { findLowerLevelForToken, tokenHeightAboveFloor } from "../../core/levels.mjs";
import { actorToken, actorTokenDoc } from "../../combat/common.mjs";
import {
  STATUS_BY_ID, VERBAL_QUICK, HUD_DEFENSES, ALCH_VERB, ALCH_GROUPS, GOOD_STATUSES, TONE_ORDER,
  MAGIC_ORDER, MAGIC_GROUP_LABELS, LEVEL_ORDER, ELEMENT_ORDER,
  R_GROOVE, ARCS, TICKS, STONE_ANGLES, polarPoint, frac, pct, attackKey,
  effectTimer, plainText, effectTone, rollModsText, fallbackIcon, buildBuffTip,
  buildHudMeters, buildFormStates, bestHudBlockItem,
  knowsDispel, heliotropeLevel, shieldParryWaived, parryingBonus, computeHudDefenseBase,
  activeWeaponCoat, activeWeaponOilInfo,
  findIncomingAttack, buildWeaponSwapList, hasQuickWeaponSwap
} from "./state.mjs";

/** Дуги медальона, насечка порога ранения, Энергия, монеты Удачи и токсичность. */
function buildMedallionContext(actor, system, d, isCharacter) {
  const hp = {
    value: system.hp.value, max: system.hp.max,
    pct: pct(system.hp.value, system.hp.max),
    hurt: system.hp.value < system.hp.max,
    bad: system.hp.value <= 0
  };
  const sta = {
    value: system.sta.value, max: system.sta.max,
    pct: pct(system.sta.value, system.sta.max)
  };
  const woundA = 205 + 153 * frac(d.woundThreshold ?? 0, system.hp.max);
  const [w1x, w1y] = polarPoint(R_GROOVE - 7, woundA);
  const [w2x, w2y] = polarPoint(R_GROOVE + 7, woundA);
  const wound = (d.woundThreshold ?? 0) > 0
    ? { x1: w1x.toFixed(1), y1: w1y.toFixed(1), x2: w2x.toFixed(1), y2: w2y.toFixed(1) }
    : null;
  const vigor = d.vigor ?? 0;
  const used = vigor ? vigorUsed(actor).used : 0;
  const energy = vigor ? { left: Math.max(0, vigor - used), max: vigor, pct: pct(vigor - used, vigor) } : null;
  const luckMax = isCharacter ? system.luck?.max ?? 0 : 0;
  const luckValue = system.luck?.value ?? 0;
  // Монеты в нижнем зазоре — пока их до пяти; больше — одна монета с числом
  const luck = luckMax ? (luckMax <= 5
    ? { coins: Array.from({ length: luckMax }, (_, k) => ({ on: k < luckValue, x: (k - (luckMax - 1) / 2) * 11 })), value: luckValue, max: luckMax }
    : { many: true, value: luckValue, max: luckMax }) : null;
  const tox = system.toxicity
    ? { value: system.toxicity.total, max: system.toxicity.max, pct: pct(system.toxicity.total, system.toxicity.max) }
    : null;
  return { hp, sta, wound, used, energy, luck, tox };
}

/** Точная база атаки оружия/удара для HUD — совпадает с attackBase в attack/dialog.mjs. */
function hudAttackBase(actor, src) {
  const typeKey = src.defaultType;
  const typeCfg = src.types?.[typeKey] ?? Object.values(src.types ?? {})[0] ?? {};
  let base;
  if (src.ability && !typeCfg.skill) {
    const stat = actor.system.stats[src.ability.stat];
    base = (stat?.effective ?? 0) + (src.ability.value ?? 0) + (actor.system.derived?.actionMod ?? 0);
  } else {
    const skillKey = typeCfg.skill ?? src.skill;
    const skill = actor.system.skills[skillKey];
    const stat = actor.system.stats[SKILLS[skillKey]?.stat];
    const sum = (stat?.effective ?? 0) + (skill?.total ?? 0) + (skill?.penalty ?? 0);
    base = sum;
    if (skill && skill.base !== Math.max(0, sum)) base += skill.base - sum;
  }
  if (src.accuracy && !typeCfg.skill) base += src.accuracy;
  if (actor.system.fx?.accuracy && !typeCfg.skill) base += actor.system.fx.accuracy;
  if (src.kind === "weapon") base += weaponMount(actor, src.item)?.mod ?? 0;
  for (const m of statusRollMods(actor, "attack")) base += Number(m.value) || 0;
  if (usesArm(src, typeKey)) for (const m of armWoundParts(actor)) base += m.value;
  if (actor.statuses?.has("flying") && actor.system.derived?.crit?.flight) base += actor.system.derived.crit.flight;
  return base;
}

/** Собрать кнопки попапа «Защита» с реальным навыком экипированного оружия, Парированием, Рассеиванием и Гелиотропом. */
function buildHudDefenses(actor, system, defenseMeter) {
  const blockItem = bestHudBlockItem(actor);
  const extraStaNote = defenseMeter?.warn && !actor.statuses?.has("activeDodge") ? " · доп. защита −1 Вын" : "";
  const list = HUD_DEFENSES.map(def => {
    let skillKey = def.skill ?? def.key;
    let label = def.label;
    let sub = def.sub;
    let hint = def.hint;
    if (def.key === "block" && blockItem) {
      skillKey = blockItem.skill;
      const skShort = (SKILLS[skillKey]?.label ?? skillKey).split("/")[0].trim();
      label = blockItem.shield ? "Блок щитом" : "Блок оружием";
      sub = `${skShort} · −1 надёжн.`;
      hint = `${blockItem.item.name} (${skShort}): блок тратит 1 надёжности`;
    } else if (def.key === "brawlBlock" && ctOpt("improvedGrappling") && actor.statuses?.has("grappled")
      && (system.skills?.physique?.base ?? 0) > (system.skills?.brawling?.base ?? 0)) {
      skillKey = "physique";
      sub = "Сила (в захвате) · урон в руку";
    }
    return {
      ...def,
      skill: skillKey,
      label,
      sub,
      hint: `${hint}${extraStaNote}`,
      base: computeHudDefenseBase(actor, def.key, { item: def.key === "block" ? blockItem : null })
    };
  });

  if (blockItem) {
    const skShort = (SKILLS[blockItem.skill]?.label ?? blockItem.skill).split("/")[0].trim();
    const waived = blockItem.shield && shieldParryWaived(actor);
    const pBonus = parryingBonus(blockItem);
    const modTxt = waived ? "без штрафа" : (pBonus ? `−3 +${pBonus}` : "−3");
    list.push({
      key: "parry",
      skill: blockItem.skill,
      label: "Парирование",
      sub: `${skShort} · ${modTxt} · ошеломл.`,
      hint: `${blockItem.item.name} (${skShort}): парирование (${modTxt}), оружие цело, атакующий ошеломлён${extraStaNote}`,
      base: computeHudDefenseBase(actor, "parry", { item: blockItem })
    });
  }

  if (knowsDispel(actor)) {
    list.push({
      key: "dispel",
      skill: "spellCasting",
      label: "Рассеивание",
      sub: "Сотворение · ½ Вын закл.",
      hint: `Рассеивание магии: Сотворение заклинаний (½ Вын заклинания, нужен результат строго выше)${extraStaNote}`,
      base: computeHudDefenseBase(actor, "dispel")
    });
  }

  const helioLvl = heliotropeLevel(actor);
  if (helioLvl > 0) {
    list.push({
      key: "heliotrope",
      skill: "heliotrope",
      label: "Гелиотроп",
      sub: `Воля + ${helioLvl} · ½ Вын`,
      hint: `Гелиотроп (ведьмак): Воля + уровень (${helioLvl}) против магии, ½ Вын заклинания${extraStaNote}`,
      base: computeHudDefenseBase(actor, "heliotrope")
    });
  }

  return list;
}

/** Удары в руках, два гнезда цепи (оружие или заклинание) и остаток за кнопкой «+N». */
function buildSocketsContext(actor, system, spells) {
  const sources = attackSources(actor);
  const attacks = sources.map(src => {
    const oilInfo = src.kind === "weapon" ? activeWeaponOilInfo(src.item) : null;
    const coatInfo = src.kind === "weapon" ? activeWeaponCoat(src.item) : null;
    const unloaded = src.kind === "weapon" && isWeaponUnloaded(src.item);
    const dmg = src.weapon.punch !== undefined ? `${src.weapon.punch} / ${src.weapon.kick}` : src.weapon.damage;
    let ammo = null;
    if (src.kind === "weapon" && (src.weapon?.isBow || src.weapon?.isCrossbow)) {
      const ammoList = listAvailableAmmo(actor, src.weapon);
      const qty = ammoList.reduce((n, a) => n + a.qty, 0);
      const top = ammoList[0] ?? null;
      ammo = {
        qty,
        low: qty > 0 && qty <= 3,
        empty: qty === 0,
        tip: top ? `${top.name}: ${top.qty} шт.${ammoList.length > 1 ? ` (всего ${qty})` : ""}` : "Нет боеприпасов при себе"
      };
    } else if (src.kind === "weapon" && src.weapon?.isThrown) {
      const qty = Number(src.item?.system?.quantity ?? 0);
      ammo = {
        qty,
        low: qty > 0 && qty <= 1,
        empty: qty === 0,
        tip: `Осталось: ${qty} шт.`
      };
    }
    return {
      key: attackKey(src),
      type: "attack",
      kind: src.kind,
      itemId: src.item?.id ?? "",
      label: src.label,
      img: src.img,
      base: hudAttackBase(actor, src),
      damage: dmg,
      verb: src.isRanged ? "выстрел" : "атака",
      unloaded,
      ammo,
      tip: [
        src.label,
        unloaded ? "РАЗРЯЖЕН (щелчок — перезарядить)" : "",
        src.ability ? src.ability.label : SKILLS[src.skill]?.label,
        `урон ${dmg}`,
        ammo ? `боеприпас: ${ammo.tip}` : "",
        oilInfo ? `масло: ${oilInfo.name}${oilInfo.long ? ` (${oilInfo.long})` : ""}` : "",
        coatInfo ? `яд: ${coatInfo.name} (${coatInfo.long})` : "",
        src.isRanged ? `дистанция ${src.weapon.range}` : ""
      ].filter(Boolean).map(esc).join(" · ")
    };
  });
  const resolve = key => {
    if (!key) return null;
    if (key.startsWith("spell:")) {
      const item = spells.find(i => i.id === key.slice(6));
      return item ? {
        key, type: "spell", itemId: item.id, label: item.name, img: item.img,
        base: item.system.variableCost ? "1+" : item.system.staCost ?? 0,
        tip: `${esc(item.name)} · ${item.system.staCost ?? 0} Вын`,
        spell: true
      } : null;
    }
    return attacks.find(a => a.key === key) ?? null;
  };
  const saved = actor.getFlag(SYSTEM_ID, "hudSockets") ?? [];
  const sockets = [0, 1].map(i => resolve(saved[i]) ?? null);
  // Пустое или пропавшее гнездо — первый удар, которого ещё нет в гнёздах
  for (const i of [0, 1]) {
    if (sockets[i]) continue;
    sockets[i] = attacks.find(a => !sockets.some(s => s?.key === a.key)) ?? null;
  }
  const more = attacks.filter(a => !sockets.some(s => s?.key === a.key));
  return { sources, sockets, more };
}

/** Камешки на ободе медальона и верхняя полоса активных эффектов, состояний и зон. */
function buildStonesAndBuffsContext(actor, system, combat) {
  const maintained = maintainedSpells(actor);
  const maintainedIds = new Set(maintained.map(e => e.id));
  const stoneList = [];
  if (system.shield?.value) {
    stoneList.push({ kind: "steel", img: "systems/vedmak/assets/icons/fx-shield.svg", num: system.shield.value, tip: `Щит — ${system.shield.value} ПЗ` });
  }
  for (const e of maintained) {
    stoneList.push({
      kind: "arcane", img: e.img, key: `m:${e.id}`,
      tip: `${esc(e.name.replace(/^Поддержание:\s*/, ""))} · ${e.flags.vedmak.maintain.cost} Вын за раунд`,
      close: { action: "endMaintained", attr: "data-effect-id", id: e.id, tip: "Снять поддержание" }
    });
  }
  const actorZones = [];
  const multiLevels = (canvas?.scene?.levels?.size ?? 0) > 1;
  for (const r of canvas?.scene?.regions ?? []) {
    const z = r.flags?.vedmak?.zone;
    if (z?.actorUuid !== actor.uuid) continue;
    const left = z.until && combat ? Math.max(0, z.until - combat.round) : null;
    const lvlNames = multiLevels && r.levels?.size
      ? [...r.levels].map(id => canvas.scene.levels.get(id)?.name).filter(Boolean).join(", ")
      : "";
    actorZones.push({ r, z, left, lvlNames });
    stoneList.push({
      kind: "arcane", img: "systems/vedmak/assets/icons/fx-zone.svg", key: `z:${r.id}`,
      tip: `Зона «${esc(r.name)}»${lvlNames ? ` · ${esc(lvlNames)}` : ""}${left !== null ? ` · ${left} р.` : z.maintain ? " · поддерживается" : ""}`,
      close: { action: "endZone", attr: "data-region-id", id: r.id, tip: "Убрать зону со сцены" }
    });
  }
  for (const e of actor.appliedEffects) {
    if (maintainedIds.has(e.id) || !(e.isTemporary || e.statuses.size)) continue;
    const status = [...e.statuses][0];
    const rounds = e.flags?.vedmak?.timed?.rounds || e.flags?.vedmak?.statusRounds || 0;
    const left = rounds ? `${rounds} р.` : (e.isTemporary ? e.duration.label : "");
    const kind = GOOD_STATUSES.includes(status) ? "good" : "bad";
    stoneList.push({
      kind, img: e.img || fallbackIcon(kind, status), key: `e:${e.id}`, left,
      tip: `${esc(e.name)}${left ? ` — ${esc(left)}` : ""}${status && STATUS_HINTS[status] ? `<br>${esc(STATUS_HINTS[status])}` : ""}`,
      close: status ? { action: "toggleStatus", attr: "data-status", id: status, tip: "Снять состояние" } : null
    });
  }
  const shown = stoneList.length > STONE_ANGLES.length ? STONE_ANGLES.length - 1 : stoneList.length;
  const stones = stoneList.slice(0, shown).map((s, i) => {
    const [x, y] = polarPoint(72, STONE_ANGLES[i]);
    return { ...s, x: x.toFixed(1), y: y.toFixed(1) };
  });
  const extraStones = stoneList.length - shown;
  const extraAt = extraStones > 0
    ? (([x, y]) => ({ x: x.toFixed(1), y: y.toFixed(1) }))(polarPoint(72, STONE_ANGLES[shown]))
    : null;

  // Полоса активных баффов, эффектов, состояний и таймеров над HUD
  const buffs = [];
  const seenBuffIds = new Set();
  const seenStatuses = new Set();
  const pushEffectBuff = e => {
    if (!e || seenBuffIds.has(e.id) || !e.active || e.disabled) return;
    seenBuffIds.add(e.id);
    const f = e.flags?.vedmak ?? {};
    const statusId = [...(e.statuses ?? [])][0] ?? "";
    for (const st of e.statuses ?? []) seenStatuses.add(st);
    const isMaintain = !!f.maintain;
    const isOptMaintain = !!f.maintainOptional;
    const tone = effectTone(e, statusId);
    const timer = effectTimer(e, combat);
    const label = isMaintain ? e.name.replace(/^Поддержание:\s*/, "")
      : isOptMaintain ? e.name.replace(/^Продление:\s*/, "") : e.name;
    const lines = [];
    if (isMaintain) lines.push(`Поддержание: ${f.maintain.cost ?? 0} Вын за раунд`);
    if (isOptMaintain) lines.push(`Продление: ${f.maintainOptional.cost ?? 0} Вын за раунд`);
    if (statusId && STATUS_HINTS[statusId]) lines.push(STATUS_HINTS[statusId]);
    const chText = describeChanges(e.system?.changes ?? e.changes);
    if (chText) lines.push(chText);
    const rmText = rollModsText(f.rollMods);
    if (rmText) lines.push(rmText);
    if (f.regen) lines.push(`Регенерация: +${f.regen} ПЗ/ход`);
    if (f.alchemy?.toxicity) lines.push(`Токсичность: +${f.alchemy.toxicity}%`);
    if (f.immune?.length) {
      const names = f.immune.map(id => STATUS_BY_ID.get(id)?.name ?? id).join(", ");
      lines.push(`Невосприимчивость: ${names}`);
    }
    if (!lines.length && e.description) {
      const desc = plainText(e.description);
      if (desc) lines.push(desc.length > 160 ? `${desc.slice(0, 157)}…` : desc);
    }
    const kind = isMaintain ? "maintain" : isOptMaintain ? "optMaintain" : statusId ? "status" : "effect";
    const hint = isMaintain ? "Щелчок — прекратить · ПКМ — открыть"
      : isOptMaintain ? `Щелчок — продлить на 1 раунд (−${f.maintainOptional.cost ?? 0} Вын) · ПКМ — снять`
      : statusId ? "Щелчок — «Состояния» · ПКМ — снять"
      : "Щелчок — открыть эффект";
    buffs.push({
      key: `${kind}:${e.id}`, kind, tone, effectId: e.id, status: statusId, regionId: "",
      name: label, img: e.img || fallbackIcon(tone, statusId), badge: timer.badge,
      tip: buildBuffTip(label, { timer: timer.long, lines, hint })
    });
  };
  for (const e of maintained) pushEffectBuff(e);
  for (const e of actor.effects) pushEffectBuff(e);
  for (const e of actor.appliedEffects) {
    if (seenBuffIds.has(e.id) || !e.active || e.disabled) continue;
    const f = e.flags?.vedmak ?? {};
    if (e.isTemporary || e.statuses?.size || f.zoneAura || f.spellBuff || f.alchemy || f.timed?.rounds > 0 || f.statusRounds > 0) {
      pushEffectBuff(e);
    }
  }
  for (const statusId of actor.statuses ?? []) {
    if (seenStatuses.has(statusId)) continue;
    const st = STATUS_BY_ID.get(statusId);
    const tone = GOOD_STATUSES.includes(statusId) ? "good" : "bad";
    const name = st?.name ?? statusId;
    buffs.push({
      key: `status:${statusId}`, kind: "status", tone, effectId: "", status: statusId, regionId: "",
      name, img: st?.img || fallbackIcon(tone, statusId), badge: "",
      tip: buildBuffTip(name, { lines: [STATUS_HINTS[statusId] ?? ""], hint: "Щелчок — «Состояния» · ПКМ — снять" })
    });
  }
  for (const { r, z, left } of actorZones) {
    const badge = left !== null && left > 0 ? `${left} р.` : (z.maintain ? "∞" : "");
    const long = left !== null ? `${left} р.` : (z.maintain ? "поддерживается" : "");
    buffs.push({
      key: `zone:${r.id}`, kind: "zone", tone: "arcane", effectId: "", status: "", regionId: r.id, itemId: "",
      name: r.name, img: z.aura?.img || "systems/vedmak/assets/icons/fx-zone.svg", badge,
      tip: buildBuffTip(`Зона: ${r.name}`, { timer: long, lines: [z.aura?.text ?? ""], hint: "Щелчок — убрать зону со сцены" })
    });
  }
  // Активные масла и яды на носимом оружии
  for (const w of actor.itemTypes?.weapon ?? []) {
    if (isAway(w, actor)) continue;
    const oilInfo = activeWeaponOilInfo(w);
    if (oilInfo) {
      const targetClass = oilInfo.target === "argentia" || w.flags?.[SYSTEM_ID]?.oilExtra?.grantSilver
        ? "Серебряное покрытие"
        : (MONSTER_CLASSES[oilInfo.target] ? `Против: ${MONSTER_CLASSES[oilInfo.target].toLowerCase()}` : "");
      buffs.push({
        key: `oil:${w.id}`, kind: "weaponOil", tone: "alch", effectId: "", status: "", regionId: "", itemId: w.id,
        name: oilInfo.name, img: "systems/vedmak/assets/icons/fx-alchemy.svg", badge: oilInfo.badge,
        tip: buildBuffTip(oilInfo.name, {
          timer: oilInfo.long,
          lines: [`Оружие: ${w.name}`, targetClass].filter(Boolean),
          hint: "Щелчок — открыть оружие"
        })
      });
    }
    const coatInfo = activeWeaponCoat(w);
    if (coatInfo) {
      const stNames = (coatInfo.statuses ?? []).map(id => STATUS_BY_ID.get(id)?.name ?? id).filter(Boolean).join(", ");
      buffs.push({
        key: `coat:${w.id}`, kind: "weaponCoat", tone: "alch", effectId: "", status: "", regionId: "", itemId: w.id,
        name: coatInfo.name, img: "icons/consumables/potions/bottle-round-corked-green.webp", badge: coatInfo.badge,
        tip: buildBuffTip(coatInfo.name, {
          timer: coatInfo.long,
          lines: [`Яд на клинке: ${w.name}`, stNames ? `Эффект: ${stNames}` : ""].filter(Boolean),
          hint: "Щелчок — открыть оружие"
        })
      });
    }
  }
  buffs.sort((a, b) => (TONE_ORDER[a.tone] ?? 9) - (TONE_ORDER[b.tone] ?? 9));
  return { stones, extraStones, extraAt, buffs };
}

/** Гримуар: строим только при открытой «Магии» (один проход O(N) вместо O(35*N²)). */
function buildMagicContext(actor, system, spells, hud) {
  if (hud.pop !== "magic" || !spells.length) {
    return { allSpells: [], levelGroups: [], favorites: [], magicKinds: [], elements: [] };
  }
  const favIds = actor.getFlag(SYSTEM_ID, "hudFavorites") ?? [];
  const favSet = new Set(favIds);
  const staNow = system.sta?.value ?? 0;
  const blood = system.blood?.value ?? 0;
  const byId = new Map();
  const byKindCount = new Map();
  const buckets = new Map();
  const elemSet = new Set();
  const allSpells = spells.slice().sort((a, b) => compareRu(a.name, b.name)).map(i => {
    const sy = i.system;
    const need = sy.variableCost ? 1 : sy.staCost ?? 0;
    const short = sy.kind === "vampire"
      ? (sy.resource === "sta" ? staNow < need : blood < need && staNow < need)
      : staNow < need;
    const element = sy.element || "mixed";
    const elementLabel = (sy.kind === "spell" || sy.kind === "sign") ? (CONFIG.VEDMAK.MAGIC_ELEMENTS?.[element] ?? "") : "";
    const level = sy.level ?? "";
    const row = {
      id: i.id, name: i.name, img: i.img, kind: sy.kind, level, element, need, short, fav: favSet.has(i.id),
      cost: sy.variableCost ? "1+" : String(sy.staCost ?? 0), search: i.name.toLowerCase(),
      sub: [levelLabel(sy.kind, sy.level), elementLabel].filter(Boolean).join(" · "),
      range: sy.range ?? "", duration: sy.duration ?? "",
      resource: sy.kind === "vampire" ? (sy.resource === "sta" ? "Вын" : "ОК") : "Вын"
    };
    byId.set(i.id, row);
    byKindCount.set(sy.kind, (byKindCount.get(sy.kind) ?? 0) + 1);
    const bk = `${sy.kind}|${level}`;
    let list = buckets.get(bk);
    if (!list) { list = []; buckets.set(bk, list); }
    list.push(row);
    if (sy.kind === "spell" || sy.kind === "sign") elemSet.add(element);
    return row;
  });
  const levelGroups = [];
  for (const kind of MAGIC_ORDER) {
    for (const level of [...LEVEL_ORDER, ""]) {
      const rows = buckets.get(`${kind}|${level}`);
      if (!rows?.length) continue;
      const li = LEVEL_ORDER.indexOf(level);
      levelGroups.push({
        kind, rows,
        label: `${MAGIC_GROUP_LABELS[kind] ?? kind}${level ? ` · ${levelLabel(kind, level)}` : ""}`,
        diamonds: kind === "spell" && li >= 0 ? "◆".repeat(li + 1) + "◇".repeat(Math.max(0, 2 - li)) : ""
      });
    }
  }
  const favRows = favIds.map(id => byId.get(id)).filter(Boolean);
  const favorites = favRows.slice(0, 5).map((sp, n) => ({ ...sp, hotkey: n + 1 }));
  const magicKinds = [
    { id: "all", label: "Все", count: allSpells.length },
    ...(favorites.length ? [{ id: "fav", label: "★", count: favRows.length }] : []),
    ...MAGIC_ORDER.filter(k => byKindCount.has(k)).map(k => ({ id: k, label: MAGIC_GROUP_LABELS[k], count: byKindCount.get(k) }))
  ];
  if (!magicKinds.some(k => k.id === hud.magicKind)) hud.magicKind = "all";
  for (const k of magicKinds) k.active = k.id === hud.magicKind;
  const elements = ELEMENT_ORDER.filter(e => elemSet.has(e))
    .map(e => ({ id: e, label: CONFIG.VEDMAK.MAGIC_ELEMENTS?.[e] ?? e }));
  return { allSpells, levelGroups, favorites, magicKinds, elements };
}

/** Алхимия: группы флаконов строим только при открытой «Алхимии». */
function buildAlchemyContext(actor, usableAlch, pop) {
  if (pop !== "alc" || !usableAlch.length) return [];
  const oiled = new Set(actor.itemTypes.weapon.map(w => w.system.activeOil?.name).filter(Boolean));
  const flasks = usableAlch.slice().sort((a, b) => compareRu(a.name, b.name)).map(i => ({
    id: i.id, name: i.name, img: i.img, kind: i.system.kind, quantity: i.system.quantity, action: i.system.use.action,
    verb: ALCH_VERB[i.system.use.action] ?? "применить", tox: i.system.toxicity || 0,
    onBlade: i.system.use.action === "oil" && oiled.has(i.name),
    tip: [i.name, i.system.toxicity ? `токсичность ${i.system.toxicity}%` : "", i.system.duration, i.system.effect]
      .filter(Boolean).map(esc).join(" · ")
  }));
  return ALCH_GROUPS.map(g => ({ id: g.id, label: g.label, flasks: flasks.filter(g.match) })).filter(g => g.flasks.length);
}

/** Список «Действия»: словесная дуэль (с учётом Verbal Overhaul), захваты, навыки, состояния, приёмы-реакции. */
function buildActionsContext(actor, system, pop) {
  if (pop !== "act") {
    return {
      verbal: [], quickSkills: [], statusList: [], skillOptions: [],
      grappleManeuvers: [], aim: 0, canFlipNow: false, escapeBase: 0, ctReactions: []
    };
  }
  const quickKeys = voEnabled() ? VO_HUD_QUICK : VERBAL_QUICK;
  const verbal = activeVerbalGroups().flatMap(g => g.actions).filter(a => quickKeys.includes(a.key))
    .map(a => ({ key: a.key, label: a.label, base: system.skills?.[a.skill]?.base ?? 0 }));
  const brawlBase = system.skills?.brawling?.base ?? 0;
  const athBase = system.skills?.athletics?.base ?? 0;
  const escapeBase = Math.max(brawlBase, athBase);
  const grappleManeuvers = GRAPPLE_MANEUVERS.map(m => ({
    ...m,
    base: m.key === "pin" ? Math.max(brawlBase, athBase) : brawlBase
  }));
  const quickSkills = ["awareness", "stealth"].map(key => ({
    key, label: SKILLS[key].label.split("/")[0], base: system.skills?.[key]?.base ?? 0
  }));
  const token = actor.token ?? canvas?.tokens?.controlled?.find(t => t.actor === actor)?.document ?? null;
  const canFlipNow = !!token && token.isOwner && canFlip(token);
  const aim = aimBonus(actor, null);
  const roundsByStatus = new Map();
  if (actor.statuses.size) {
    for (const x of actor.appliedEffects) {
      const r = x.flags?.vedmak?.timed?.rounds || x.flags?.vedmak?.statusRounds;
      if (!r) continue;
      for (const id of x.statuses) {
        if (!roundsByStatus.has(id)) roundsByStatus.set(id, `${r}`);
      }
    }
  }
  const statusList = STATUS_EFFECTS.map(s => {
    const on = actor.statuses.has(s.id);
    return { id: s.id, name: s.name, img: s.img, on, good: on && GOOD_STATUSES.includes(s.id), left: on ? (roundsByStatus.get(s.id) ?? "") : "", hint: STATUS_HINTS[s.id] ?? s.name };
  });
  const skillOptions = Object.entries(SKILLS).filter(([k]) => system.skills?.[k]).map(([, s]) => s.label);
  const ctReactions = ctOpt("reactions")
    ? reactionTechniques(actor).map(t => ({ id: t.id, name: t.name, staCost: t.system.staCost || 0, trigger: t.system.trigger || "" }))
    : [];
  return { verbal, quickSkills, statusList, skillOptions, grappleManeuvers, aim, canFlipNow, escapeBase, ctReactions };
}

/** Собрать полный контекст шаблона боевого худа. */
export function buildHudContext(hud, actor, context) {
  const system = actor.system;
  const d = system.derived;
  const combat = game.combat?.started ? game.combat : null;
  const isCurrent = !!combat?.combatant && combat.combatant.actor === actor;
  const isCharacter = actor.type === "character";

  const { hp, sta, wound, used, energy, luck, tox } = buildMedallionContext(actor, system, d, isCharacter);
  const spells = actor.itemTypes.spell;
  const { sources, sockets, more } = buildSocketsContext(actor, system, spells);
  const { stones, extraStones, extraAt, buffs } = buildStonesAndBuffsContext(actor, system, combat);
  const meters = buildHudMeters(actor, system, { combat, energy, used, sources, isCharacter });
  const incomingAttack = findIncomingAttack(actor, 24);
  const weaponSwap = hud.pop === "weapons"
    ? buildWeaponSwapList(actor)
    : { equipped: [], sheathed: [], hasWeaponSwap: hasQuickWeaponSwap(actor), sheathedCount: 0 };
  // Подсказка Бестиария отряда при выборе изученного чудовища целью
  const targetedMonster = [...(game.user?.targets ?? [])].map(t => t.actor).find(a => a?.type === "monster" && !a.system?.isHumanoid) ?? null;
  const targetBestiaryHint = targetedMonster ? bestiaryHudHintFor(targetedMonster) : null;
  // Живая экономика хода (turnEcon из combat.mjs): показываем, сколько действий/ударов уже потрачено в этом ходу
  const rawEcon = isCurrent && combat ? actor.getFlag?.(SYSTEM_ID, "turnEcon") : null;
  const freshEcon = rawEcon && rawEcon.combatId === combat.id && rawEcon.round === combat.round ? rawEcon : null;
  const turnEconMeter = freshEcon && (freshEcon.action || freshEcon.extra || freshEcon.strikes > 0)
    ? {
        action: Boolean(freshEcon.action),
        extra: Boolean(freshEcon.extra),
        strikes: Number(freshEcon.strikes) || 0,
        strikesMax: Number(freshEcon.strikesMax) || 0,
        label: freshEcon.strikesMax > 1
          ? `Удары ${freshEcon.strikes}/${freshEcon.strikesMax}${freshEcon.extra ? " +Доп" : ""}`
          : `${freshEcon.action ? "Действие ✓" : ""}${freshEcon.extra ? " +Доп ✓" : ""}`.trim(),
        tip: `Экономика текущего хода: действие ${freshEcon.action ? "потрачено" : "свободно"}, доп. действие ${freshEcon.extra ? "потрачено" : "свободно"}${freshEcon.strikesMax > 1 ? `, удары ${freshEcon.strikes}/${freshEcon.strikesMax}` : ""}`
      }
    : null;
  // Критические ранения, Решительность (словесная дуэль) и Скакун (PLAN 4.366)
  const critWounds = actor.itemTypes?.critWound ?? [];
  const critWoundsMeter = critWounds.length ? (() => {
    const freshCount = critWounds.filter(w => w.system.state === "fresh").length;
    const lines = critWounds.map(w => {
      const stLbl = CRIT_STATES[w.system.state] ?? w.system.state;
      const lvlLbl = CRIT_LEVELS[w.system.level]?.label ?? "";
      const eff = w.system.current?.text ?? "";
      return `• ${esc(w.name)} (${esc(lvlLbl ? `${lvlLbl}, ${stLbl}` : stLbl)})${eff ? ` — ${esc(eff)}` : ""}`;
    });
    return {
      count: critWounds.length,
      fresh: freshCount > 0,
      tip: `<b>Критические ранения (${critWounds.length})</b><br>${lines.join("<br>")}<br><i>Нажмите, чтобы стабилизировать или лечить</i>`
    };
  })() : null;

  const resolve = currentResolve(actor);
  const duelStacks = actor.getFlag?.(SYSTEM_ID, "duelStacks");
  const duelMods = actor.getFlag?.(SYSTEM_ID, "duelMods");
  const inVerbalCombat = Boolean(
    game.vedmak?.verbalDuel?.hasActor?.(actor)
    || game.vedmak?.verbalDuel?.isActive?.(actor)
    || (duelStacks && Object.keys(duelStacks).length > 0)
    || (duelMods && Object.keys(duelMods).length > 0)
  );
  const verbalMeter = resolve.max > 0 && (inVerbalCombat || resolve.value < resolve.max || resolve.penalty > 0)
    ? {
        value: resolve.value,
        max: resolve.max,
        broken: resolve.value <= 0,
        warn: resolve.value < resolve.max,
        tip: `Решительность (социальный бой): ${resolve.value} из ${resolve.max}${resolve.penalty ? ` (штраф −${resolve.penalty})` : ""} — нажмите, чтобы открыть трекер словесной дуэли`
      }
    : null;

  const mountSt = getMountState(actor);
  const mountMeter = mountSt?.active
    ? {
        name: mountSt.name,
        hp: mountSt.hp,
        hpMax: mountSt.hpMax,
        armor: mountSt.armor,
        calm: mountSt.calm,
        panic: !mountSt.calm,
        down: mountSt.hp <= 0,
        tip: `Скакун: ${esc(mountSt.name)} · ПЗ ${mountSt.hp}/${mountSt.hpMax} · ПБ ${mountSt.armor} · ${mountSt.calm ? "Спокоен" : "В панике!"} — нажмите, чтобы открыть окно скакуна`
      }
    : null;

  // Над медальоном — только ситуативное (прицел, перезарядка, щит, вампир, захват, критраны, решительность, скакун, экономика хода, знания цели)
  const hasMeters = !!(meters.aimMeter || meters.unloadedWeapons.length || meters.shieldMeter || meters.vampireMeter
    || meters.grappledMeter || critWoundsMeter || verbalMeter || mountMeter || turnEconMeter);
  const hasTray = buffs.length > 0 || hasMeters || !!incomingAttack || !!targetBestiaryHint;

  // Алхимия: лёгкий подсчёт всегда; подробные карточки — только когда открыт попап алхимии
  const usableAlch = (actor.itemTypes.alchemical ?? [])
    .filter(i => i.system.quantity > 0 && i.system.use?.action && !i.system.applied && !i.flags?.vedmak?.implant && !isAway(i, actor));
  const flaskCount = usableAlch.reduce((n, i) => n + i.system.quantity, 0);
  const abilityCount = !isCharacter ? (system.abilities?.length ?? 0) : 0;
  const pops = {
    act: true, def: true, magic: spells.length > 0,
    alc: isCharacter || usableAlch.length > 0,
    more: more.length > 0,
    // Смена оружия и ударов в гнёздах: есть оружие или есть чем заменить удар в гнезде (кулак, пинок…) — PLAN 4.318
    weapons: weaponSwap.hasWeaponSwap || (sockets.filter(Boolean).length + more.length) > 1,
    tactics: !isCharacter
  };
  if (hud.pop && !pops[hud.pop]) hud.pop = null;
  const popSlot = hud.popSlot === 1 ? 1 : 0;
  const slotChoices = hud.pop === "weapons"
    ? [...sockets.filter(Boolean), ...more].filter(a => a.type === "attack" && a.key !== sockets[popSlot]?.key)
    : [];

  const isGM = !!game.user.isGM;
  const isPinned = !!(isGM && hud.pinnedActorUuid);
  const gmTurnActorName = (combat && isGM && !isCurrent && combat.combatant?.actor) ? combat.combatant.actor.name : "";
  const gmCanPin = !!(isGM && (combat || isPinned));

  const tactics = hud.pop === "tactics" && !isCharacter ? analyzeMonsterTactics(actor) : null;
  const defenses = hud.pop === "def" ? buildHudDefenses(actor, system, meters.defenseMeter) : [];
  const deathThreshold = (d.stun ?? 0) - (system.deathSaves?.penalty ?? 0);
  const canResetSaves = (Number(system.deathSaves?.penalty) || 0) > 0 || (Number(actor._source?.system?.bonus?.stun) || 0) !== 0;
  const magic = buildMagicContext(actor, system, spells, hud);
  const alchemy = buildAlchemyContext(actor, usableAlch, hud.pop);
  const act = buildActionsContext(actor, system, hud.pop);
  const forms = buildFormStates(actor, isCharacter);
  const volume = Number(setting("fxVolume", 0.7));
  let canDropFall = false;
  let fallSub = "";
  if (hud.pop === "act" && (isGM || actor.isOwner)) {
    const tokDoc = actor.token ?? actorTokenDoc(actor, canvas?.scene) ?? actorToken(actor)?.document ?? null;
    if (tokDoc) {
      const lower = findLowerLevelForToken(tokDoc);
      const above = tokenHeightAboveFloor(tokDoc);
      if (lower) { canDropFall = true; fallSub = `→ ${lower.name}`; }
      else if (above >= 2) { canDropFall = true; fallSub = `с высоты ${above} м`; }
    }
  }

  return Object.assign(context, {
    actor, actorTip: esc(actor.name), hp, sta, energy, luck, tox, wound, arcs: ARCS, ticks: TICKS,
    sockets, more, stones, extraStones, extraAt, buffs,
    defenseMeter: meters.defenseMeter,
    vigorMeter: meters.vigorMeter,
    aimMeter: meters.aimMeter,
    unloadedWeapons: meters.unloadedWeapons,
    shieldMeter: meters.shieldMeter,
    vampireMeter: meters.vampireMeter,
    grappledMeter: meters.grappledMeter,
    critWoundsMeter,
    verbalMeter,
    mountMeter,
    adrenalineMeter: meters.adrenalineMeter,
    hasMeters,
    hasTray,
    incomingAttack,
    targetBestiaryHint,
    turnEconMeter,
    weaponSwap,
    isGM,
    isPinned,
    gmCanPin,
    gmTurnActorName,
    defenses, stun: d.stun, deathThreshold, dying: d.dying, canResetSaves,
    allSpells: magic.allSpells,
    spellCount: spells.length,
    levelGroups: magic.levelGroups,
    favorites: magic.favorites,
    magicKinds: magic.magicKinds,
    elements: magic.elements,
    magicQuery: hud.magicQuery,
    alchemy, flaskCount,
    tactics, abilityCount, monsterDead: !isCharacter && (system.hp?.value ?? 1) <= 0,
    verbal: act.verbal,
    grappleManeuvers: act.grappleManeuvers,
    isGrappled: meters.isGrappled,
    escapeBase: act.escapeBase,
    quickSkills: act.quickSkills,
    statusList: act.statusList,
    rec: d.rec,
    aim: act.aim,
    aimPips: [1, 2, 3].map(n => n <= act.aim),
    canFlip: act.canFlipNow,
    canDropFall, fallSub,
    trueForm: forms.trueForm,
    bearForm: forms.bearForm,
    snailSlime: forms.snailSlime,
    adrenalineRule: meters.adren.enabled,
    adrenaline: meters.adren.value,
    adrenalineState: meters.adren,
    adrenalineTemp: meters.adren.tempHp,
    reactionMeter: meters.reactionMeter,
    ctMishapEnabled: !!ctOpt("mishapRoll"),
    ctReactions: act.ctReactions,
    skillOptions: act.skillOptions,
    pops, pop: hud.pop, popIn: hud.popIn, popSlot, slotChoices, slotSide: popSlot === 1 ? "side-r" : "side-l", collapsed: hud.collapsed, isCurrent, isCharacter, inCombat: !!combat,
    canAdvance: !!combat && (isCurrent || game.user.isGM),
    volume, volPct: Math.round(volume * 100)
  });
}
