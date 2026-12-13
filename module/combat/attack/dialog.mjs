// Окно настройки атаки: предпросмотр основы/урона по виду атаки и сбор параметров DialogV2.

import { SKILLS } from "../../config/skills.mjs";
import {
  ATTACK_SITUATIONS, RANGE_BANDS, WEIGHT_MODS, locationGlyph, locationsForActor
} from "../../config/combat.mjs";
import { bindDialog, commonFields, foldState, readCommon } from "../../dice/dialog-ui.mjs";
import { renderTemplate, tidyDamage, esc } from "../../util.mjs";
import { statusRollMods, isFrightenedOf } from "../statuses.mjs";
import { weatherAttackParts } from "../../calendar/calendar.mjs";
import { weaponMount } from "../prosthetics.mjs";
import { ctEnabled, ctOpt } from "../../config/combat-techniques.mjs";
import {
  hasTechnique, catAimReduction, viperDualBonus, catSetActive,
  hasTwoDifferentWeapons, isSpearOrLance, isSwordWeapon
} from "../combat-techniques.mjs";
import { resolveActor, armWoundParts, actorTokenDoc } from "../common.mjs";
import { wallCover } from "../cover.mjs";
import { tokenElevationDelta, sameOrVisibleLevel, hasSurfaceBetween, tokenLevelId } from "../../core/levels.mjs";
import {
  drainOption, schoolWaiveLabel, usesArm, monsterExtraAction, listAvailableAmmo,
  weaponReachMeters, weaponReachLabel, targetMeleeReach, equippedOneHandedWeapons, offhandPenalty
} from "./common.mjs";
import { weaponRunewords, actorRuneword } from "../../crafting/glyphs.mjs";
import { underwaterBonuses } from "../../crafting/alchemy-triggers.mjs";

/** Ситуационный модификатор атаки с учётом «Косатки» / «Отвара из жагницы». */
function attackSituationFor(actor, key) {
  const s = ATTACK_SITUATIONS[key];
  if (!s || key !== "water") return s;
  const uw = underwaterBonuses(actor);
  if (uw.noWaterCombatPenalty) return { ...s, mod: 0, label: `${s.label} — ${uw.sources[0] || "Жагница"}: без штрафа` };
  if (uw.clearSight && s.mod < 0) return { ...s, mod: Math.trunc(s.mod / 2), label: `${s.label} — ${uw.sources[0] || "Косатка"}: штраф ÷2` };
  return s;
}

/** Основа броска для вида атаки — та же арифметика, что в rollAttack. */
function attackBase(actor, src, typeKey) {
  const typeCfg = src.types[typeKey] ?? Object.values(src.types)[0];
  let base;
  // Уровень способности вместо навыка: у вида атаки (способности древа) или у источника («Удар сверху»)
  const ability = typeCfg.ability ?? (typeCfg.skill ? null : src.ability);
  if (ability) {
    const stat = actor.system.stats[ability.stat];
    base = (stat?.effective ?? 0) + (ability.value ?? 0) + (actor.system.derived?.actionMod ?? 0);
  } else {
    const skillKey = typeCfg.skill ?? src.skill;
    const skill = actor.system.skills[skillKey];
    const stat = actor.system.stats[SKILLS[skillKey].stat];
    const sum = stat.effective + skill.total + skill.penalty;
    base = sum;
    if (skill.base !== Math.max(0, sum)) base += skill.base - sum;
  }
  if (src.accuracy && !typeCfg.skill) base += src.accuracy;
  if (typeKey === "disarm" && !src.isRanged && (src.weapon?.effects ?? []).some(e => e.key === "bladeCatcher")) base += 2;
  if (actor.system.fx?.accuracy && !typeCfg.skill) base += actor.system.fx.accuracy;
  if (src.kind === "weapon") base += weaponMount(actor, src.item)?.mod ?? 0;
  for (const m of statusRollMods(actor, "attack")) base += Number(m.value) || 0;
  for (const m of weatherAttackParts(actor, src)) base += m.value;
  if (usesArm(src, typeKey)) for (const m of armWoundParts(actor)) base += m.value;
  if (actor.statuses?.has("flying") && actor.system.derived?.crit?.flight) base += actor.system.derived.crit.flight;
  return base;
}

/** Формула урона вида атаки для показа в окне: то же, что уйдёт в карточку. */
function previewDamage(actor, src, typeKey) {
  const typeCfg = src.types[typeKey] ?? Object.values(src.types)[0];
  const unarmed = src.kind === "unarmed" || src.kind === "prosthetic";
  let formula = src.weapon.damage;
  let mult = typeCfg.damage ?? 1;
  if (unarmed) {
    formula = typeCfg.damage === "kick" ? src.weapon.kick
      : typeCfg.damage === "punch" ? src.weapon.punch
      : (typeof typeCfg.damage === "string" ? typeCfg.damage : "");
    mult = typeCfg.mult ?? 1;
  }
  if (!formula || !mult) return { formula: "", mult: 1 };
  const bonus = actor.system.derived?.damageBonus ?? 0;
  if (bonus && !src.weapon.ram && !typeCfg.fixedDamage) formula = `${formula} ${bonus > 0 ? "+" : "-"} ${Math.abs(bonus)}`;
  return { formula, mult };
}

/** Мелкая подпись на кнопке вида атаки: штраф и что с уроном. */
function typeNote(typeCfg, mod, damage) {
  const bits = [];
  if (mod) bits.push(mod > 0 ? `+${mod}` : `−${Math.abs(mod)}`);
  if (!damage.formula) bits.push("без урона");
  else if (damage.mult === 0.5) bits.push("урон ½");
  else if (damage.mult !== 1) bits.push(`урон ×${damage.mult}`);
  if (typeCfg.staCost) bits.push(`${typeCfg.staCost} Вын`);
  if (typeCfg.ignoreArmor) bits.push("мимо брони");
  if (typeCfg.nonLethal) bits.push("несмертельно");
  return bits.join(" · ");
}

export async function attackDialog(actor, src, targets, cfg, suggested) {
  const target = resolveActor(targets[0]?.tokenUuid ?? targets[0]?.actorUuid);
  const autoSituations = new Set(cfg.situations);
  if (target?.statuses.has("immobilized")) autoSituations.add("immobilized");
  if (!src.isRanged && target?.statuses.has("activeDodge")) autoSituations.add("activeDodge");
  // «Страх» уже добавлен в cfg.situations в attack() — здесь страхуемся на случай прямого вызова
  if (isFrightenedOf(actor, target)) autoSituations.add("frightened");

  const hunterAim = !autoSituations.has("quickDraw") && ![...autoSituations].some(k => /^aim\d$/.test(k))
    && Number(cfg.hunterAimBonus) > 3
    ? Math.floor(Number(cfg.hunterAimBonus))
    : 0;

  const types = Object.entries(src.types).map(([key, t]) => {
    const waived = !!schoolWaiveLabel(actor, key);
    const mod = waived ? 0 : t.mod ?? 0;
    const damage = previewDamage(actor, src, key);
    return {
      key, label: t.label, hint: t.hint ?? t.hit ?? "", mod,
      base: attackBase(actor, src, key) + hunterAim, dmult: damage.mult, damage: damage.formula,
      note: typeNote(t, mod, damage), selected: key === cfg.attackType
    };
  });
  const current = types.find(t => t.selected) ?? types[0];

  const locList = locationsForActor(target);
  const aimReduce = catAimReduction(actor);
  const locations = [{ key: "", label: "Случайно", note: "d10", mod: 0, selected: !cfg.aim, glyph: locationGlyph("") }].concat(
    Object.entries(locList).map(([key, l]) => {
      const pen = Math.min(0, (l.penalty ?? 0) + aimReduce);
      return { key, label: l.label, note: String(pen), mod: pen, selected: key === cfg.aim, glyph: locationGlyph(key, l) };
    })
  );

  // Доступные опции хоумрула «Боевые приёмы» для этого источника атаки
  const ctOpts = [];
  if (ctEnabled()) {
    const isMeleeWep = src.kind === "weapon" && !src.isRanged;
    if (src.weapon?.wolfVersatile) {
      ctOpts.push({ name: "ctTwoHandWolf", label: "Меч Волка двумя руками", note: "+1 Т, +1d6 У", mod: 1, checked: cfg.ctTwoHandWolf });
    }
    if (ctOpt("lethalUnarmed") && (src.kind === "unarmed" || isMeleeWep || src.kind === "shield")) {
      ctOpts.push({ name: "ctLethalUnarmed", label: "Смертельный удар без оружия / эфесом", note: "тип Л (Лёгкий)", mod: 0, checked: cfg.ctLethalUnarmed });
    }
    if (ctOpt("dualWieldOverhaul") && isMeleeWep && (src.weapon.hands ?? 1) === 1 && hasTwoDifferentWeapons(actor)) {
      const bonus = viperDualBonus(actor);
      ctOpts.push({ name: "ctDualWield", label: "Парное оружие (разные клинки)", note: `+${bonus} к быстрой`, mod: bonus, checked: cfg.ctDualWield });
    }
    if (isMeleeWep && isSwordWeapon(src.item) && hasTechnique(actor, "mordhau")) {
      ctOpts.push({ name: "ctMordhau", label: "Мордшлаг (сильная)", note: "1 Вын · Д + ошеломл.", mod: 0, checked: cfg.ctMordhau });
    }
    if (isMeleeWep && src.weapon.category !== "smallBlade" && hasTechnique(actor, "lunge")) {
      ctOpts.push({ name: "ctLunge", label: "Выпад (без движения)", note: "3 Вын · +1 м", mod: 0, checked: cfg.ctLunge });
    }
    if (isMeleeWep && (src.weapon.damageTypes?.length ?? 0) > 1 && hasTechnique(actor, "slashAndThrust")) {
      ctOpts.push({ name: "ctSlashThrust", label: "Рубка и укол (2-й удар др. типа)", note: "+1 к атаке", mod: 1, checked: cfg.ctSlashThrust });
    }
    if (isMeleeWep && isSpearOrLance(src.item) && hasTechnique(actor, "couchedLance")) {
      ctOpts.push({ name: "ctCouchedLance", label: "Копьё наперевес (верхом)", note: "3 Вын · до 10d6", mod: 0, checked: cfg.ctCouchedLance });
    }
    if (ctOpt("improvedGrappling") && (src.kind === "unarmed" || src.weapon?.category === "natural")) {
      const inGrapple = actor.statuses?.has("grappled") || target?.statuses?.has("grappled");
      ctOpts.push({
        name: "ctPhysiqueGrapple",
        label: inGrapple ? "Грубая сила (Сила в захвате)" : "Борьба через Силу",
        note: inGrapple ? "Сила без штрафа" : "Сила −2",
        mod: 0, checked: cfg.ctPhysiqueGrapple
      });
    }
    if (ctOpt("oneAndQuarterHand") && !src.isRanged) {
      ctOpts.push({ name: "ctOneQuarter", label: "В одну с четвертью руку", note: "−1", mod: -1, checked: cfg.ctOneQuarter });
    }
    if (ctOpt("dominantHand")) {
      ctOpts.push({ name: "ctOffHand", label: "Неведущая рука", note: "−2", mod: -2, checked: cfg.ctOffHand });
    }
  }
  // Базовый парный бой корника: при ≥2 экипированных одноручных оружиях (если хоумрул не заменил парный бой)
  if (src.kind === "weapon" && (src.weapon.hands ?? 1) === 1 && equippedOneHandedWeapons(actor).length >= 2
    && !ctOpt("dualWieldOverhaul") && !ctOpt("dominantHand")) {
    const oh = offhandPenalty(actor);
    const ohNote = oh.value ? `−${Math.abs(oh.value)}` : (oh.reason ? `0 (${oh.reason})` : "0");
    ctOpts.push({ name: "offhand", label: "Неосновная рука", note: ohNote, mod: oh.value, checked: !!cfg.offhand });
  }
  const catExtraDiscount = catSetActive(actor);
  const adrenPerDie = weaponRunewords(src.weapon).find(r => r.fx.adrenalineStaCost)?.fx.adrenalineStaCost
    ?? actorRuneword(actor, "adrenalineStaCost")?.fx.adrenalineStaCost
    ?? 10;

  const usesAmmo = src.kind === "weapon" && Boolean(src.weapon?.isBow || src.weapon?.isCrossbow);
  const rawAmmo = usesAmmo ? listAvailableAmmo(actor, src.weapon) : [];
  const defaultAmmoId = (cfg.ammoId && rawAmmo.some(a => a.id === cfg.ammoId))
    ? cfg.ammoId
    : (rawAmmo[0]?.id ?? "");
  const ammoOptions = rawAmmo.map(a => ({
    ...a,
    selected: a.id === defaultAmmoId,
    label: `${a.name} — ${a.qty} шт.${a.traitsLabel ? ` (${a.traitsLabel})` : ""}`
  }));
  const ammoTrackOn = actor.type === "character" && Boolean(game.settings.get("vedmak", "ammo"));

  const skillLabel = src.types[current.key]?.ability ? src.types[current.key].ability.label
    : (src.ability && !src.types[current.key]?.skill)
    ? src.ability.label
    : SKILLS[src.types[current.key]?.skill ?? src.skill].label;
  const targetNames = targets.map(t => t.name).join(", ");
  let content = await renderTemplate("systems/vedmak/templates/dialog/attack.hbs", {
    src, targets, cfg, types, locations, ctOpts,
    usesAmmo, ammoOptions, ammoTrackOn,
    extraActionMod: catExtraDiscount ? -2 : -3,
    extraActionCost: catExtraDiscount ? 2 : 3,
    head: {
      title: targetNames || src.label, img: src.img, base: current.base,
      subtitle: [targetNames ? src.label : "", `${skillLabel} ${current.base}`,
        current.damage ? `урон ${tidyDamage(current.damage)}` : "без урона",
        src.concealNote || ""].filter(Boolean).join(" · "),
      note: targets.length ? "" : "Цель не выбрана — защиту бросят из карточки выделенным токеном.",
      noteWarn: !targets.length
    },
    bands: Object.entries(RANGE_BANDS).map(([key, b]) => ({ key, ...b, selected: key === cfg.band })),
    suggested, beyond: suggested.band === "beyond",
    situations: Object.keys(ATTACK_SITUATIONS).map(key => ({ key, ...attackSituationFor(actor, key), checked: autoSituations.has(key) })),
    foldSituations: foldState("attackSituations", false),
    // Штраф ран руки — в строке «уже в основе»; основа каждого вида атаки считает его сама (пинку — нет)
    statusMods: [...statusRollMods(actor, "attack"), ...weatherAttackParts(actor, src),
      ...(hunterAim > 3 ? [{ label: `Прицеливание (${hunterAim} р., Взгляд охотника)`, value: hunterAim }] : []),
      ...armWoundParts(actor).map(p => ({ ...p, label: `${p.label}: атаки рукой` })),
      ...(actor.statuses?.has("flying") && actor.system.derived?.crit?.flight ? [{ label: "Ранение крыла (в полёте)", value: actor.system.derived.crit.flight }] : [])],
    weights: Object.entries(WEIGHT_MODS).map(([key, w]) => ({ key, label: w.label, selected: key === cfg.weight })),
    // Доп. действие атаки: у персонажа всегда, у НИП — если ведущий включил настройку (PLAN 4.264)
    staCost: actor.type === "character" || (actor.type === "monster" && monsterExtraAction()),
    adrenalineMax: game.settings.get("vedmak", "adrenaline") && actor.type === "character" ? (actor.system.adrenaline?.value ?? 0) : 0,
    isMonster: actor.type === "monster",
    drain: drainOption(actor, src),
    total: { base: current.base, damage: tidyDamage(current.damage) },
    ...commonFields({ luckMax: actor.system.luck?.value ?? 0, mod: cfg.mod, damage: current.damage, damageMod: cfg.damageMod })
  });

  // Свойства оружия ближнего боя и особые пометки: досягаемость (2/3/4 м), ловящий лезвия, опутывающее, незаметное
  const wEffs = src.weapon?.effects ?? [];
  const reach = src.isRanged ? 0 : (src.weapon?.reach ?? weaponReachMeters(src.weapon));
  const reachLabel = src.weapon?.reachLabel || weaponReachLabel(src.weapon);
  const dist = suggested?.distance ?? null;
  const foeReach = !src.isRanged && target ? targetMeleeReach(target) : 0;
  const propChips = [];
  const propHints = [];
  if (!src.isRanged && reach > 1) {
    propChips.push(`<span class="chip" data-reach-chip data-tooltip="${esc(reachLabel)}"><span>Досягаемость <b>${reach} м</b></span></span>`);
  }
  if (!src.isRanged && wEffs.some(e => e.key === "bladeCatcher")) {
    propChips.push(`<span class="chip" data-tooltip="Бонус +2 к Разоружению"><span>Ловящий лезвия <b>+2 Разоруж.</b></span></span>`);
  }
  if (wEffs.some(e => e.key === "entangling")) {
    propChips.push(`<span class="chip" data-tooltip="При попадании цель обездвижена до освобождения (Атлетика/Ловкость)"><span>Опутывающее <b>Обездвиж.</b></span></span>`);
  }
  if (src.concealNote) {
    propChips.push(`<span class="chip" data-tooltip="Оружие легко спрятать"><span>${esc(src.concealNote)}</span></span>`);
  }
  // Превышение высоты / другой этаж / сплошное перекрытие между атакующим и целью (Foundry v14 Levels)
  const targetDoc = (() => { try { return targets[0]?.tokenUuid ? fromUuidSync(targets[0].tokenUuid) : null; } catch { return null; } })();
  const fromDoc = targetDoc?.parent ? actorTokenDoc(actor, targetDoc.parent) : null;
  if (fromDoc && targetDoc && fromDoc.parent === targetDoc.parent) {
    const scene = fromDoc.parent;
    const dz = tokenElevationDelta(fromDoc, targetDoc);
    if (dz !== null && Math.abs(dz) >= 1) {
      const arrow = dz > 0 ? "↑" : "↓";
      const sign = dz > 0 ? "+" : "−";
      const absZ = Math.round(Math.abs(dz) * 10) / 10;
      propChips.push(`<span class="chip" data-elev-chip data-tooltip="Разница высот между целью и атакующим"><span>Высота <b>${arrow} ${sign}${absZ} м</b></span></span>`);
      if (dz <= -2) {
        propHints.push(`<p class="hint">Позиция на возвышенности (+${absZ} м над целью).</p>`);
      } else if (dz >= 2) {
        propHints.push(`<p class="hint">Цель на возвышенности (+${absZ} м выше атакующего).</p>`);
      }
    }
    const lvlA = tokenLevelId(fromDoc);
    const lvlB = tokenLevelId(targetDoc);
    if (lvlA && lvlB && lvlA !== lvlB) {
      const lvlName = scene.levels?.get(lvlB)?.name ?? "другом этаже";
      if (!sameOrVisibleLevel(fromDoc, targetDoc)) {
        propHints.push(`<p class="hint warn">Цель на этаже «${esc(lvlName)}» — этажи не просматриваются друг с друга.</p>`);
      } else if (hasSurfaceBetween(fromDoc, targetDoc, "sight")) {
        propHints.push(`<p class="hint warn">Между этажами («${esc(lvlName)}») сплошное перекрытие — проверьте линию видимости.</p>`);
      }
    } else if (dz !== null && Math.abs(dz) >= 1 && hasSurfaceBetween(fromDoc, targetDoc, "sight")) {
      propHints.push(`<p class="hint warn">Между высотами на пути сплошное перекрытие (навес/платформа) — проверьте линию видимости.</p>`);
    }
    // Предпросмотр укрытия и темноты на сцене прямо в диалоге атаки (PLAN 4.363)
    const cov = wallCover(fromDoc.uuid, targetDoc.uuid);
    if (cov) {
      propChips.push(`<span class="chip" data-cover-chip data-tooltip="Цель прикрыта укрытием: при попадании ПБ укрытия вычитается из урона"><span>Укрытие <b>${esc(cov.label)} (${cov.sp} ПБ)</b></span></span>`);
      propHints.push(`<p class="hint">На линии удара укрытие «${esc(cov.label)}» (${cov.sp} ПБ).</p>`);
    }
    const dark = Number(scene.environment?.darknessLevel ?? 0);
    if (dark >= 0.6) {
      const darkPct = Math.round(dark * 100);
      propChips.push(`<span class="chip" data-dark-chip data-tooltip="Уровень темноты на сцене ${darkPct}%"><span>Тьма <b>${darkPct}%</b></span></span>`);
      propHints.push(`<p class="hint">На сцене темно (${darkPct}%) — без факела, Кошки или ночного зрения учтите штраф темноты.</p>`);
    }
  }
  if (!src.isRanged && dist !== null) {
    const gridLimit = canvas.grid?.distance ?? 2;
    const effLimit = reach > 1 ? reach : Math.max(reach, gridLimit);
    const fmtDist = Math.round(dist * 10) / 10;
    if (dist > effLimit) {
      propHints.push(`<p class="hint warn">До цели ${fmtDist} м — превышает досягаемость оружия (${reach} м).</p>`);
    } else if (reach > 1 && foeReach > 0 && reach > foeReach) {
      propHints.push(`<p class="hint">Преимущество досягаемости (${reach} м против ${foeReach} м у цели · дистанция ${fmtDist} м).</p>`);
    }
  } else if (!src.isRanged && reach > 1 && foeReach > 0 && reach > foeReach) {
    propHints.push(`<p class="hint">Преимущество досягаемости (${reach} м против ${foeReach} м у цели).</p>`);
  }
  if (propChips.length || propHints.length) {
    const propsHtml = `<div class="dlg-group vd-weapon-props"><span class="dlg-label">СВОЙСТВА ОРУЖИЯ</span>`
      + `${propChips.length ? `<div class="opt-row">${propChips.join("")}</div>` : ""}${propHints.join("")}</div>`;
    content = content.replace('<details class="dlg-group fold" data-fold="attackSituations"', `${propsHtml}<details class="dlg-group fold" data-fold="attackSituations"`);
  }

  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Атака: ${src.label}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "attack-dialog"],
    position: { width: 560 },
    content,
    render: (event, dialog) => bindDialog(dialog, {
      mods: form => {
        let delta = 0;
        if (hunterAim > 3) {
          const dropHunter = !!(form.elements["sit.quickDraw"]?.checked
            || form.elements["sit.aim1"]?.checked || form.elements["sit.aim2"]?.checked || form.elements["sit.aim3"]?.checked);
          if (dropHunter) delta -= hunterAim;
        }
        const oh = form.elements.offhand;
        if (!oh) return delta;
        const isDual = form.elements.attackType?.value === "dual";
        oh.disabled = isDual;
        oh.closest("label")?.classList.toggle("dim", isDual);
        if (isDual && oh.checked) delta -= (Number(oh.dataset.mod) || 0);
        return delta;
      },
      // Разбег — после множителя сильной атаки, как и в броске урона (стр. 171)
      damageExtra: form => {
        const dice = form.elements.gallop?.checked ? 5 : Math.min(5, Math.floor((Number(form.elements.chargeMeters?.value) || 0) / 2));
        const w = WEIGHT_MODS[form.elements.weight?.value]?.mult ?? 1;
        const adren = Math.max(0, Number(form.elements.adrenaline?.value) || 0);
        const parts = [];
        if (dice) parts.push(` + ${dice}d6${w === 0.5 ? " ×½" : w !== 1 ? ` ×${w}` : ""}`);
        if (adren) parts.push(` + ${adren}d6`);
        const adrenNote = dialog.element.querySelector("[data-attack-adren-note]");
        if (adrenNote) {
          const staNow = actor.system.sta?.value ?? 0;
          const staCost = adren * adrenPerDie;
          adrenNote.textContent = adren ? `+${adren}d6, −${staCost} Вын${staCost > staNow ? " (не хватает!)" : ""}` : `есть ${actor.system.adrenaline?.value ?? 0}, −${adrenPerDie} Вын/кость`;
          adrenNote.classList.toggle("warn", staCost > staNow);
        }
        return parts.join("");
      }
    }),
    buttons: [{
      action: "attack", label: "Атаковать", default: true,
      callback: (event, button) => {
        const f = button.form.elements;
        const ammoId = f.ammoId?.value ?? "";
        if (ammoId) src.ammoId = ammoId;
        const situations = Object.keys(ATTACK_SITUATIONS).filter(k => f[`sit.${k}`]?.checked);
        const keepHunterAim = hunterAim > 3 && !situations.includes("quickDraw") && !situations.some(k => /^aim\d$/.test(k));
        return {
          ...readCommon(f, actor.system.luck?.value ?? 0),
          attackType: f.attackType.value,
          aim: f.aim.value,
          band: f.band?.value ?? "",
          ammoId,
          situations,
          hunterAimBonus: keepHunterAim ? hunterAim : 0,
          extraAction: !!f.extraAction?.checked,
          adrenaline: Math.max(0, Number(f.adrenaline?.value) || 0),
          drain: f.drain?.checked ? (f.drainMode?.value || "blood") : "",
          chargeMeters: Number(f.chargeMeters?.value) || 0,
          gallop: !!f.gallop?.checked,
          weight: f.weight?.value ?? "light",
          ctTwoHandWolf: !!f.ctTwoHandWolf?.checked,
          ctLethalUnarmed: !!f.ctLethalUnarmed?.checked,
          ctDualWield: !!f.ctDualWield?.checked,
          ctMordhau: !!f.ctMordhau?.checked,
          ctLunge: !!f.ctLunge?.checked,
          ctSlashThrust: !!f.ctSlashThrust?.checked,
          ctCouchedLance: !!f.ctCouchedLance?.checked,
          ctPhysiqueGrapple: !!f.ctPhysiqueGrapple?.checked,
          ctOneQuarter: !!f.ctOneQuarter?.checked,
          ctOffHand: !!f.ctOffHand?.checked,
          offhand: f.attackType.value !== "dual" && !!f.offhand?.checked
        };
      }
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return result === "cancel" ? null : result;
}
