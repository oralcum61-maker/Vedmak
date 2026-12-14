// Контекст вкладки «Бой»: атаки, защиты, броня по частям тела, щиты, адреналин, борьба, словесная дуэль и приёмы.

import { SKILLS } from "../../config/skills.mjs";
import { GRAPPLE_MANEUVERS } from "../../config/combat.mjs";
import { attackSources, isWeaponUnloaded } from "../../combat/attack.mjs";
import { adrenalineState } from "../../combat/adrenaline-state.mjs";
import { ctEnabled, ctOpt, TECHNIQUE_TIERS, WITCHER_ARMOR_SETS, activeWitcherSets } from "../../config/combat-techniques.mjs";
import { reactionState } from "../../combat/combat-techniques.mjs";
import { aimBonus } from "../../combat/aim.mjs";
import { activeHexesOf } from "../../magic/cast.mjs";
import { compareRu, worldSetting, plainText, tidyDamage } from "../../util.mjs";
import { weaponEffectTip, ARMOR_RESIST_HINTS } from "../../config/items.mjs";
import { verbalContext } from "../../combat/verbal.mjs";
import { prepareEffectsContext } from "./effects-context.mjs";

const DEFENSE_ABOUT = {
  dodge: "уйти с линии удара",
  athletics: "шаг на ½ Скор",
  brawling: "блок рукой и приёмы",
  melee: "блок и парирование"
};

/** Подготовить в `context` все данные вкладки «Бой» (кроме переключения подвкладок листа). */
export function prepareCombatContext(actor, context) {
  const system = actor.system;
  context.aimRounds = aimBonus(actor, null);
  context.attacks = attackSources(actor).map(src => {
    const skill = system.skills?.[src.skill];
    const rel = src.item?.system.reliability ?? src.reliability;
    const w = src.weapon ?? {};
    return {
      kind: src.kind, itemId: src.item?.id ?? "", label: src.label, img: src.img,
      skillLabel: SKILLS[src.skill]?.label ?? "", base: (skill?.base ?? 0) + (src.accuracy || 0),
      damage: w.punch !== undefined ? `${w.punch} / ${w.kick}` : tidyDamage(w.damage),
      damageLabel: w.punch !== undefined ? "рука / нога" : "урон",
      damageLong: w.punch !== undefined || String(w.damage ?? "").length > 9,
      equipped: src.item ? !!src.item.system.equipped || src.item.system.category === "natural" : true,
      reliability: rel?.max ? rel : null, relPct: rel?.max ? Math.round((rel.value / rel.max) * 100) : 0,
      isRanged: src.isRanged,
      range: src.isRanged ? w.range : null,
      oil: w.oil ? `масло: ${w.oil.target || w.oil.name}` : "",
      silver: w.silverDamage ? `серебро ${w.silverDamage}` : "",
      // Серебро — своей пометкой выше; старые предметы хранили его ещё и свойством «silver» (без подписи в настройках)
      traits: (w.effects ?? []).filter(e => !(e.key === "silver" && w.silverDamage)).map(e => {
        const cfg = CONFIG.VEDMAK.WEAPON_EFFECTS?.[e.key];
        return `${cfg?.label ?? (e.key === "silver" ? "серебро" : e.key)}${e.value ? ` ${e.value}` : ""}`;
      }).join(", "),
      // Те же свойства по одному — с подсказкой, что каждое делает (PLAN 4.319)
      traitList: (w.effects ?? []).filter(e => !(e.key === "silver" && w.silverDamage)).map(e => {
        const cfg = CONFIG.VEDMAK.WEAPON_EFFECTS?.[e.key];
        return {
          label: `${cfg?.label ?? (e.key === "silver" ? "серебро" : e.key)}${e.value ? ` ${e.value}` : ""}`,
          tip: e.key === "silver" ? "Серебро: полный урон чудовищам, уязвимым к серебру." : weaponEffectTip(e.key, e.value)
        };
      }),
      nonLethal: !!w.nonLethal,
      unloaded: src.kind === "weapon" && isWeaponUnloaded(src.item),
      attackSpeed: actor.type === "monster" && src.kind === "weapon" ? src.item.system.attackSpeed : null
    };
  });
  context.defenses = ["dodge", "athletics", "brawling", "melee"].map(key => ({
    key, label: SKILLS[key].label, base: system.skills?.[key]?.base ?? 0, about: DEFENSE_ABOUT[key] ?? ""
  }));
  const deathPenalty = Number(system.deathSaves?.penalty) || 0;
  const stunBonus = Number(actor._source?.system?.bonus?.stun) || 0;
  if (deathPenalty > 0 || stunBonus !== 0) {
    const parts = [];
    const tips = [];
    if (deathPenalty > 0) {
      parts.push(`Порог против смерти падает на 1 за каждое испытание: пройдено ${deathPenalty}`);
      tips.push("накопленный штраф против смерти");
    }
    if (stunBonus !== 0) {
      parts.push(`ручная правка Уст: ${stunBonus > 0 ? `+${stunBonus}` : `−${Math.abs(stunBonus)}`}`);
      tips.push("ручную правку Уст");
    }
    context.saveResetHint = `${parts.join(" · ")}.`;
    context.saveResetTip = `Вернуть по умолчанию: сбросить ${tips.join(" и ")}`;
  }
  const armorLocs = Object.entries(system.derived.armor ?? {}).map(([key, loc]) => ({ key, ...loc }));
  const spScale = Math.max(10, ...armorLocs.map(l => l.sp || 0));
  context.armorLocations = armorLocs.map(loc => ({
    ...loc,
    pct: Math.round(((loc.sp || 0) / spScale) * 100),
    multLabel: loc.mult === 0.5 ? "×½" : `×${loc.mult}`,
    layerNames: loc.layers.map(l => `${l.name} ${l.value}/${l.max}`).join(", "),
    resistLabels: loc.resist.map(k => CONFIG.VEDMAK.DAMAGE_TYPES[k]?.label ?? k).join(", ")
  }));
  const byKey = Object.fromEntries(context.armorLocations.map(l => [l.key, l]));
  if (["head", "torso", "rightArm", "leftArm", "rightLeg", "leftLeg"].every(k => byKey[k])) {
    const state = k => (byKey[k].sp > 0 ? "ok" : "dim");
    context.armorDoll = {
      left: [byKey.head, byKey.rightArm, byKey.rightLeg], right: [byKey.torso, byKey.leftArm, byKey.leftLeg],
      head: state("head"), torso: state("torso"), rightArm: state("rightArm"), leftArm: state("leftArm"),
      rightLeg: state("rightLeg"), leftLeg: state("leftLeg")
    };
  }
  context.armorLayers = [...new Set(armorLocs.flatMap(l => l.layers.map(x => x.name)))].join(" · ");
  context.armorResists = [...new Set(armorLocs.flatMap(l => l.resist))]
    .map(k => CONFIG.VEDMAK.DAMAGE_TYPES[k]?.label ?? k).join(", ");
  context.armorResistList = [...new Set(armorLocs.flatMap(l => l.resist))]
    .map(k => ({ label: CONFIG.VEDMAK.DAMAGE_TYPES[k]?.label ?? k, tip: ARMOR_RESIST_HINTS[k] ?? "" }));
  context.shields = (system.derived.shields ?? []).map(i => ({
    id: i.id, name: i.name, img: i.img,
    reliability: `${i.system.reliability.value}/${i.system.reliability.max}`,
    relValue: i.system.reliability.value, relMax: i.system.reliability.max
  }));
  const adren = adrenalineState(actor);
  context.adrenalineRule = adren.enabled;
  context.adrenaline = adren;
  const brawlBase = system.skills?.brawling?.base ?? 0;
  const athBase = system.skills?.athletics?.base ?? 0;
  context.isGrappled = !!(actor.statuses?.has("grappled") || actor.statuses?.has("immobilized"));
  context.escapeBase = Math.max(brawlBase, athBase);
  context.grappleManeuvers = GRAPPLE_MANEUVERS.map(m => ({
    ...m,
    base: m.key === "pin" ? Math.max(brawlBase, athBase) : brawlBase
  }));
  context.activeHexes = activeHexesOf(actor);
  prepareEffectsContext(actor, context);
  context.showSocialCombat = worldSetting("verbalDuel", true);
  // Боевые приёмы (хоумрул) — у персонажа и у НИП-гуманоида (PLAN 4.358); у чудовищ — только их атаки
  context.showCombatTechniques = ctEnabled() && (actor.type === "character" || (actor.type === "monster" && !!system.isHumanoid));
  context.ctMishapEnabled = !!ctOpt("mishapRoll");
  if (context.showSocialCombat) context.verbal = verbalContext(actor);
  if (context.showCombatTechniques) {
    const techs = (actor.itemTypes.technique ?? []).slice().sort((a, b) => compareRu(a.name, b.name));
    const learnedCount = techs.filter(t => t.system.learned !== false).length;
    const groups = ["novice", "adept", "expert"].map(tier => {
      const cfg = TECHNIQUE_TIERS[tier];
      const items = techs.filter(t => (t.system.tier || "novice") === tier).map(t => {
        const s = t.system;
        const tr = s.training ?? {};
        const needed = Math.max(1, tr.checksNeeded || cfg.checks);
        const passed = Math.max(0, Math.min(needed, tr.checksPassed || 0));
        return {
          id: t.id, name: t.name, img: t.img, tier, tierLabel: cfg.label,
          isReaction: !!s.isReaction, isMovement: !!s.isMovement, isSchool: !!s.isSchool,
          staCost: s.staCost || 0, trigger: s.trigger || "", learned: s.learned !== false,
          checksPassed: passed, checksNeeded: needed, pct: Math.round((passed / needed) * 100),
          dc: tr.dc || cfg.dc, days: tr.days || cfg.days, ip: tr.ip ?? cfg.ip,
          checksText: tr.checksText || "",
          text: plainText(s.description)
        };
      });
      return { tier, ...cfg, items };
    }).filter(g => g.items.length);
    const wSets = [...activeWitcherSets(actor)].map(k => ({ key: k, ...WITCHER_ARMOR_SETS[k] })).filter(s => s.label);
    context.ct = {
      reaction: reactionState(actor),
      witcherSets: wSets,
      mishapEnabled: !!ctOpt("mishapRoll"),
      groups,
      learnedCount,
      totalCount: techs.length
    };
  }
}
