// Расчёт урона: часть тела → урон оружия (×сильная атака, +серебро) → укрытие → ПБ → сопротивление ×½ →
// восприимчивость ×2 → множитель части тела → + урон крита мимо брони (стр. 154–162).

import {
  LOCATIONS_HUMANOID, LOCATIONS_MONSTER, CRIT_LEVELS, CRIT_WOUNDS, EFFECT_STATUS, STATUS_RESIST_KEY,
  critWoundFor, aimedCritWound, locationsForActor
} from "../../config/combat.mjs";
import { implantStatusBonus, implantBurnVulnerability } from "../../config/crafting.mjs";
import { hasGiftKey } from "../../config/tome-of-chaos-core.mjs";
import { ctOpt, NONLETHAL_CRIT_EXTRA } from "../../config/combat-techniques.mjs";
import { resolveActor } from "../../core/sockets.mjs";
import { rollFormula } from "../common.mjs";
import { isIncorporeal } from "../monster-traits.mjs";
import { prostheticFireResistReason, isFireAttack } from "../prosthetics.mjs";
import { VAMPIRE_RACE } from "../../config/lifepath-const.mjs";
import { glyphSum } from "../../crafting/glyphs.mjs";
import { weaponRunewords, actorRuneword } from "../../crafting/glyphs.mjs";
import { hasTechnique } from "../techniques/common.mjs";
import { armorForLocation, applyCover } from "./armor.mjs";
import { precisionAim } from "../tree-abilities-core.mjs";

const LEGS = ["rightLeg", "leftLeg"];

/** Какой ключ невосприимчивости/сопротивления отвечает эффекту оружия. */
const EFFECT_RESIST_KEY = { bleeding: "bleeding", poison: "poison", burning: "fire", freeze: "frost", staggering: null };

/**
 * Формула урона для окна и подписи: правка из окна атаки и разбег идут после множителя сильной атаки —
 * «двойной урон» удваивает урон оружия (стр. 153), а разбег прибавляется к урону (стр. 171).
 */
export function damageText(attack) {
  const mult = attack.damageMult ?? 1;
  let text = `${attack.damageFormula || "—"}${mult === 0.5 ? " ×½" : mult !== 1 ? ` ×${mult}` : ""}`;
  if (attack.chargeFormula) text += ` + разбег ${attack.chargeFormula}`;
  if (attack.damageMod) text += ` ${attack.damageMod > 0 ? "+" : "−"} ${Math.abs(attack.damageMod)}`;
  return text;
}

/** Бросить часть тела по таблице цели (духи без ног перебрасывают попадания в ноги; с Tails & Wings — хвост/крыло). */
async function rollLocation(target) {
  const table = locationsForActor(target);
  const noLegs = !!target.system.lacksLegs;
  for (let i = 0; i < 20; i++) {
    const roll = await new Roll("1d10").evaluate();
    let key = Object.entries(table).find(([, l]) => l.roll?.[0] > 0 && roll.total >= l.roll[0] && roll.total <= l.roll[1])?.[0];
    if (!key) continue;
    if (noLegs && LEGS.includes(key)) continue;
    if (key === "tail" && table.wing && Math.random() < 0.5) key = "wing";
    return { key, roll };
  }
  return { key: "torso", roll: null };
}

/** Где находится рана: при совпадении зоны — в поражённой части тела, иначе в случайной стороне зоны. */
function woundLocationFor(zone, hitLocation, table) {
  if (!zone) return hitLocation;
  if (table[hitLocation]?.crit === zone) return hitLocation;
  if (zone === "wing") return table.wing ? "wing" : (table.tail?.crit === "wing" ? "tail" : "wing");
  if (zone === "tail") return "tail";
  const candidates = { head: ["head"], torso: ["torso"], arm: ["rightArm", "leftArm"], leg: ["rightLeg", "leftLeg"] }[zone] ?? [hitLocation];
  const valid = candidates.filter(k => table[k]);
  const pool = valid.length ? valid : candidates;
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Посчитать урон по цели. Ничего не меняет в документах.
 * @returns {Promise<object>} данные для карточки и применения
 */
export async function computeDamage({ attack, target, critLevel = null, aimed = false, damageType, location, cover = "none", mod = 0, adrenaline, margin = 0, nonLethalCritMode = "" }) {
  adrenaline = adrenaline === undefined ? Math.max(0, Number(attack?.declaredAdrenaline ?? 0)) : Math.max(0, Number(adrenaline) || 0);
  const spell = attack.spell ?? null;
  const tsys = target.system;
  const d = tsys.derived;
  const table = locationsForActor(target);
  const baseW = attack.weapon ?? { effects: [] };
  // Сложное древковое оружие (хоумрул, стр. 9): подмена эффектов оружия в зависимости от выбранного типа урона
  let wEffects = [...(baseW.effects ?? [])];
  if (ctOpt("complexPolearms") && baseW.complexPolearm?.[damageType]) {
    const runeOnly = wEffects.filter(e => e.source);
    wEffects = [...baseW.complexPolearm[damageType].map(e => ({ ...e })), ...runeOnly];
  }
  if (attack.ctChargeImprovedAP && !wEffects.some(e => e.key === "improvedAP")) {
    wEffects.push({ key: "improvedAP", value: "" });
  }
  const isPommel = attack.attackType === "pommel" || attack.attackType === "pommelStrong";
  const isLightDamage = damageType === "light" || !!attack.ctLethalLight;
  if (isPommel && !isLightDamage) damageType = "bludgeoning";
  if (isPommel) {
    const pommelStrip = new Set(["bleeding", "poison", "armorPiercing", "improvedAP", "ablating"]);
    wEffects = wEffects.filter(e => !pommelStrip.has(e.key));
  }
  const w = { ...baseW, effects: wEffects };
  const has = key => (isLightDamage ? [] : (w.effects ?? [])).some(e => e.key === key);
  const effChance = key => {
    const srcEffs = isLightDamage ? (w.effects ?? []).filter(x => x.source) : (w.effects ?? []);
    const matches = srcEffs.filter(x => x.key === key);
    if (!matches.length) return 0;
    let total = 0;
    for (const e of matches) {
      const n = parseInt(String(e.value ?? "").replace(/[^\d]/g, ""), 10);
      total += Number.isFinite(n) ? n : 100;
    }
    return Math.min(100, total);
  };
  const rolls = [];
  let damageDiceCount = 0;
  const countDamageRoll = r => {
    if (!r) return;
    damageDiceCount += (r.dice ?? []).reduce((ds, die) => ds + (die.results?.length ?? 0), 0);
  };
  const parts = [];
  const notes = [];
  // Бонусы атакующего от алхимии: место крита (отвар катакана), шанс стихийных эффектов («Буря»)
  const attackerActor = resolveActor(attack.attacker?.tokenUuid) ?? resolveActor(attack.attacker?.actorUuid);
  const atkHasFlag = key => !!attackerActor?.effects?.some(e => e.active && e.flags?.vedmak?.[key]);
  const critLocBonus = attackerActor?.system.fx?.critLocation ?? 0;
  const elementalBonus = attackerActor?.system.fx?.statusChance ?? 0;
  const ELEMENTAL = ["burning", "frozen", "prone"];
  // Вживлённые руны «Офира и Зеррикании» (стр. 86): +5/10/15 % к шансу эффекта атак оружием, даже если у оружия его нет
  const runeBonus = !spell && attackerActor ? implantStatusBonus(attackerActor.items) : {};
  // Рунные слова оружия («Том Хаоса», стр. 112): Горение, Стригущий, Истощение, Омоложение и др.
  const runewords = !spell ? weaponRunewords(w) : [];
  const hasRw = prop => runewords.some(r => r.fx[prop]);
  const rwFire = hasRw("fireDamage");
  if (rwFire) notes.push("Рунное слово «Горение»: урон считается огненным (мимо физ. сопротивлений Р/К/Д, без поджога).");
  // Временный бафф дара «Заточка Оружия» (+25% к шансу кровотечения для режущего/колющего урона)
  const sharpenGiftEff = !spell
    ? attackerActor?.effects?.find(e => e.active && e.flags?.vedmak?.magicalGiftEffect?.key === "sharpenWeapon")
    : null;
  const sharpenBleedBonus = sharpenGiftEff && (damageType === "slashing" || damageType === "piercing")
    ? (Number(sharpenGiftEff.flags.vedmak.magicalGiftEffect.bleedingChance) || 25)
    : 0;
  // Цель с мутацией глифа Игни горит легче
  const burnVuln = implantBurnVulnerability(target);
  // «Глиф связывания» на надетой броне цели: шанс кровотечения ниже на 30 % (PLAN 4.179)
  const bleedGlyph = glyphSum(target, "bleed");

  // Часть тела (с учётом «Низких ударов ногами»: без «Техники ударов ногами» 1 переброс не-ноги по стоячей цели)
  let locRoll = null;
  if (!location || !table[location]) {
    let r = await rollLocation(target);
    location = r.key;
    locRoll = r.roll?.total ?? null;
    if (r.roll) rolls.push(r.roll);
    const isLegLike = ["rightLeg", "leftLeg", "tail"].includes(location);
    if (attack.ctKickAttack && ctOpt("lowKicks") && !isLegLike
      && !hasTechnique(attackerActor, "kickTechnique") && !target.statuses?.has("prone")) {
      r = await rollLocation(target);
      location = r.key;
      locRoll = r.roll?.total ?? null;
      if (r.roll) rolls.push(r.roll);
      notes.push("Низкий удар ногой: один переброс случайного попадания не в ноги (нет «Техники ударов ногами»).");
    }
  }
  const locCfg = table[location];

  // Урон оружия + серебро (до множителя сильной атаки / навершия, чтобы ×2 и ×½ применялись и к серебряному урону)
  const main = await rollFormula(attack.damageFormula, { margin, sta: spell?.cost ?? 0 });
  if (main.roll) { rolls.push(main.roll); countDamageRoll(main.roll); }
  let dmg = main.total;
  parts.push({ label: `Урон ${attack.damageFormula}`, value: main.total });

  // Серебро и метеоритная сталь (стр. 162, 175) + Аргентия (Расширенная алхимия); при ударе навершием серебро не работает
  // Магия — не оружие: несеребряное сопротивление чудовищ к ней не относится (стр. 162)
  const weakness = target.type === "monster" && !spell ? tsys.weakness : null;
  const oilExtra = !spell ? (attackerActor?.items?.get(w.id)?.flags?.vedmak?.oilExtra ?? w.oilExtra ?? null) : null;
  const cockatriceOil = !!(oilExtra?.doubleOil && atkHasFlag("cockatriceDoubleOil"));
  const hasArgentia = !isPommel && !!(w.oil && (w.oil.target === "argentia" || oilExtra?.grantSilver));
  const rawSilver = !isPommel && !!w.silverDamage?.trim?.();
  const hasSilverDice = rawSilver && w.silverDamage.trim() !== "0";
  const silver = rawSilver || hasArgentia;
  const meteorite = has("meteorite");
  // Медвежья форма берсерка: восприимчив к серебру (урон серебром прибавляется, как у чудовищ) и к маслу против проклятых
  const bear = target.type === "character" ? tsys.derived?.bearForm : null;
  if ((weakness === "silver" || (bear && !spell)) && silver) {
    const argBonus = cockatriceOil ? (oilExtra?.silverBonus || "2d6") : "1d6";
    const silverFormula = hasSilverDice
      ? (hasArgentia ? `${w.silverDamage} + ${argBonus}` : w.silverDamage)
      : (rawSilver && hasArgentia ? argBonus : "");
    if (silverFormula && silverFormula !== "0") {
      const s = await rollFormula(silverFormula);
      if (s.roll) { rolls.push(s.roll); countDamageRoll(s.roll); }
      dmg += s.total;
      parts.push({
        label: hasArgentia && hasSilverDice ? `Серебро + Аргентия (${silverFormula})`
          : hasArgentia ? `Аргентия (${silverFormula})` : `Серебро ${w.silverDamage}`,
        value: s.total
      });
    } else if (hasArgentia) {
      notes.push("Аргентия: оружие считается серебряным.");
    } else if (rawSilver) {
      notes.push("Серебряный сплав: оружие считается серебряным без доп. костей.");
    }
  }

  if (attack.damageMult && attack.damageMult !== 1) {
    const before = dmg;
    dmg = Math.floor(dmg * attack.damageMult);
    parts.push({ label: attack.damageMult > 1 ? `×${attack.damageMult} (${attack.typeLabel})` : `×½ (${attack.typeLabel})`, value: dmg - before });
  }
  // После множителя: разбег прибавляется к урону (стр. 171), правка из окна атаки — как написано в окне
  if (attack.chargeFormula) {
    const c = await rollFormula(attack.chargeFormula);
    if (c.roll) { rolls.push(c.roll); countDamageRoll(c.roll); }
    dmg += c.total;
    parts.push({ label: `Разбег ${attack.chargeFormula}`, value: c.total });
  }
  // Колющий разбег древкового оружия (POLEARM_OVERRIDES.piercingCharge и COMPLEX_POLEARMS.piercing charge)
  if (!spell && (attack.attackType === "charge" || (attack.chargeDice ?? 0) > 0) && damageType === "piercing" && ctOpt("polearmRebalance")) {
    const baseHadCharge = (baseW.effects ?? []).some(e => e.key === "charge");
    if (!baseHadCharge) {
      const wChargeEff = (w.effects ?? []).find(e => e.key === "charge");
      const rawCharge = wChargeEff?.value || w.piercingCharge || "";
      const m = String(rawCharge).match(/(\d+d\d+)/i);
      if (m) {
        const pc = await rollFormula(m[1]);
        if (pc.roll) { rolls.push(pc.roll); countDamageRoll(pc.roll); }
        dmg += pc.total;
        parts.push({ label: `Разбег (колющий, ${m[1]})`, value: pc.total });
        if (/улучш\.\s*пробив/i.test(rawCharge) && !w.effects.some(e => e.key === "improvedAP")) {
          w.effects.push({ key: "improvedAP", value: "" });
        }
      }
    }
  }
  if (attack.damageMod) { dmg += attack.damageMod; parts.push({ label: "Правка урона (окно атаки)", value: attack.damageMod }); }
  // Смертоносные кинжалы (+2d6 по врагу в захвате или обездвиженному) и Боевая борьба (+1d6 в захвате)
  const inGrapple = !!(target.statuses?.has("grappled") || attackerActor?.statuses?.has("grappled") || attack.attackType === "grapple");
  if (!spell && ctOpt("deadlyDaggers") && w.category === "smallBlade" && (inGrapple || target.statuses?.has("immobilized"))) {
    const dd = await rollFormula("2d6");
    if (dd.roll) { rolls.push(dd.roll); countDamageRoll(dd.roll); }
    dmg += dd.total;
    parts.push({ label: "Смертоносные кинжалы (+2d6)", value: dd.total });
  }
  if (!spell && attack.ctCombatWrestling && inGrapple) {
    const cw = await rollFormula("1d6");
    if (cw.roll) { rolls.push(cw.roll); countDamageRoll(cw.roll); }
    dmg += cw.total;
    parts.push({ label: "Боевая борьба (+1d6)", value: cw.total });
  }

  // Бонусы урона от Расширенной алхимии (Росомаха, Отвар из медведя/утковола/тролля)
  const isMeleeHit = !spell && !attack.isRanged;
  if (isMeleeHit && atkHasFlag("wolverineHalfHp") && attackerActor.system.hp.value <= attackerActor.system.hp.max / 2) {
    const wv = await rollFormula("1d6");
    if (wv.roll) { rolls.push(wv.roll); countDamageRoll(wv.roll); }
    dmg += wv.total;
    parts.push({ label: "«Росомаха» (ПЗ ≤ ½, +1d6)", value: wv.total });
  }
  if (!spell && attack.skill === "brawling" && atkHasFlag("brawlBonus")) {
    const br = await rollFormula("2d6");
    if (br.roll) { rolls.push(br.roll); countDamageRoll(br.roll); }
    dmg += br.total;
    parts.push({ label: "Отвар из медведя (Трансм., Борьба +2d6)", value: br.total });
  }
  if (!spell && (attack.attackType === "charge" || attack.chargeDice > 0) && atkHasFlag("bullvoreCharge")) {
    const bv = await rollFormula("3d6");
    if (bv.roll) { rolls.push(bv.roll); countDamageRoll(bv.roll); }
    dmg += bv.total;
    parts.push({ label: "Отвар из утковола (Разбег +3d6)", value: bv.total });
  }
  if (isMeleeHit && atkHasFlag("meleeBonus")) {
    const tr = await rollFormula("1d6");
    if (tr.roll) { rolls.push(tr.roll); countDamageRoll(tr.roll); }
    dmg += tr.total;
    parts.push({ label: "Отвар из тролля (Трансм., +1d6)", value: tr.total });
  }

  if (adrenaline) {
    const a = await rollFormula(`${adrenaline}d6`);
    if (a.roll) { rolls.push(a.roll); countDamageRoll(a.roll); }
    dmg += a.total;
    parts.push({ label: `Адреналин ${adrenaline}d6`, value: a.total });
  }
  if (mod) { dmg += mod; parts.push({ label: "Модификатор", value: mod }); }
  // Бонусы урона от рунных слов (если заданы числом или формулой в RUNEWORD_FX)
  for (const rw of runewords) {
    if (rw.fx.damage) {
      dmg += rw.fx.damage;
      parts.push({ label: rw.name, value: rw.fx.damage });
    }
    if (rw.fx.damageDice) {
      const r = await rollFormula(rw.fx.damageDice);
      if (r.roll) { rolls.push(r.roll); countDamageRoll(r.roll); }
      dmg += r.total;
      parts.push({ label: `${rw.name} (${rw.fx.damageDice})`, value: r.total });
    }
  }
  // Масло для меча: +5 урона по своему классу чудовищ (+10 под «Отваром из куролиска»); «гуманоиды» — персонажи и гуманоиды (стр. 248)
  if (w.oil && !spell && w.oil.target !== "argentia") {
    const cls = target.type === "monster" ? tsys.monsterClass : "humanoid";
    if (w.oil.target === cls || (bear && w.oil.target === "cursed")) {
      const oilVal = cockatriceOil ? 10 : 5;
      dmg += oilVal;
      parts.push({ label: cockatriceOil ? `${w.oil.name || "Масло"} (×2 Куролиск)` : (w.oil.name || "Масло"), value: oilVal });
    }
  }
  const rawDamage = dmg;

  // Укрытие
  const coverRes = applyCover(rawDamage, cover);
  dmg = coverRes.dmg;
  const coverSp = coverRes.coverSp;
  const coverBlockedAll = coverSp > 0 && coverSp >= rawDamage;
  if (coverRes.note) notes.push(coverRes.note);

  // Броня (+ Трансмутация Отвара из голема: уже имеющееся сопротивление игнорирует ПБ и снижает Улучш. ПБ до обычного)
  const tgtHasFlag = key => !!target.effects?.some(e => e.active && e.flags?.vedmak?.[key]);
  const golemResist = tgtHasFlag("golemPhysResist");
  const ignoreArmor = !!(spell?.ignoreArmor || attack.ignoreArmor);
  const armor = armorForLocation(d.armor, location);
  let sp = ignoreArmor ? 0 : armor.sp;
  const PHYS_TYPES = ["slashing", "piercing", "bludgeoning"];
  const resistMatches = list => {
    if (rwFire) return !!(list?.includes?.("fire") || list?.includes?.("elemental"));
    return isLightDamage ? PHYS_TYPES.some(t => list?.includes?.(t)) : !!list?.includes?.(damageType);
  };
  const hadBasePhysResist = !rwFire && PHYS_TYPES.includes(damageType) && (resistMatches(armor.resist) || resistMatches(tsys.resistances));
  let improvedAP = has("improvedAP") || hasRw("improvedAP");
  let ap = improvedAP || has("armorPiercing") || hasRw("armorPiercing");
  if (golemResist && hadBasePhysResist) {
    if (improvedAP) { improvedAP = false; ap = true; notes.push("Отвар из голема (Трансм.): Улучш. пробивание брони снижено до обычного."); }
    else if (ap) { ap = false; notes.push("Отвар из голема (Трансм.): сопротивление игнорирует Пробивание брони."); }
  }
  if (improvedAP && sp) sp = Math.floor(sp / 2);
  const afterArmor = Math.max(0, dmg - sp);
  if (attack.ignoreArmor && !spell) notes.push("Урон игнорирует броню.");

  // Сопротивление ×½ (не суммируется), восприимчивость ×2, невосприимчивость
  // Тип Л («Лёгкий» — смертельные безоружные удары хоумрула, стр. 1): половинится при сопротивлении Р, К или Д
  const reasons = [];
  if (!ap && !ignoreArmor && resistMatches(armor.resist)) reasons.push("броня");
  if (resistMatches(tsys.resistances)) reasons.push("сопротивление");
  if (!rwFire && golemResist && (isLightDamage || PHYS_TYPES.includes(damageType))) reasons.push("отвар из голема");
  if (tgtHasFlag("elementalResist") && (rwFire || damageType === "elemental" || (spell && spell.ignoreArmor))) reasons.push("отвар из элементаля");
  if (resistMatches(bear?.resist) || (!bear && resistMatches(tsys.derived?.hideResist))) reasons.push("медвежья шкура");
  // Высший вампир (homebrew v4): обычный огонь — горящее масло, немагические бомбы и оружие — вполсилы и не поджигает;
  // магический (заклинания, Игни) — в полную силу
  const mundaneFireVamp = !spell && target?.type === "character"
    && !!target.items?.some?.(i => i.type === "race" && i.system?.key === VAMPIRE_RACE)
    && isFireAttack(attack, rwFire ? "elemental" : damageType);
  if (mundaneFireVamp) reasons.push("сопротивление обычному огню");
  const firePros = prostheticFireResistReason(target, { attack, damageType: rwFire ? "elemental" : damageType });
  if (firePros) reasons.push(firePros);
  if (weakness && damageType !== "elemental") {
    if (weakness === "silver" && !silver) reasons.push("не серебро");
    if (weakness === "meteorite" && !meteorite) reasons.push("не метеоритная сталь");
  }
  const susceptible = rwFire
    ? !!(tsys.susceptibilities?.includes?.("fire") || tsys.susceptibilities?.includes?.("elemental"))
    : !!tsys.susceptibilities?.includes?.(damageType);
  const immune = rwFire
    ? !!(tsys.immunities?.includes?.("fire") || tsys.immunities?.includes?.("elemental"))
    : !!tsys.immunities?.includes?.(damageType);
  let typeMult = reasons.length ? 0.5 : 1;
  if (susceptible) typeMult *= 2;
  if (immune) typeMult = 0;

  // Бесплотность + Отвар из кающегося (серебро или масло против призраков бьёт полным уроном и материализует дух)
  const penitentBypass = !spell && !coverBlockedAll && atkHasFlag("penitentSilver") && (silver || w.oil?.target === "specter");
  const ghost = !spell && isIncorporeal(target) && !penitentBypass;
  const materializeGhost = !spell && isIncorporeal(target) && penitentBypass;
  const negated = ghost || immune || coverBlockedAll;
  const penetrated = !negated && afterArmor > 0 && armor.sp > 0 && !ignoreArmor;

  // Разрушающее: 1d6/2 урона ПБ; «Рунное слово: Стригущий» снимает ещё +1 ПБ при пробитии
  let ablate = 0;
  if (!negated && has("ablating")) {
    const r = await new Roll("floor(1d6/2)").evaluate();
    rolls.push(r); ablate = r.total;
  }
  // «Сокрушающая сила» чудовища (стр. 299): двойной разрушающий урон броне — удар разрушающий, износ ×2
  if (!negated && !spell && attack.crushing) {
    if (!has("ablating")) {
      const r = await new Roll("floor(1d6/2)").evaluate();
      rolls.push(r); ablate = r.total;
    }
    ablate *= 2;
    if (ablate) notes.push(`Сокрушающая сила: двойной разрушающий урон броне (−${ablate} ПБ).`);
  }
  const rwExtraWear = !spell ? runewords.reduce((n, r) => n + (r.fx.extraWear || 0), 0) : 0;
  if (penetrated && rwExtraWear > 0) {
    ablate += rwExtraWear;
    notes.push(`Рунное слово «Стригущий»: пробившая атака снимает дополнительно −${rwExtraWear} ПБ брони.`);
  }

  // «Прямо в глаз» (PLAN 4.353): 2d6 «без модификаторов» — множителя части тела нет
  const locMult = attack.tree?.plain ? 1 : location === "head" ? Math.max(locCfg.mult, d.headMult ?? 3) : locCfg.mult;
  let final = Math.floor(afterArmor * typeMult * locMult);

  // Заклинание по всему телу («Дыхание дракона», «Облако жуков»): урон по каждой части — со своей бронёй, ПБ и
  // множителем (учитывает locationsForActor, lacksLegs, ap/improvedAP/ablating); износ брони — у каждой пробитой части
  let wear;
  if (spell?.allLocations) {
    wear = [];
    const rows = [];
    final = 0;
    for (const [key, cfg] of Object.entries(table)) {
      if (tsys.lacksLegs && LEGS.includes(key)) continue;
      const a = armorForLocation(d.armor, key);
      let locSp = ignoreArmor ? 0 : a.sp;
      if (improvedAP && locSp) locSp = Math.floor(locSp / 2);
      const after = Math.max(0, dmg - locSp);
      const locArmorResist = !ap && !ignoreArmor && resistMatches(a.resist);
      const halved = reasons.some(r => r !== "броня") || locArmorResist;
      const m = immune ? 0 : (halved ? 0.5 : 1) * (susceptible ? 2 : 1);
      const lm = key === "head" ? Math.max(cfg.mult, d.headMult ?? 3) : cfg.mult;
      const value = Math.floor(after * m * lm);
      final += value;
      const isDupWing = key === "wing" && table.tail && !d.armor?.wing;
      if (!negated && !ignoreArmor && a.sp > 0 && !isDupWing) {
        const wAmt = (after > 0 ? 1 : 0) + ablate;
        if (wAmt > 0) wear.push({ location: key, amount: wAmt });
      }
      rows.push(`${cfg.label.toLowerCase()} ${value}`);
    }
    notes.push(`По всему телу: ${rows.join(", ")}.`);
  }

  if (materializeGhost) notes.push("Отвар из кающегося: бесплотная цель получает полный урон и становится материальной до начала своего хода!");
  if (ghost) {
    final = 0;
    notes.push("Бесплотен: оружие проходит насквозь — нужен круг Ирдена или облако лунной пыли.");
  }
  // Отвар из феникса: ниже порога ранения получает половину урона
  if (!negated && final > 0 && tgtHasFlag("phoenixHalfDmgWounded") && tsys.hp.value < d.woundThreshold) {
    final = Math.floor(final / 2);
    notes.push("Отвар из феникса (ниже порога ранения): урон снижен вдвое.");
  }

  // Критическое ранение (с поддержкой несмертельных критов и усложнённых критов по типу урона, стр. 1–2)
  let crit = null;
  let critLethalBonus = 0;
  let complexStaBonus = 0;
  if (critLevel && !negated) {
    const lvl = CRIT_LEVELS[critLevel];
    const resolvedNlMode = attack.nonLethal && ctOpt("nonLethalCrits")
      ? (nonLethalCritMode || "knockout") : "";
    if (resolvedNlMode === "knockout") {
      // «Вырубить» (стр. 1): без раны, несмертельный бонус = доп. урон крита + бонус врезки с. 159 (5/10/15/20)
      const bonus = lvl.bonus + (NONLETHAL_CRIT_EXTRA[critLevel] ?? 0);
      final += bonus;
      crit = {
        level: critLevel, levelLabel: lvl.label, roll: null, bonus,
        wound: null, woundLabel: "Оглушение / Вырубить (без травмы)",
        woundText: `Несмертельный крит «Вырубить»: ранение не наносится, +${bonus} несмертельного урона (крит ${lvl.bonus} + врезка ${NONLETHAL_CRIT_EXTRA[critLevel] ?? 0}).`,
        woundLocation: location, knockout: true
      };
    } else if (attack.nonLethal && !ctOpt("nonLethalCrits") && critLevel === "deadly") {
      // Без хоумрула CT несмертельный удар (кулак, навершие) не убивает и не отрубает конечности — нокаут/оглушение
      let bonus = lvl.bonus;
      if (isMeleeHit && atkHasFlag("doubleCritBonus")) {
        bonus *= 2;
        notes.push(`«Волк»: дополнительный критический урон удвоен (+${bonus}).`);
      }
      final += bonus;
      crit = {
        level: critLevel, levelLabel: lvl.label, roll: null, bonus,
        wound: null, woundLabel: "Нокаут / Оглушение (несмертельный крит)",
        woundText: "Несмертельная атака не убивает и не наносит смертельных увечий: цель отправлена в нокаут (без сознания и дезориентирована).",
        woundLocation: location, knockout: true, nonLethalKnockout: true
      };
    } else {
      const balanced = has("balanced");
      const targetResisted = reasons.length > 0 && !ap;
      const useComplex = !!ctOpt("complexCrits") && !targetResisted && ["slashing", "piercing", "bludgeoning", "elemental"].includes(damageType);
      let effCritLevel = critLevel;
      // Колющие криты конечностей (стр. 2): уровень ранения снижается на 1 ступень, но бонусный урон не меняется
      const isLimbLoc = ["arm", "leg", "wing", "tail"].includes(locCfg.crit);
      let piercingDowngraded = false;
      if (useComplex && damageType === "piercing" && isLimbLoc) {
        const tiers = ["simple", "complex", "difficult", "deadly"];
        const idx = tiers.indexOf(effCritLevel);
        if (idx > 0) { effCritLevel = tiers[idx - 1]; piercingDowngraded = true; }
      }
      let wound, critRoll;
      if (aimed) {
        const r = await new Roll(balanced ? "1d6+1" : "1d6").evaluate();
        rolls.push(r); critRoll = r.total;
        wound = aimedCritWound(effCritLevel, locCfg.crit, r.total);
      } else {
        // «Сбалансированное (+5)» у реликвий — свой бонус вместо +2
        const bonusLoc = parseInt((w.effects ?? []).find(x => x.key === "balanced")?.value, 10) || 2;
        let extra = (balanced ? bonusLoc : 0) + critLocBonus;
        // «Точный прицел» Воина при крите дистанционной атакой (PLAN 4.354)
        const pa = await precisionAim(attack, attackerActor, target);
        if (pa) { extra += pa.bonus; rolls.push(...pa.rolls); notes.push(pa.note); }
        const r = await new Roll(extra ? `2d6+${extra}` : "2d6").evaluate();
        rolls.push(r); critRoll = r.total;
        wound = critWoundFor(effCritLevel, r.total, target.system.effectiveAnatomy);
      }
      const woundCfg = CRIT_WOUNDS[wound];
      const organless = woundCfg?.organ && target.system.lacksAnatomy;
      let bonus = organless ? lvl.spiritBonus : lvl.bonus;
      // «Волк» (Расширенная алхимия): удваивает доп. критический урон мимо брони в ближнем бою
      if (isMeleeHit && atkHasFlag("doubleCritBonus")) {
        bonus *= 2;
        notes.push(`«Волк»: дополнительный критический урон удвоен (+${bonus}).`);
      }
      const deadlyNonLethal = attack.nonLethal && !ctOpt("nonLethalCrits")
        && (woundCfg?.level === "deadly" || woundCfg?.states?.fresh?.mods?.death || woundCfg?.states?.fresh?.mods?.deathSave);
      if (deadlyNonLethal) {
        final += bonus;
        crit = {
          level: effCritLevel, levelLabel: CRIT_LEVELS[effCritLevel].label, roll: critRoll, bonus,
          wound: null, woundLabel: "Нокаут / Оглушение (несмертельный крит)",
          woundText: "Несмертельная атака не убивает и не наносит смертельных увечий: цель отправлена в нокаут (без сознания и дезориентирована).",
          woundLocation: location, knockout: true, nonLethalKnockout: true
        };
      } else {
        if (resolvedNlMode === "trauma") {
          // Несмертельная атака «Травма» (стр. 1): основной урон в Вын, но доп. урон крита — СМЕРТЕЛЬНЫЙ в ПЗ!
          critLethalBonus = bonus;
          notes.push(`Несмертельный крит «Травма»: +${bonus} смертельного урона по ПЗ (мимо брони).`);
        } else {
          final += bonus;
        }
        // Усложнённые критические ранения по типу урона (стр. 2)
        let ctComplexCrit = null;
        const complexNotes = [];
        if (useComplex && !organless) {
          const baseBleed = !!woundCfg?.states?.fresh?.mods?.bleeding;
          if (damageType === "slashing") {
            ctComplexCrit = baseBleed ? { type: "slashing", bleedExtra: 2 } : { type: "slashing", bleeding: true };
            complexNotes.push(baseBleed ? "Режущий крит: кровотечение +2 урона/ход." : "Режущий крит: вызывает кровотечение.");
          } else if (damageType === "piercing") {
            ctComplexCrit = { type: "piercing", dcBonus: 2, ...(baseBleed ? { bleedExtra: 2 } : { bleeding: true }) };
            complexNotes.push(`${baseBleed ? "кровотечение +2" : "кровотечение"}, СЛ стабилизации/лечения +2${piercingDowngraded ? `, уровень раны конечности снижен до «${CRIT_LEVELS[effCritLevel].label}»` : ""}`);
          } else if (damageType === "bludgeoning") {
            ctComplexCrit = { type: "bludgeoning", stunMod: -1, staggerUntilStabilized: true };
            complexNotes.push("Дробящий крит: −1 к испытанию Уст и ошеломление до стабилизации.");
          } else if (damageType === "elemental") {
            ctComplexCrit = { type: "elemental", staggerUntilStabilized: true };
            complexStaBonus = bonus;
            complexNotes.push(`Стихийный крит: −${bonus} Вын и ошеломление до стабилизации.`);
          }
        }
        crit = {
          level: effCritLevel, levelLabel: CRIT_LEVELS[effCritLevel].label, roll: critRoll, bonus,
          wound: organless ? null : wound,
          woundLabel: woundCfg?.label ?? "",
          woundText: [
            organless ? "Нет органов — вместо ранения бонусный урон." : woundCfg?.states.fresh.text ?? "",
            ...complexNotes
          ].filter(Boolean).join(" "),
          woundLocation: woundLocationFor(woundCfg?.zone, location, table),
          ctComplexCrit,
          lethalBonus: critLethalBonus
        };
      }
    }
  } else if (critLevel && (immune || coverBlockedAll)) {
    notes.push(coverBlockedAll
      ? "Укрытие полностью поглотило урон — критическое ранение и эффекты не наложены."
      : "Невосприимчивость к типу урона — критическое ранение и эффекты не наложены.");
  }

  // Высасывание крови (homebrew v3): Укус ранил цель хотя бы на 1 ПЗ после брони — ещё 1d6 сквозь броню, вампиру
  // столько же ОК или ПЗ, но не больше, чем цель реально потеряла (предел за сцену — при начислении, true-form.mjs)
  let drain = 0;
  if (attack.drain?.ok && final > 0 && !attack.nonLethal && !negated) {
    const r = await new Roll("1d6").evaluate();
    rolls.push(r);
    drain = r.total;
    final += drain;
    notes.push(`Высасывание крови: +${drain} урона сквозь броню; вампиру — до ${drain} ${attack.drain.mode === "hp" ? "ПЗ" : "ОК"}.`);
  }

  // Эффекты оружия: шанс в % (стр. 72, 161) + рунные слова + временный бафф дара «Заточка Оружия»
  const effects = [];
  for (const [key, status] of Object.entries(EFFECT_STATUS)) {
    if ((attack.ctMordhau || isPommel) && (key === "bleeding" || key === "poison")) continue;
    const rwChance = runewords.reduce((n, r) => n + (Number(r.fx[key]) || 0), 0);
    const giftChance = key === "bleeding" ? sharpenBleedBonus : 0;
    let chance = Math.min(100, effChance(key) + (runeBonus[key] ?? 0) + rwChance + giftChance);
    if (!chance || negated) continue;
    if (giftChance) notes.push(`Дар «Заточка Оружия»: +${giftChance}% к шансу Кровотечения.`);
    if (ELEMENTAL.includes(status)) chance = Math.min(100, chance + elementalBonus);
    if (status === "burning") chance = Math.min(100, chance + burnVuln);
    if ((status === "burning" || status === "frozen") && tgtHasFlag("elementalResist")) {
      chance = Math.floor(chance / 2);
      notes.push("Отвар из элементаля (Трансм.): шанс горения/замораживания снижен на 50%.");
    }
    if (key === "bleeding" && bleedGlyph.value) {
      chance = Math.max(0, chance + bleedGlyph.value);
      notes.push(`${bleedGlyph.names.join(", ")}: шанс кровотечения ${bleedGlyph.value} %.`);
      if (!chance) continue;
    }
    // Побочные эффекты Магических даров («Том Хаоса», стр. 75): 100% шанс при любом ненулевом шансе
    if (status === "burning" && hasGiftKey(target, "pyrokinesis")) { chance = 100; notes.push("Побочный эффект «Пирокинез»: 100% шанс Горения."); }
    if (status === "frozen" && hasGiftKey(target, "cryokinesis")) { chance = 100; notes.push("Побочный эффект «Криокинез»: 100% шанс Замораживания (−6 Скор, −4 Реа)."); }
    if (status === "bleeding" && hasGiftKey(target, "sharpenWeapon")) { chance = 100; notes.push("Побочный эффект «Заточка Оружия»: 100% шанс Кровотечения."); }
    const needsWound = key === "bleeding" || key === "poison";
    const resistKey = EFFECT_RESIST_KEY[key];
    const immuneTo = (resistKey && tsys.immunities?.includes?.(resistKey)) || (status === "burning" && mundaneFireVamp);
    const r = await new Roll("1d100").evaluate();
    rolls.push(r);
    const success = !immuneTo && r.total <= chance && (!needsWound || final > 0);
    effects.push({ key, status, label: CONFIG.statusEffects[status]?.name ?? key, chance, roll: r.total, success, immune: !!immuneTo });
  }

  // Яд на клинке (чёрный, трупный, бурое/кринфридское масла, зангвебарский яд): при уроне подходящего типа (не при Мордшлаге и навершии)
  let coatSpent = false;
  const coat = !spell && !attack.ctMordhau && !isPommel && !negated && w.coat
    && (!w.coat.until || w.coat.until > (game.time.worldTime ?? 0))
    && !(typeof w.coat.roundsLeft === "number" && w.coat.roundsLeft <= 0)
    ? w.coat : null;
  const coatMeta = coat && final > 0 && (!coat.types?.length || coat.types.includes(damageType)) && (coat.poisonDc || coat.skillMod || coat.bleedVuln)
    ? { name: coat.name, dc: coat.poisonDc || 15, skillMod: coat.skillMod || 0, bleedVuln: !!coat.bleedVuln } : null;
  if (coat && final > 0 && (!coat.types?.length || coat.types.includes(damageType))) {
    for (const status of coat.statuses ?? []) {
      const resistKey = STATUS_RESIST_KEY[status];
      const immuneTo = resistKey && tsys.immunities?.includes?.(resistKey);
      effects.push({ key: "coat", status, label: `${CONFIG.statusEffects[status]?.name ?? status} (${coat.name})`,
        chance: 100, roll: "яд", success: !immuneTo, immune: !!immuneTo });
    }
    coatSpent = !!coat.once;
  }

  // Шанс дезориентировать сразу (хвост дракона, руна Триглава) — в отличие от «Дезориентирующего» без испытания
  const disorient = Math.min(100, effChance("disorient") + (runeBonus.disorient ?? 0));
  if (disorient && !negated) {
    const immuneTo = tsys.immunities?.includes?.(STATUS_RESIST_KEY.disoriented);
    const r = await new Roll("1d100").evaluate();
    rolls.push(r);
    effects.push({ key: "disorient", status: "disoriented", label: CONFIG.statusEffects.disoriented?.name ?? "Дезориентация",
      chance: disorient, roll: r.total, success: !immuneTo && r.total <= disorient, immune: !!immuneTo });
  }

  // Статусы магии: шанс уже посчитан при сотворении (с учётом вложенной Вын)
  if (!negated) {
    for (const st of spell?.statuses ?? []) {
      const resistKey = STATUS_RESIST_KEY[st.status];
      const immuneTo = resistKey && tsys.immunities?.includes?.(resistKey);
      const r = await new Roll("1d100").evaluate();
      rolls.push(r);
      let chance = Math.min(100, (ELEMENTAL.includes(st.status) ? st.chance + elementalBonus : st.chance)
        + (st.status === "burning" ? burnVuln : 0));
      if (chance > 0 && (st.status === "burning" || st.status === "frozen") && tgtHasFlag("elementalResist")) {
        chance = Math.floor(chance / 2);
        notes.push("Отвар из элементаля (Трансм.): шанс горения/замораживания снижен на 50%.");
      }
      if (chance > 0 && st.status === "burning" && hasGiftKey(target, "pyrokinesis")) {
        chance = 100; notes.push("Побочный эффект «Пирокинез»: 100% шанс Горения.");
      }
      if (chance > 0 && st.status === "frozen" && hasGiftKey(target, "cryokinesis")) {
        chance = 100; notes.push("Побочный эффект «Криокинез»: 100% шанс Замораживания (−6 Скор, −4 Реа).");
      }
      if (chance > 0 && st.status === "bleeding" && hasGiftKey(target, "sharpenWeapon")) {
        chance = 100; notes.push("Побочный эффект «Заточка Оружия»: 100% шанс Кровотечения.");
      }
      const success = !immuneTo && r.total <= chance;
      effects.push({ key: st.status, status: st.status, label: CONFIG.statusEffects[st.status]?.name ?? st.status,
        chance, roll: r.total, success, immune: !!immuneTo, rounds: spell.statusRounds });
    }
  }

  // Урон Выносливости (Аньяльх + стихийные усложнённые криты + рунное слово «Истощение» при фокусе)
  let staLoss = complexStaBonus;
  if (spell?.staDamage && !negated) {
    const r = await rollFormula(spell.staDamage);
    if (r.roll) rolls.push(r.roll);
    staLoss += r.total;
  }
  if (spell && !negated && attackerActor) {
    const rwDeplete = actorRuneword(attackerActor, "focusStaDamage");
    if (rwDeplete?.fx.focusStaDamage) {
      const r = await rollFormula(rwDeplete.fx.focusStaDamage);
      if (r.roll) rolls.push(r.roll);
      staLoss += r.total;
      notes.push(`${rwDeplete.name} (фокус): цель теряет дополнительно ${r.total} Вын (${rwDeplete.fx.focusStaDamage}).`);
    }
  }
  if (!spell && !negated && hasRw("killRecoverSta") && final > 0 && (tsys.hp?.value ?? 0) - final <= 0) {
    const rec = attackerActor?.system?.derived?.rec ?? 0;
    notes.push(`Рунное слово «Омоложение»: при убийстве цели восстанавливает атакующему Вын в размере Восстановления${rec ? ` (+${rec} Вын)` : ""}.`);
  }

  // Испытание Уст: крит, «Дезориентирующее» по голове/туловищу, бросок (+ штраф −1 дробящего крита)
  let stunSave = null;
  if (!negated) {
    const stunWeapon = (w.effects ?? []).find(e => e.key === "stun");
    if (stunWeapon && ["head", "torso"].includes(location)) {
      const n = parseInt(String(stunWeapon.value).replace(/[−–]/g, "-").replace(/[^\d-]/g, ""), 10);
      stunSave = { mod: Number.isFinite(n) ? -Math.abs(n) : 0, reason: "Дезориентирующее оружие" };
    }
    if (attack.stunSaveMod !== null && attack.stunSaveMod !== undefined) stunSave = { mod: attack.stunSaveMod, reason: attack.typeLabel };
    if (crit && !stunSave) stunSave = { mod: crit.ctComplexCrit?.stunMod ?? 0, reason: "Критическое ранение" };
    else if (crit?.ctComplexCrit?.stunMod && stunSave) stunSave = { ...stunSave, mod: (stunSave.mod ?? 0) + crit.ctComplexCrit.stunMod };
  }

  return {
    location, locationLabel: spell?.allLocations ? "всё тело" : locCfg.label, locRoll, locMult, wear,
    rejuvenate: !spell && !negated && hasRw("killRecoverSta"),
    damageType, damageTypeLabel: CONFIG.VEDMAK.DAMAGE_TYPES[damageType]?.label ?? damageType,
    parts, rawDamage, coverSp,
    sp: armor.sp, effectiveSp: sp, ap, improvedAP, afterArmor, penetrated,
    resistReasons: reasons, susceptible, immune, typeMult,
    final, nonLethal: !!attack.nonLethal, crit, effects, stunSave, ablate, notes, staLoss, spell: !!spell,
    drain, drainMode: attack.drain?.mode ?? "",
    blockable: spell ? spell.defense === "dodgeBlock" : true,
    coatSpent, coatMeta, materializeGhost, isRanged: !!attack.isRanged,
    diceCount: damageDiceCount,
    rolls
  };
}
