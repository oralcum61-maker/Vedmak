// Состояние, геометрия медальона, эффекты и боевые индикаторы худа «Медальон на цепи».
// Листовой модуль подсистемы apps/hud/: не импортирует другие файлы из apps/hud/ и combat-hud.mjs.

import { SYSTEM_ID, setting, esc, plural } from "../../util.mjs";
import { isAway } from "../../config/containers.mjs";
import { SKILLS } from "../../config/skills.mjs";
import { witcherSchools } from "../../config/character.mjs";
import { ctEnabled, ctOpt } from "../../config/combat-techniques.mjs";
import { STATUS_EFFECTS, statusRollMods } from "../../combat/statuses.mjs";
import { isWeaponUnloaded } from "../../combat/attack.mjs";
import { adrenalineState } from "../../combat/adrenaline-state.mjs";
import { combatantFor, isReadyWeapon, resolveActor, actorToken, doneKey, armWoundParts } from "../../combat/common.mjs";
import { aimBonus, aimMaxFor, hunterAimInfo } from "../../combat/aim.mjs";
import { reactionState, hasTechnique, catSetActive, wolfSetActive, hasWeaponAndShield } from "../../combat/combat-techniques.mjs";
import { equippedProstheses, prostheticStrike, weaponMount, fireProstheses, isFireAttack } from "../../combat/prosthetics.mjs";
import { treeLevel, treeDefenseParts, rageOn } from "../../combat/tree-abilities-core.mjs";
import { underwaterBonuses, hasFreeRun, nearestBerserkTarget } from "../../crafting/alchemy-triggers.mjs";
import { actorRuneword } from "../../crafting/glyphs.mjs";
import { trueFormState, bearFormState, MARDREM } from "../../character/forms-state.mjs";
import { isSnail, igniSlime } from "../../character/snail-school.mjs";
import { hudMotion } from "../../fx/hud-motion.mjs";

/* ------------------------------ Константы ------------------------------ */

/** Словесные действия на худе — самые ходовые; остальные — на вкладке «Социальный бой» листа. */
export const VERBAL_QUICK = ["persuade", "seduce", "deceive", "intimidate", "ignore", "changeSubject"];

/** Защиты (стр. 151–153): что делает и каким навыком — так же, как в окне защиты (DEFENSE_TYPES). */
export const HUD_DEFENSES = [
  { key: "dodge", skill: "dodge", label: "Уклонение", sub: "от удара и выстрела", hint: "Уклонение/Изворотливость: уйти от удара или выстрела" },
  { key: "reposition", skill: "athletics", label: "Смена позиции", sub: "Атлетика · ½ Скор", hint: "При успехе можно сместиться на ½ Скор" },
  { key: "block", skill: "melee", label: "Блок оружием", sub: "Ближний бой · парир. −3", hint: "Блок оружием тратит 1 надёжности; парирование −3, атакующий ошеломлён" },
  { key: "brawlBlock", skill: "brawling", label: "Блок рукой", sub: "Борьба · урон в руку", hint: "Удар приходится в подставленную руку, броня работает" }
];

const isBrokenDefenseItem = i => { const r = i.system.reliability; return r?.max > 0 && r.value <= 0; };

/** Знает ли защищающийся заклинание «Рассеивание» (как в defense.mjs). */
export const knowsDispel = actor => !!actor?.items?.some(i => i.type === "spell" && i.name === "Рассеивание");

/** Уровень способности «Гелиотроп» ведьмака (0 — нет). */
export const heliotropeLevel = actor => treeLevel(actor, "Гелиотроп", ["witcher"]);

/** Уровень способности «Дикие инстинкты» варвара (0 — нет). */
export const wildInstinctsLevel = actor => treeLevel(actor, "Дикие инстинкты", ["barbarian"]);

/** Уровень навыка профессии «Отбивание стрел» (ведьмак, ветвь «Убийца»). */
export function deflectLevel(actor) {
  const prof = actor?.itemTypes?.profession?.[0];
  for (const b of prof?.system?.branches ?? []) {
    for (const a of b.abilities ?? []) if (a.name === "Отбивание стрел") return Number(a.value) || 0;
  }
  return 0;
}

/** Готовое несломанное ближнее оружие с рунным словом «Отражение» (как в defense.mjs). */
export function deflectRuneword(actor) {
  const hit = actorRuneword(actor, "deflect");
  if (!hit?.weapon || hit.weapon.system?.isRanged || !isReadyWeapon(actor, hit.weapon) || isBrokenDefenseItem(hit.weapon)) return null;
  return hit;
}

/** Есть ли в руках готовое несломанное оружие ближнего боя. */
export const hasMeleeInHand = actor => !!(actor?.itemTypes?.weapon ?? [])
  .some(w => !w.system.isRanged && isReadyWeapon(actor, w) && !isBrokenDefenseItem(w));

/** Может ли актор отбивать снаряды («Отбивание стрел» или «Отражение» + ближнее оружие в руке). */
export const canDeflectArrows = actor => (deflectLevel(actor) > 0 || !!deflectRuneword(actor)) && hasMeleeInHand(actor);

/** Снимает ли школа ведьмака штраф парирования щитом («Мастер щита» Мантикоры и свои школы). */
export const shieldParryWaived = actor => actor?.type === "character"
  && !!witcherSchools()[actor.system?.details?.school]?.waive?.includes("shieldParry");

/** Бонус к парированию от свойства оружия «Парирующее» (как в defense.mjs). */
export function parryingBonus(entry) {
  const wep = entry?.item;
  if (!wep || entry.shield || entry.prosthetic) return 0;
  const eff = wep.system?.effect?.("parrying") ?? (wep.system?.effects ?? []).find(e => e.key === "parrying");
  if (!eff) return 0;
  const n = Number(eff.value);
  if (Number.isFinite(n) && n !== 0) return Math.abs(n);
  const parsed = parseInt(String(eff.value ?? "").replace(/[−–]/g, "-").replace(/[^\d-]/g, ""), 10);
  return Number.isFinite(parsed) && parsed !== 0 ? Math.abs(parsed) : 1;
}

/** Счётчик защит в текущем раунде и цена доп. защиты в Выносливости (как defenseCostInfo в defense.mjs). */
export function defensesThisRoundInfo(actor) {
  const combatant = combatantFor(actor);
  if (!combatant || !game.combat?.started) return { combatant: null, count: 0, cost: 0 };
  const flag = combatant.getFlag(SYSTEM_ID, "defenses") ?? {};
  const count = flag.round === game.combat.round ? (Number(flag.count) || 0) : 0;
  const cost = count >= 1 && !actor?.statuses?.has("activeDodge") ? 1 : 0;
  return { combatant, count, cost };
}

/** Лучший предмет для блока дистанционной атаки: экипированный несломанный щит или огнестойкий протез против огня. */
export function bestHudRangedBlockItem(actor, attack = null) {
  if (!actor) return null;
  const candidates = [];
  for (const s of actor.itemTypes?.armor ?? []) {
    if (!s.system.isShield || !s.system.equipped || isBrokenDefenseItem(s)) continue;
    const useSword = s.system.weightClass === "light" && hasTechnique(actor, "swordAndBuckler")
      && (actor.system.skills?.swordsmanship?.base ?? 0) >= (actor.system.skills?.melee?.base ?? 0);
    const skill = useSword ? "swordsmanship" : "melee";
    candidates.push({ item: s, skill, shield: true, base: actor.system.skills?.[skill]?.base ?? 0 });
  }
  if (attack && isFireAttack(attack)) {
    for (const p of fireProstheses(actor)) {
      candidates.push({ item: p, skill: "brawling", shield: false, prosthetic: true, base: actor.system.skills?.brawling?.base ?? 0 });
    }
  }
  candidates.sort((a, b) => b.base - a.base);
  return candidates[0] ?? null;
}

/** Лучший предмет в руках для блока/парирования (щит, оружие ближнего боя или протез) и его навык. */
export function bestHudBlockItem(actor) {
  if (!actor) return null;
  const candidates = [];
  for (const s of actor.itemTypes?.armor ?? []) {
    if (!s.system.isShield || !s.system.equipped || isBrokenDefenseItem(s)) continue;
    const useSword = s.system.weightClass === "light" && hasTechnique(actor, "swordAndBuckler")
      && (actor.system.skills?.swordsmanship?.base ?? 0) >= (actor.system.skills?.melee?.base ?? 0);
    const skill = useSword ? "swordsmanship" : "melee";
    candidates.push({ item: s, skill, shield: true, base: actor.system.skills?.[skill]?.base ?? 0 });
  }
  for (const w of actor.itemTypes?.weapon ?? []) {
    if (w.system.isRanged || !isReadyWeapon(actor, w) || isBrokenDefenseItem(w)) continue;
    const skill = w.system.skill || "melee";
    candidates.push({ item: w, skill, shield: false, base: actor.system.skills?.[skill]?.base ?? 0 });
  }
  for (const p of equippedProstheses(actor)) {
    const rel = prostheticStrike(actor, p.id)?.reliability;
    if (rel?.value > 0) {
      candidates.push({ item: p, skill: "brawling", shield: false, prosthetic: true, base: actor.system.skills?.brawling?.base ?? 0 });
    }
  }
  candidates.sort((a, b) => b.base - a.base);
  return candidates[0] ?? null;
}

function rawSkillBase(actor, skillKey) {
  const skill = actor?.system?.skills?.[skillKey];
  const stat = actor?.system?.stats?.[SKILLS[skillKey]?.stat];
  const sum = (stat?.effective ?? 0) + (skill?.total ?? 0) + (skill?.penalty ?? 0);
  let base = sum;
  if (skill && skill.base !== Math.max(0, sum)) base += skill.base - sum;
  return base;
}

/**
 * Точная эффективная база защиты (с учётом встроенных штрафов парирования/отбивания и бонусов) —
 * единая формула для попапа «Защита» и контекстного тоста входящей атаки (совпадает с defense.mjs).
 */
export function computeHudDefenseBase(actor, defKey, { item = null, attack = null } = {}) {
  if (!actor) return 0;
  if (defKey === "willx3") return (actor.system.stats?.will?.effective ?? 0) * 3;
  if (defKey === "heliotrope") {
    let base = (actor.system.stats?.will?.effective ?? 0) + heliotropeLevel(actor) + (actor.system.derived?.actionMod ?? 0);
    for (const m of statusRollMods(actor, "defense")) base += Number(m.value) || 0;
    return base;
  }
  if (defKey === "wildInstincts") {
    let base = (actor.system.stats?.will?.effective ?? 0) + wildInstinctsLevel(actor) + (actor.system.derived?.actionMod ?? 0);
    for (const m of statusRollMods(actor, "defense")) base += Number(m.value) || 0;
    if (attack?.leyDefenseMod) base += Number(attack.leyDefenseMod) || 0;
    return base;
  }
  const atkActor = attack ? (resolveActor(attack.attacker?.tokenUuid) ?? resolveActor(attack.attacker?.actorUuid)) : null;
  if (defKey === "deflect") {
    const lvl = deflectLevel(actor);
    const rw = deflectRuneword(actor);
    let base;
    let mod = -3;
    if (lvl > 0) {
      base = (actor.system.stats?.dex?.effective ?? 0) + lvl + (actor.system.derived?.actionMod ?? 0);
      if (rw) base += rw.fx.deflectBonus ?? 2;
    } else if (rw) {
      base = rawSkillBase(actor, rw.weapon.system.skill || "swordsmanship");
      mod = rw.fx.deflectPenalty ?? -6;
    } else {
      base = (actor.system.stats?.dex?.effective ?? 0) + (actor.system.derived?.actionMod ?? 0);
    }
    for (const m of statusRollMods(actor, "defense")) base += Number(m.value) || 0;
    for (const m of treeDefenseParts(actor, atkActor, { defense: "deflect" })) base += m.value;
    for (const m of armWoundParts(actor)) base += m.value;
    if (attack?.leyDefenseMod) base += Number(attack.leyDefenseMod) || 0;
    if (actor.statuses?.has("flying") && actor.system.derived?.crit?.flight) base += actor.system.derived.crit.flight;
    if (ctEnabled() && atkActor?.type === "monster" && wolfSetActive(actor)) base += 2;
    if (attack?.tree?.key === "doubleShot") base -= 3;
    return base + mod;
  }
  let skillKey = "dodge";
  if (defKey === "reposition") skillKey = "athletics";
  else if (defKey === "dispel") skillKey = "spellCasting";
  else if (defKey === "resistMagic") skillKey = "resistMagic";
  else if (defKey === "brawlBlock") {
    skillKey = (ctOpt("improvedGrappling") && actor.statuses?.has("grappled")
      && (actor.system.skills?.physique?.base ?? 0) > (actor.system.skills?.brawling?.base ?? 0))
      ? "physique" : "brawling";
  } else if (defKey === "block" || defKey === "parry") {
    skillKey = item?.skill ?? "melee";
  }
  let base = rawSkillBase(actor, skillKey);
  if (defKey === "parry") {
    base += parryingBonus(item) + (item?.shield && shieldParryWaived(actor) ? 0 : -3);
  }
  for (const m of statusRollMods(actor, "defense")) base += Number(m.value) || 0;
  for (const m of treeDefenseParts(actor, atkActor, { defense: defKey })) base += m.value;
  if (["block", "parry", "brawlBlock"].includes(defKey)) {
    for (const m of armWoundParts(actor)) base += m.value;
  }
  if (attack?.leyDefenseMod) base += Number(attack.leyDefenseMod) || 0;
  if ((defKey === "block" || defKey === "parry") && actor.system.fx?.blockParry) base += actor.system.fx.blockParry;
  if (actor.statuses?.has("flying") && actor.system.derived?.crit?.flight) base += actor.system.derived.crit.flight;
  if (ctEnabled()) {
    if ((defKey === "block" || defKey === "parry") && ctOpt("dualWieldOverhaul") && hasWeaponAndShield(actor)) base += 2;
    if ((defKey === "dodge" || defKey === "reposition") && catSetActive(actor)) base += 1;
    if (atkActor?.type === "monster" && wolfSetActive(actor)) base += 2;
  }
  return base;
}

/** Сформировать контекстный список кнопок быстрой защиты для входящей атаки `(actor, top)`. */
export function buildIncomingDefenseOptions(actor, top) {
  const attack = top?.attack ?? {};
  const buttons = [];
  if (top?.isSpell) {
    const sDefs = attack.spell?.defenses ?? [];
    const dispelSta = Math.max(1, Math.floor((attack.spell?.cost ?? 0) / 2));
    if (sDefs.includes("dodge")) {
      buttons.push({ key: "dodge", label: "Уклон", base: computeHudDefenseBase(actor, "dodge", { attack }), tip: "Уклонение от магии" });
    }
    if (sDefs.includes("reposition")) {
      buttons.push({ key: "reposition", label: "Позиция", base: computeHudDefenseBase(actor, "reposition", { attack }), tip: "Изменение позиции (Атлетика)" });
    }
    if (sDefs.includes("resistMagic")) {
      buttons.push({ key: "resistMagic", label: "Сопр. магии", base: computeHudDefenseBase(actor, "resistMagic", { attack }), tip: "Сопротивление магии" });
    }
    if (sDefs.includes("willx3")) {
      buttons.push({ key: "willx3", label: "Воля ×3", base: computeHudDefenseBase(actor, "willx3", { attack }), tip: "Порог сопротивления: Воля ×3" });
    }
    if (knowsDispel(actor)) {
      buttons.push({ key: "dispel", label: "Рассеивание", base: computeHudDefenseBase(actor, "dispel", { attack }), tip: `Рассеивание (${dispelSta} Вын): нужен итог строго выше броска заклинателя` });
    }
    if (heliotropeLevel(actor) > 0) {
      buttons.push({ key: "heliotrope", label: "Гелиотроп", base: computeHudDefenseBase(actor, "heliotrope", { attack }), tip: `Гелиотроп (${dispelSta} Вын): Воля + способность против магии` });
    }
    if (wildInstinctsLevel(actor) > 0) {
      buttons.push({
        key: "wildInstincts",
        label: "Инстинкты",
        base: computeHudDefenseBase(actor, "wildInstincts", { attack }),
        tip: rageOn(actor)
          ? "Дикие инстинкты (0 Вын, Ярость: 2 броска — берётся лучший итог)"
          : "Дикие инстинкты (0 Вын): Воля + способность против магии"
      });
    }
    if (!buttons.length) {
      const fb = sDefs.includes("none") ? "none" : "auto";
      buttons.push({ key: fb, label: fb === "none" ? "Без защиты" : "Принять", base: null, tip: "Разрешить эффект заклинания" });
    }
    return buttons;
  }

  if (top?.isRanged) {
    buttons.push({ key: "dodge", label: "Уклон", base: computeHudDefenseBase(actor, "dodge", { attack }), tip: "Уклонение от выстрела" });
    buttons.push({ key: "reposition", label: "Позиция", base: computeHudDefenseBase(actor, "reposition", { attack }), tip: "Изменение позиции (Атлетика)" });
    const shieldItem = !attack.crushing?.noBlock ? bestHudRangedBlockItem(actor, attack) : null;
    if (shieldItem) {
      buttons.push({ key: "block", label: "Блок", base: computeHudDefenseBase(actor, "block", { item: shieldItem, attack }), tip: `Блок: ${shieldItem.item.name}` });
    }
    if (canDeflectArrows(actor)) {
      buttons.push({ key: "deflect", label: "Отбить", base: computeHudDefenseBase(actor, "deflect", { attack }), tip: "Отбивание стрел оружием в руке" });
    }
    return buttons;
  }

  // Ближний бой
  buttons.push({ key: "dodge", label: "Уклон", base: computeHudDefenseBase(actor, "dodge", { attack }), tip: "Уклонение" });
  buttons.push({ key: "reposition", label: "Позиция", base: computeHudDefenseBase(actor, "reposition", { attack }), tip: "Изменение позиции (Атлетика)" });
  const blockItem = bestHudBlockItem(actor);
  if (blockItem && !attack.crushing?.noBlock) {
    buttons.push({ key: "block", label: "Блок", base: computeHudDefenseBase(actor, "block", { item: blockItem, attack }), tip: `Блок: ${blockItem.item.name}` });
  }
  if (blockItem && !attack.crushing?.noParry) {
    buttons.push({ key: "parry", label: "Парир.", base: computeHudDefenseBase(actor, "parry", { item: blockItem, attack }), tip: `Парирование: ${blockItem.item.name} (успех ошеломляет атакующего)` });
  }
  return buttons;
}

/** Активный яд на клинке (`flags.vedmak.coat`) с подписью остатка, либо null если истёк. */
export function activeWeaponCoat(weapon) {
  const coat = weapon?.flags?.[SYSTEM_ID]?.coat;
  if (!coat?.name) return null;
  const now = game.time?.worldTime ?? 0;
  if (coat.once) return { ...coat, badge: "1 уд.", long: "до первого урона" };
  if ((Number(coat.roundsLeft) || 0) > 0) {
    const r = Number(coat.roundsLeft);
    return { ...coat, badge: `${r} р.`, long: `${r} р.` };
  }
  if ((Number(coat.until) || 0) > 0) {
    const leftSec = Number(coat.until) - now;
    if (leftSec <= 0) return null;
    if (leftSec < 60) {
      const r = Math.max(1, Math.ceil(leftSec / (CONFIG.time?.roundTime || 3)));
      return { ...coat, badge: `${r} р.`, long: `${r} р.` };
    }
    const mins = Math.ceil(leftSec / 60);
    return { ...coat, badge: `${mins} м`, long: `${mins} мин.` };
  }
  return null;
}

/** Активное масло на оружии с форматированным остатком времени, либо null. */
export function activeWeaponOilInfo(weapon) {
  const oil = weapon?.system?.activeOil;
  if (!oil?.name) return null;
  const now = game.time?.worldTime ?? 0;
  const leftSec = Math.max(0, (Number(oil.until) || 0) - now);
  let badge = "";
  let long = "";
  if (leftSec > 0) {
    if (leftSec < 60) {
      const r = Math.max(1, Math.ceil(leftSec / (CONFIG.time?.roundTime || 3)));
      badge = `${r} р.`;
      long = `${r} р.`;
    } else {
      const mins = Math.ceil(leftSec / 60);
      badge = `${mins} м`;
      long = `${mins} мин.`;
    }
  }
  return { name: oil.name, target: oil.target, until: oil.until, badge, long };
}

/** Глагол флакона: что сделает щелчок. */
export const ALCH_VERB = {
  drink: "выпить",
  apply: "применить",
  mutagen: "принять",
  oil: "нанести",
  throw: "бросить",
  trap: "поставить"
};

/** Группы списка «Алхимия». */
export const ALCH_GROUPS = [
  { id: "drink", label: "Эликсиры и отвары", match: f => ["elixir", "decoction", "mutagen"].includes(f.kind) || ["drink", "mutagen"].includes(f.action) },
  { id: "oil", label: "Масла", match: f => f.kind === "oil" || f.action === "oil" },
  { id: "throw", label: "Бомбы, яды и прочее", match: f => !(["elixir", "decoction", "mutagen", "oil"].includes(f.kind) || ["drink", "mutagen", "oil"].includes(f.action)) }
];

/** Карта статусов по id для O(1) поиска в худе и подсказках. */
export const STATUS_BY_ID = new Map(STATUS_EFFECTS.map(s => [s.id, s]));

/** Полезные состояния — зелёная эмаль, остальные — киноварь. */
export const GOOD_STATUSES = ["activeDodge", "invisible"];

/** Порядок тонов в полосе активных эффектов: формы/щиты → магия → алхимия → позитив → негатив. */
export const TONE_ORDER = { gold: 0, arcane: 1, alch: 2, good: 3, bad: 4 };

/** Виды магии в гримуаре — порядок и подписи; уровни — порядок внутри вида. */
export const MAGIC_ORDER = ["sign", "spell", "invocation", "ritual", "hex", "gift", "vampire"];
export const MAGIC_GROUP_LABELS = {
  sign: "Знаки",
  spell: "Заклинания",
  invocation: "Инвокации",
  ritual: "Ритуалы",
  hex: "Порчи",
  gift: "Дары",
  vampire: "Вампирская"
};
export const LEVEL_ORDER = ["novice", "journeyman", "master", "archPriest"];
export const ELEMENT_ORDER = ["fire", "water", "air", "earth", "mixed"];

/** Наименьший масштаб худа на узком экране: меньше — бирки и числа уже не читаются. */
export const MIN_SCALE = 0.6;

/** Поля актора, которые худ умеет обновить на месте, без полной перерисовки. */
export const LIGHT_VITAL_FIELDS = new Set(["system.hp.value", "system.sta.value", "system.luck.value"]);

/* ------------------------------ Геометрия медальона ------------------------------ */

/* SVG 240×210, центр кольца (75, 75) в координатах рисунка = (120, 105) в пикселях */
export const CX = 120;
export const CY = 105;
export const R_GROOVE = 57;

export const polarPoint = (r, a) => [
  CX + r * Math.sin(a * Math.PI / 180),
  CY - r * Math.cos(a * Math.PI / 180)
];

const arcPath = (r, a1, a2, sweep) => {
  const [x1, y1] = polarPoint(r, a1);
  const [x2, y2] = polarPoint(r, a2);
  const large = Math.abs(a2 - a1) > 180 ? 1 : 0;
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
};

/** Пути дуг: ПЗ — слева снизу вверх, Вын — справа снизу вверх, Энергия — внутри, через верх. */
export const ARCS = {
  hp: arcPath(R_GROOVE, 205, 358, 1),
  sta: arcPath(R_GROOVE, 155, 2, 0),
  en: arcPath(49.6, 208, 512, 1)
};

/** Насечки обода: каждые 10°, у сторон света длиннее. */
export const TICKS = Array.from({ length: 36 }, (_, i) => {
  const a = i * 10;
  const long = a % 90 === 0;
  const [x1, y1] = polarPoint(long ? 63 : 67.5, a);
  const [x2, y2] = polarPoint(71, a);
  return { x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1), w: long ? 1.3 : 0.8 };
});

/** Места камешков на ободе: сначала ближе к верху, потом ниже. */
export const STONE_ANGLES = [-40, 40, -57, 57, -73, 73];

export const frac = (v, m) => (m > 0 ? Math.max(0, Math.min(1, v / m)) : 0);
export const pct = (v, m) => +(100 * frac(v, m)).toFixed(2);

/** Ключ удара для гнезда: «вид:предмет». */
export const attackKey = src => `attack:${src.kind}:${src.item?.id ?? ""}`;

/* ------------------------------ Актор, масштаб и быстрый патч ------------------------------ */

/** Актор, чьи кнопки показывать (только боевые типы: персонажи и чудовища). */
export function resolveHudActor(hud = null) {
  if (game.user.isGM && hud?.pinnedActorUuid) {
    const pinned = resolveActor(hud.pinnedActorUuid);
    if (pinned && (pinned.type === "character" || pinned.type === "monster")) return pinned;
    hud.pinnedActorUuid = null;
  }
  const first = canvas?.tokens?.controlled?.[0]?.actor ?? null;
  const controlled = (first?.type === "character" || first?.type === "monster") ? first : null;
  if (!game.combat?.started) {
    return setting("hudOutOfCombat", true) && controlled?.isOwner ? controlled : null;
  }
  const currentRaw = game.combat.combatant?.actor ?? null;
  const current = (currentRaw?.type === "character" || currentRaw?.type === "monster") ? currentRaw : null;
  if (game.user.isGM) {
    if (hud?.gmFollowTurn && current) return current;
    return controlled ?? current;
  }
  // Игроку нужен свой лист и на чужом ходу — он защищается
  if (controlled?.isOwner) return controlled;
  if (game.user.character?.isOwner) return game.user.character;
  return current?.isOwner ? current : null;
}

/**
 * Найти очередь свежих непрореагированных атак, направленных на этого актора (PLAN 4.363).
 */
export function findIncomingAttacks(actor, limit = 24, maxCount = 3) {
  if (!actor || !actor.isOwner) return [];
  const all = game.messages?.contents ?? [];
  if (!all.length) return [];
  const msgs = limit > 0 ? all.slice(-limit) : all;
  const actorTokUuid = actor.token?.uuid ?? actorToken(actor)?.document?.uuid ?? null;
  const matchesTarget = t => (actorTokUuid && t?.tokenUuid ? t.tokenUuid === actorTokUuid : t?.actorUuid === actor.uuid);
  const defendedIds = new Set();
  const seenAtk = new Set();
  const out = [];

  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    const f = m?.flags?.vedmak;
    if (!f) continue;
    if (f.defense?.kind === "defense" && !f.defense.reverted && matchesTarget(f.defense.defender) && f.defense.attackMessageId) {
      defendedIds.add(f.defense.attackMessageId);
      continue;
    }
    if (f.attack?.kind === "attack") {
      if (m.visible === false || f.attack.reverted) continue;
      const atkId = f.defensePrompt?.attackMessageId ?? m.id;
      if (defendedIds.has(atkId) || seenAtk.has(atkId)) continue;
      if (f.attack.spell && !f.attack.spell.works) continue;
      const hitTarget = (f.attack.targets ?? []).find(matchesTarget);
      if (!hitTarget) continue;
      const dk = doneKey(hitTarget.tokenUuid ?? hitTarget.actorUuid);
      if (f.defended?.[dk] && game.messages.has(f.defended[dk])) continue;
      if (atkId !== m.id) {
        const realMsg = game.messages.get(atkId);
        if (realMsg?.flags?.vedmak?.defended?.[dk] && game.messages.has(realMsg.flags.vedmak.defended[dk])) continue;
      }
      seenAtk.add(atkId);
      const attackerName = f.attack.attacker?.name || "Противник";
      const attackLabel = f.attack.label || "Атака";
      const total = f.attack.hidden ? "?" : (f.attack.roll?.total ?? "");
      const aimLabel = f.attack.aimLabel || "";
      const subParts = [attackLabel, total !== "" ? `итог ${total}` : "", aimLabel ? `в ${aimLabel}` : ""].filter(Boolean);
      out.push({
        message: m,
        messageId: m.id,
        attack: f.attack,
        target: hitTarget,
        attackerName,
        attackLabel,
        total,
        isSpell: !!f.attack.spell,
        isRanged: !!f.attack.isRanged,
        aimLabel,
        sub: subParts.join(" · "),
        tip: `Входящая атака от ${attackerName} (${subParts.join(" · ")}) — нажмите, чтобы выбрать защиту (Shift — лучшая защита сразу)`
      });
      if (out.length >= maxCount) break;
    }
  }
  return out;
}

/** Последняя свежая непрореагированная атака, направленная на актора (с числом остальных в очереди). */
export function findIncomingAttack(actor, limit = 24) {
  const q = findIncomingAttacks(actor, limit, 3);
  if (!q.length) return null;
  const top = q[0];
  if (q.length > 1) {
    top.queueCount = q.length;
    top.extraCount = q.length - 1;
    top.sub = `${top.sub} · ещё ${q.length - 1}`;
  }
  return top;
}

const dismissedToastIds = new Set();
let lastToastTopId = "";

/**
 * Всплывающее окно входящей атаки для игрока (PLAN 4.363): работает даже если Combat HUD свёрнут или закрыт!
 * Показывает кнопки быстрой защиты (Уклон / Позиция / Блок / Парир.) без поиска карточки в чате.
 */
export function syncIncomingToast() {
  if (!game?.ready || game.user?.isGM) {
    document.getElementById("vd-incoming-toast")?.remove();
    return;
  }
  const candidates = [];
  const ctrl = canvas?.tokens?.controlled?.[0]?.actor;
  if (ctrl?.isOwner) candidates.push(ctrl);
  if (game.user.character?.isOwner && !candidates.includes(game.user.character)) candidates.push(game.user.character);
  let queue = [];
  let ownerActor = null;
  for (const a of candidates) {
    const q = findIncomingAttacks(a, 24, 3).filter(x => !dismissedToastIds.has(x.messageId));
    if (q.length) { queue = q; ownerActor = a; break; }
  }
  const existing = document.getElementById("vd-incoming-toast");
  if (!queue.length || !ownerActor) {
    existing?.remove();
    lastToastTopId = "";
    return;
  }
  const top = queue[0];
  if (top.messageId !== lastToastTopId) {
    lastToastTopId = top.messageId;
    import("../../fx/sounds.mjs").then(m => m.playSound?.("ui-turn")).catch(() => {});
  }
  const el = existing ?? Object.assign(document.createElement("aside"), { id: "vd-incoming-toast", className: "vd-incoming-toast" });
  const defCost = defensesThisRoundInfo(ownerActor);
  const defButtons = buildIncomingDefenseOptions(ownerActor, top);
  const staWarnHtml = defCost.cost > 0
    ? `<span class="vd-it-warn" title="Повторная защита в этом раунде (${defCost.count + 1}-я): стоит ${defCost.cost} Выносливости">−${defCost.cost} Вын</span>`
    : "";
  const btnsHtml = defButtons.map(b =>
    `<button type="button" data-def="${esc(b.key)}" title="${esc(b.tip)}">${esc(b.label)}${b.base !== null && b.base !== undefined ? ` <b>${b.base}</b>` : ""}</button>`
  ).join("");
  el.innerHTML = `
    <div class="vd-it-head">
      <i class="fa-solid ${top.isSpell ? "fa-wand-sparkles" : top.isRanged ? "fa-bullseye" : "fa-shield-halved"}" aria-hidden="true"></i>
      <div class="vd-it-txt">
        <b>Атака на ${esc(ownerActor.name)} ${staWarnHtml}</b>
        <small>${esc(top.attackerName)}: ${esc(top.sub)}${queue.length > 1 ? ` (+${queue.length - 1} в очереди)` : ""}</small>
      </div>
      <button type="button" class="vd-it-x" data-act="dismiss" title="Скрыть уведомление"><i class="fa-solid fa-xmark"></i></button>
    </div>
    <div class="vd-it-acts">${btnsHtml}</div>`;
  el.onclick = async ev => {
    const xBtn = ev.target.closest('[data-act="dismiss"]');
    if (xBtn) {
      dismissedToastIds.add(top.messageId);
      syncIncomingToast();
      return;
    }
    const defBtn = ev.target.closest("button[data-def]");
    if (!defBtn) return;
    const msg = game.messages.get(top.messageId);
    if (!msg) return syncIncomingToast();
    const { defend } = await import("../../combat/defense.mjs");
    await defend(msg, top.target, defBtn.dataset.def, { skipDialog: ev.shiftKey });
    syncIncomingToast();
  };
  if (!existing) document.body.append(el);
}

/** Легковесная подписка на сообщения чата с атаками/защитами для мгновенного обновления баннера в HUD. */
let hudChatHooksRegistered = false;
function msgInvolvesActor(vf, actor) {
  if (!vf || !actor) return true;
  const aUuid = actor.uuid;
  const tUuid = actor.token?.uuid ?? null;
  const baseUuid = actor.isToken ? actor.actor?.uuid : aUuid;
  const matchRef = ref => {
    if (!ref) return false;
    if (ref.actorUuid && (ref.actorUuid === aUuid || ref.actorUuid === baseUuid)) return true;
    if (ref.tokenUuid && (ref.tokenUuid === tUuid || ref.tokenUuid === aUuid)) return true;
    return false;
  };
  if (vf.attack) {
    if (matchRef(vf.attack.attacker)) return true;
    if (Array.isArray(vf.attack.targets) && vf.attack.targets.some(matchRef)) return true;
  }
  if (vf.defense) {
    if (matchRef(vf.defense.defender)) return true;
    if (matchRef(vf.defense.attack?.attacker)) return true;
  }
  return Boolean(vf.defended);
}

export function registerHudChatHooks(onRelevant, getActor = null) {
  if (hudChatHooksRegistered || typeof onRelevant !== "function") return;
  hudChatHooksRegistered = true;
  const relevant = msg => {
    const vf = msg?.flags?.vedmak;
    return !!(vf && (vf.attack || vf.defense || vf.defended));
  };
  const notifyFor = msg => {
    const actor = getActor?.() ?? null;
    if (!actor || msgInvolvesActor(msg?.flags?.vedmak, actor)) onRelevant();
    syncIncomingToast();
  };
  Hooks.on("createChatMessage", msg => {
    if (relevant(msg)) notifyFor(msg);
  });
  Hooks.on("updateChatMessage", (msg, changes) => {
    const cf = changes?.flags?.vedmak;
    const vf = msg?.flags?.vedmak;
    if (cf?.defended || cf?.attack || vf?.defended || vf?.attack) notifyFor(msg);
  });
  Hooks.on("deleteChatMessage", msg => {
    if (relevant(msg)) notifyFor(msg);
  });
}

/** Быстрая проверка без сортировки: есть ли хотя бы одно убранное оружие/щит для смены в HUD. */
export function hasQuickWeaponSwap(actor) {
  if (!actor || actor.type !== "character" || actor.system.derived?.bearForm) return false;
  for (const w of actor.itemTypes?.weapon ?? []) {
    if (!w.system?.equipped && !isAway(w, actor) && w.system.category !== "natural" && !weaponMount(actor, w)) return true;
  }
  for (const a of actor.itemTypes?.armor ?? []) {
    if (!a.system?.equipped && a.system?.isShield && !isAway(a, actor)) return true;
  }
  return false;
}

/** Список носимого оружия и щитов персонажа для быстрой смены прямо из HUD. */
export function buildWeaponSwapList(actor) {
  if (!actor || actor.type !== "character" || actor.system.derived?.bearForm) {
    return { equipped: [], sheathed: [], hasWeaponSwap: false, sheathedCount: 0 };
  }
  const mapEntry = (item, isShield) => {
    const sy = item.system;
    const hands = isShield ? 1 : Math.max(0, Number(sy.hands ?? 1));
    const rel = sy.reliability;
    const broken = !!(rel?.max > 0 && rel.value <= 0);
    const unloaded = !isShield && isWeaponUnloaded(item);
    const oil = !isShield ? (sy.activeOil?.name ?? "") : "";
    const coat = !isShield ? activeWeaponCoat(item) : null;
    const handsLabel = isShield ? "Щит" : hands >= 2 ? "2Р" : hands === 1 ? "1Р" : "0Р";
    const subBits = [
      handsLabel,
      isShield ? (rel?.max ? `над. ${rel.value}/${rel.max}` : "") : sy.damage,
      oil ? `масло: ${oil}` : "",
      coat ? `яд: ${coat.name} (${coat.badge})` : "",
      unloaded ? "разряжен" : "",
      broken ? "сломано" : ""
    ].filter(Boolean);
    return {
      id: item.id,
      name: item.name,
      img: item.img,
      equipped: !!sy.equipped,
      isShield,
      hands,
      handsLabel,
      sub: subBits.join(" · "),
      unloaded,
      broken,
      tip: `${esc(item.name)} (${subBits.join(" · ")}) — ${sy.equipped ? "щелчок, чтобы убрать в ножны" : "щелчок — взять в руки · Shift — добавить без снятия"}`
    };
  };

  const weapons = (actor.itemTypes?.weapon ?? [])
    .filter(w => !isAway(w, actor) && w.system.category !== "natural" && !weaponMount(actor, w))
    .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name, "ru"))
    .map(w => mapEntry(w, false));
  const shields = (actor.itemTypes?.armor ?? [])
    .filter(a => a.system.isShield && !isAway(a, actor))
    .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name, "ru"))
    .map(s => mapEntry(s, true));

  const all = [...weapons, ...shields];
  const equipped = all.filter(x => x.equipped);
  const sheathed = all.filter(x => !x.equipped);
  return {
    equipped,
    sheathed,
    hasWeaponSwap: sheathed.length > 0,
    sheathedCount: sheathed.length
  };
}

/** Найти актора-владельца вверх по цепочке родителей (для предмета или эффекта на предмете). */
export function resolveOwnerActor(doc) {
  let actor = doc;
  while (actor && actor.documentName !== "Actor") actor = actor.parent;
  return actor ?? null;
}

/** Свёрнут ли худ до одного медальона (клиентская настройка). */
export const isHudCollapsed = () => !!setting("combatHudCollapsed", false);

/** Кэш доступной ширины для худа между панелями интерфейса (сбрасывается при resize / collapseSidebar / ResizeObserver). */
let cachedHudRoom = null;
export function invalidateHudRoom() { cachedHudRoom = null; }

function measureHudRoom() {
  if (cachedHudRoom !== null) return cachedHudRoom;
  const center = window.innerWidth / 2;
  let leftEdge = 0;
  for (const id of ["scene-controls", "players"]) {
    const r = document.getElementById(id)?.getBoundingClientRect().right ?? 0;
    if (r > leftEdge) leftEdge = r;
  }
  const sidebar = document.getElementById("sidebar")?.getBoundingClientRect();
  const rightEdge = sidebar?.width ? sidebar.left : window.innerWidth;
  cachedHudRoom = 2 * (Math.min(center - leftEdge, rightEdge - center) - 12);
  return cachedHudRoom;
}

/**
 * Уместить худ между панелями интерфейса. Он стоит по центру экрана, поэтому места хватает на два одинаковых
 * полукрыла: до правого края инструментов сцены и списка игроков слева и до левого края боковой панели справа.
 * Не хватает — весь худ уменьшается (zoom: вместе с ним сжимается и его место), но не меньше minScale.
 */
export function fitHudElement(element, minScale = MIN_SCALE) {
  const hm = element?.querySelector(".hm");
  if (!hm) return;
  const room = measureHudRoom();
  // Используем сохранённые ширины текущего элемента .hm, чтобы избежать серии принудительных перекладок
  let fullW = hm._vdFullWidth;
  if (!Number.isFinite(fullW) || fullW <= 0) {
    if (hm.style.zoom) hm.style.zoom = "";
    if (hm.classList.contains("hm-squeezed")) hm.classList.remove("hm-squeezed");
    fullW = hm.offsetWidth;
    if (fullW > 0) hm._vdFullWidth = fullW;
  }
  if (fullW <= room) {
    if (hm.classList.contains("hm-squeezed")) hm.classList.remove("hm-squeezed");
    if (hm.style.zoom) hm.style.zoom = "";
    return;
  }
  if (!hm.classList.contains("hm-squeezed")) hm.classList.add("hm-squeezed");
  let sqW = hm._vdSqueezedWidth;
  if (!Number.isFinite(sqW) || sqW <= 0) {
    if (hm.style.zoom) hm.style.zoom = "";
    sqW = hm.offsetWidth;
    if (sqW > 0) hm._vdSqueezedWidth = sqW;
  }
  const scale = sqW > 0 ? Math.max(minScale, Math.min(1, room / sqW)) : 1;
  const nextZoom = scale < 0.999 ? scale.toFixed(3) : "";
  if (hm.style.zoom !== nextZoom) hm.style.zoom = nextZoom;
}

/**
 * Числа, дуги и монеты — прямо в готовом худе (PLAN 4.163): полная перерисовка на каждый удар стоила ~80 мс
 * пересчёта стилей. Возвращает false, если изменилось что-то ещё — тогда худ перерисуется целиком.
 */
export function patchHudVitals(hud, changes) {
  const keys = Object.keys(foundry.utils.flattenObject(changes)).filter(k => !k.startsWith("_stats"));
  if (!keys.length || !keys.every(k => LIGHT_VITAL_FIELDS.has(k))) return false;
  // В открытом гримуаре и алхимии от Выносливости зависят пометки «не хватает» — там честная перерисовка
  if (hud.pop === "magic" || hud.pop === "alc") return false;
  const root = hud.element;
  const actor = hud.actor;
  const sys = actor.system;
  const medal = root?.querySelector(".hm-medal");
  if (!medal) return false;
  // Переход через порог ранения (×½) или порог смерти (< 0, ×⅓) меняет все базы оружия/защит/навыков — нужна полная перерисовка
  const prevHp = (hud._hmPrev?.id === actor.uuid && Number.isFinite(hud._hmPrev?.hp))
    ? hud._hmPrev.hp
    : Number(medal.querySelector(".hm-num.hp b")?.textContent);
  const thr = sys.derived?.woundThreshold ?? 0;
  if (Number.isFinite(prevHp)) {
    const wasDying = prevHp < 0;
    const isDying = sys.hp.value < 0;
    const canWound = !(sys.fx?.ignoreWound > 0);
    const wasWounded = !wasDying && prevHp < thr && canWound;
    const isWounded = !isDying && sys.hp.value < thr && canWound;
    if (wasWounded !== isWounded || wasDying !== isDying) return false;
    if (actor.type === "monster" && (prevHp <= 0) !== (sys.hp.value <= 0)) return false;
  }
  // Если герой с адреналином перешёл границу 0 ПЗ, нужна полная перерисовка: загорается «Второе дыхание»
  if (actor.type === "character" && (sys.adrenaline?.value ?? 0) > 0) {
    const wasBad = medal.querySelector(".hm-num.hp")?.classList.contains("bad");
    if ((sys.hp.value <= 0) !== !!wasBad) return false;
  }
  const hp = { value: sys.hp.value, pct: pct(sys.hp.value, sys.hp.max) };
  const sta = { value: sys.sta.value, pct: pct(sys.sta.value, sys.sta.max) };
  for (const path of medal.querySelectorAll(".hm-arc.hp, .hm-trail")) path.style.strokeDasharray = `${hp.pct} 100`;
  for (const path of medal.querySelectorAll(".hm-arc.sta")) path.style.strokeDasharray = `${sta.pct} 100`;
  const hpNum = medal.querySelector(".hm-num.hp");
  hpNum.querySelector("b").textContent = String(hp.value);
  hpNum.classList.toggle("hurt", hp.value < sys.hp.max);
  hpNum.classList.toggle("bad", hp.value <= 0);
  medal.querySelector(".hm-num.sta b").textContent = String(sta.value);
  const luck = sys.luck?.value ?? null;
  medal.querySelectorAll(".hm-coin").forEach((c, k, all) => {
    if (all.length > 1 || !medal.querySelector(".hm-coins em")) c.classList.toggle("spent", k >= luck);
  });
  const em = medal.querySelector(".hm-coins em");
  if (em) em.textContent = String(luck);
  const prev = hud._hmPrev;
  hudMotion(hud, root, {
    ...prev,
    hp: hp.value,
    hpPct: hp.pct,
    sta: sta.value,
    staPct: sta.pct,
    luck: medal.querySelector(".hm-coins") ? luck : null,
    popIn: null
  });
  return true;
}

/* ------------------------------ Эффекты и подсказки ------------------------------ */

/** Срок действия эффекта: короткий бейдж (3 р. / 15 м / ∞) и полная подпись для тултипа. */
export function effectTimer(effect, combat = null) {
  const f = effect.flags?.vedmak ?? {};
  const enrich = base => {
    if (f.underwater) {
      const bm = Number(f.underwater.breathMult) || 1.5;
      const noPen = !!(f.underwater.noWaterCombatPenalty || bm >= 2 || /жагниц/i.test(effect.name ?? ""));
      const uwTag = `×${bm}`;
      const uwDesc = `под водой: дыхание ×${bm}${noPen ? ", без штрафов боя" : ", ясное зрение (штраф воды ÷2)"}`;
      return {
        badge: base.badge ? `${uwTag}·${base.badge}` : uwTag,
        long: base.long ? `${base.long} · ${uwDesc}` : uwDesc
      };
    }
    if (f.freeRun) {
      const frDesc = "долгий бег без траты Вын и усталости";
      return {
        badge: base.badge ? `Бег·${base.badge}` : "Бег",
        long: base.long ? `${base.long} · ${frDesc}` : frDesc
      };
    }
    if (f.berserk) {
      const frenzied = !!f.berserk.frenzied;
      const stateStr = frenzied ? "Исступление активно!" : "Сдержано";
      const near = effect.parent?.documentName === "Actor" ? nearestBerserkTarget(effect.parent) : null;
      const nearStr = near ? ` · ближайшая цель: ${near.name} (${near.distance} м)` : "";
      const dc = f.berserk.dc ?? 16;
      return {
        badge: base.badge ? `${frenzied ? "!" : ""}${base.badge}` : (frenzied ? "Ярость!" : "Сдерж."),
        long: `${base.long ? `${base.long} · ` : ""}${stateStr} (СЛ ${dc})${nearStr}`
      };
    }
    return base;
  };
  if (f.maintain || f.spellBuff?.maintain || f.spellLink?.maintain || f.trueForm?.frenzy) {
    return enrich({ badge: "∞", long: f.trueForm?.frenzy ? "до возврата разума" : "поддерживается" });
  }
  const rounds = f.timed?.rounds > 0 ? f.timed.rounds : (f.statusRounds > 0 ? f.statusRounds : 0);
  if (rounds > 0) return enrich({ badge: `${rounds} р.`, long: `${rounds} р.` });
  // Аура зоны на цели (Ирден): срок берём у самой области сцены, если она активна
  if (f.zoneAura) {
    const z = canvas?.scene?.regions?.get(f.zoneAura)?.flags?.vedmak?.zone;
    if (z?.maintain) return enrich({ badge: "∞", long: "пока поддерживается" });
    if (z?.until && combat) {
      const left = Math.max(0, z.until - combat.round);
      if (left > 0) return enrich({ badge: `${left} р.`, long: `${left} р.` });
    }
    if (z?.expiresAt > (game.time.worldTime ?? 0)) {
      const sec = z.expiresAt - game.time.worldTime;
      if (sec < 60) {
        const r = Math.max(1, Math.ceil(sec / (CONFIG.time.roundTime || 3)));
        return enrich({ badge: `${r} р.`, long: `${r} р.` });
      }
      const mins = Math.ceil(sec / 60);
      return enrich({ badge: `${mins} м`, long: `${mins} мин.` });
    }
  }
  const raw = Number.isFinite(effect.duration?.secondsRemaining)
    ? effect.duration.secondsRemaining
    : (effect.isTemporary ? effect.updateDuration?.().remaining : null);
  if (Number.isFinite(raw) && raw > 0) {
    if (raw < 60) {
      const r = Math.max(1, Math.ceil(raw / (CONFIG.time.roundTime || 3)));
      return enrich({ badge: `${r} р.`, long: `${r} р.` });
    }
    const mins = Math.ceil(raw / 60);
    if (mins < 60) return enrich({ badge: `${mins} м`, long: `${mins} мин.` });
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return enrich({ badge: `${hrs} ч`, long: mins % 60 ? `${hrs} ч ${mins % 60} мин.` : `${hrs} ч` });
    const days = Math.ceil(hrs / 24);
    return enrich({ badge: `${days} д`, long: `${days} дн.` });
  }
  return enrich({ badge: "", long: "" });
}

/** Убрать HTML-теги из короткого описания эффекта для тултипа. */
export const plainText = html => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** Тон подсветки значка в полосе активных эффектов: gold | arcane | alch | good | bad. */
export function effectTone(effect, statusId) {
  const f = effect.flags?.vedmak ?? {};
  if (f.trueForm || f.bearForm || f.timed?.key === "shield" || f.maintain?.shield || /^Щит:/i.test(effect.name)) return "gold";
  if (f.berserk?.frenzied) return "bad";
  if (f.alchemy || f.disinfected) return "alch";
  if (f.maintain || f.zoneAura || f.spellBuff || f.spellLink || f.snailSlime || String(f.timed?.key ?? "").startsWith("regen:")) return "arcane";
  if (statusId) return GOOD_STATUSES.includes(statusId) ? "good" : "bad";
  if (f.toxicPoison || f.berserk || f.glue || (f.rollMods?.all ?? 0) < 0) return "bad";
  const changes = effect.system?.changes ?? effect.changes ?? [];
  if (changes.length && changes.every(c => Number(c.value) < 0)) return "bad";
  return "arcane";
}

/** Описание модификаторов бросков (rollMods) одной строкой. */
export function rollModsText(mods) {
  if (!mods) return "";
  if (mods.all) return `${mods.all > 0 ? `+${mods.all}` : `−${Math.abs(mods.all)}`} ко всем броскам`;
  return [["attack", "атаке"], ["defense", "защите"], ["skill", "проверкам"]]
    .filter(([k]) => mods[k])
    .map(([k, l]) => `${mods[k] > 0 ? `+${mods[k]}` : `−${Math.abs(mods[k])}`} к ${l}`)
    .join(" · ");
}

/** Иконка по умолчанию, если у эффекта пустой img. */
export function fallbackIcon(tone, statusId) {
  if (statusId) return STATUS_BY_ID.get(statusId)?.img || "systems/vedmak/assets/icons/fx-hazard.svg";
  if (tone === "gold") return "systems/vedmak/assets/icons/fx-shield.svg";
  if (tone === "alch") return "systems/vedmak/assets/icons/fx-alchemy.svg";
  if (tone === "bad") return "systems/vedmak/assets/icons/fx-hazard.svg";
  return "systems/vedmak/assets/icons/fx-aura.svg";
}

/** Собрать тултип для значка полосы активных эффектов. */
export function buildBuffTip(name, { timer = "", lines = [], hint = "" } = {}) {
  const out = [`<b>${esc(name)}</b>${timer ? ` — ${esc(timer)}` : ""}`];
  for (const l of lines) if (l) out.push(esc(l));
  if (hint) out.push(`<i>${esc(hint)}</i>`);
  return out.join("<br>");
}

/* ------------------------------ Индикаторы боя и особые формы ------------------------------ */

/** Компактные индикаторы над худом: защиты, Энергия, прицел, перезарядка, Щит, ОК/Зверь, захват, Адреналин, Реакция. */
export function buildHudMeters(actor, system, { combat, energy, used, sources, isCharacter }) {
  const combatant = combat ? combatantFor(actor) : null;
  const defFlag = combatant?.getFlag(SYSTEM_ID, "defenses") ?? {};
  const defensesUsed = combat && defFlag.round === combat.round ? (defFlag.count ?? 0) : 0;
  const defenseMeter = combat ? {
    count: defensesUsed,
    warn: defensesUsed >= 1,
    hot: defensesUsed >= 2,
    tip: defensesUsed === 0
      ? "Защиты в этом раунде: 0 — первая защита бесплатна"
      : `Защиты в этом раунде: ${defensesUsed} — следующая защита стоит 1 Вын`
  } : null;

  const vigorMeter = combat && energy ? {
    left: energy.left, max: energy.max, used,
    warn: energy.left <= 0,
    tip: `Энергия раунда: осталось ${energy.left} из ${energy.max} (влито ${used})`
  } : null;

  const aimNow = aimBonus(actor, null);
  const hunterAim = hunterAimInfo(actor);
  const aimMax = aimMaxFor(actor);
  const aimMeter = aimNow > 0 ? {
    value: aimNow,
    max: aimMax,
    hunterEye: hunterAim.standardAction,
    tip: hunterAim.standardAction
      ? `Прицеливание (Взгляд охотника): +${aimNow} из +${aimMax} к следующей атаке (обычное действие${hunterAim.staCost ? `, ${hunterAim.staCost} Вын` : ""}; сбросится после атаки)`
      : `Прицеливание: +${aimNow} из +${aimMax} к следующей атаке (сбросится после атаки)`
  } : null;

  const uw = underwaterBonuses(actor);
  const underwaterMeter = uw.active ? {
    breathMult: uw.breathMult,
    clearSight: uw.clearSight,
    noWaterCombatPenalty: uw.noWaterCombatPenalty,
    badge: `×${uw.breathMult}`,
    tip: `${uw.sources.join(", ")}: под водой задержка дыхания ×${uw.breathMult}${uw.noWaterCombatPenalty ? ", без штрафов атаки и защиты" : ", ясное зрение (штраф воды ÷2)"}`
  } : null;

  const freeRunMeter = hasFreeRun(actor) ? {
    active: true,
    badge: "Бег",
    tip: "Отвар из волколака: долгий бег не тратит Выносливость и не даёт усталости в погоне"
  } : null;

  const berserkEff = actor.effects?.find(e => e.active && e.flags?.vedmak?.berserk) ?? null;
  const berserkNear = berserkEff ? nearestBerserkTarget(actor) : null;
  const berserkMeter = berserkEff ? {
    frenzied: !!berserkEff.flags.vedmak.berserk.frenzied,
    dc: berserkEff.flags.vedmak.berserk.dc ?? 16,
    target: berserkNear ? { name: berserkNear.name, distance: berserkNear.distance, tokenUuid: berserkNear.tokenUuid } : null,
    tip: `${berserkEff.name}: ${berserkEff.flags.vedmak.berserk.frenzied ? "Исступление активно!" : "Сдержано"} (СЛ ${berserkEff.flags.vedmak.berserk.dc ?? 16})${berserkNear ? ` · ближайшая цель: ${berserkNear.name} (${berserkNear.distance} м)` : ""}`
  } : null;

  const unloadedWeapons = sources
    .filter(s => s.kind === "weapon" && isWeaponUnloaded(s.item))
    .map(s => ({
      id: s.item.id, name: s.item.name,
      short: s.item.name.length > 14 ? `${s.item.name.slice(0, 13)}…` : s.item.name
    }));

  const shieldVal = system.shield?.value ?? 0;
  const shieldMax = system.shield?.max ?? 0;
  const shieldMeter = shieldVal > 0 ? {
    value: shieldVal, max: shieldMax,
    tip: `Магический щит (Квен): ${shieldVal}${shieldMax ? ` из ${shieldMax}` : ""} ПЗ`
  } : null;

  let vampireMeter = null;
  if (isCharacter && system.blood?.enabled) {
    const bv = system.blood?.value ?? 0;
    const bm = system.blood?.max ?? 0;
    const beast = system.beast?.value ?? 0;
    const tf = !!system.derived?.trueForm;
    vampireMeter = {
      blood: bv, bloodMax: bm, beast, trueForm: tf, warn: beast >= 8, hungry: beast >= 5 && beast < 8,
      bloodTip: `Очки Крови: ${bv} из ${bm}${system.blood?.threshold ? ` (порог ${system.blood.threshold})` : ""}`,
      beastTip: `Шкала Зверя: ${beast} из 10${tf ? " · Истинная форма активна" : beast >= 8 ? " · на грани Срыва (−2 соц.)" : beast >= 5 ? " · голод (−1 Харизма/Убеждение/Соблазнение)" : ""}`
    };
  }

  const isGrappled = !!(actor.statuses?.has("grappled") || actor.statuses?.has("immobilized"));
  const grappledMeter = isGrappled ? {
    tip: "Персонаж в захвате — нажмите, чтобы вырваться (Борьба или Атлетика)"
  } : null;

  const adren = adrenalineState(actor);
  const adrenalineMeter = adren.enabled && (combat || adren.value > 0 || adren.tempHp > 0) ? {
    value: adren.value,
    max: adren.max,
    tempHp: adren.tempHp,
    hot: adren.value > 0,
    urgent: adren.canSurvive,
    canSpend: adren.canSpend,
    tip: adren.canSurvive
      ? `Адреналин: ${adren.value} из ${adren.max} — нажмите для «Второго дыхания» (+1d6 ПЗ за кость, −10 Вын; Shift — сразу 1 кость)`
      : `Адреналин: ${adren.value} из ${adren.max} кост. d6${adren.tempHp ? ` · Врем. ПЗ +${adren.tempHp}` : ""}${adren.doubled ? " · Лес Марибора ×2" : ""}${adren.canSpend ? " — нажмите, чтобы потратить (−10 Вын/кость; Shift — сразу 1 кость)" : " (копится за критические попадания)"}`
  } : null;

  const reactSt = reactionState(actor);
  const reactionMeter = reactSt.enabled && combat ? {
    ready: reactSt.freeAvailable,
    used: reactSt.used,
    canReact: reactSt.canReact,
    refSpent: reactSt.refSpent,
    tip: reactSt.freeAvailable
      ? "Реакция раунда: доступна (1/1) — нажмите, чтобы потратить или оплатить доп. реакцию"
      : `Реакция раунда потрачена (${reactSt.used})${reactSt.canReact ? " — нажмите для оплаты доп. реакции (Реа / Адреналин / Удача)" : " — нет доступных ресурсов"}`
  } : null;

  const hasMeters = !!(defenseMeter || vigorMeter || aimMeter || unloadedWeapons.length
    || shieldMeter || vampireMeter || grappledMeter || adrenalineMeter || reactionMeter
    || underwaterMeter || freeRunMeter || berserkMeter);

  return {
    defenseMeter, vigorMeter, aimMeter, unloadedWeapons, shieldMeter,
    vampireMeter, isGrappled, grappledMeter, adren, adrenalineMeter, reactionMeter,
    underwaterMeter, freeRunMeter, berserkMeter, hasMeters
  };
}

/** Состояния особых форм и умений (Высший вампир, Берсерк, Школа Улитки). */
export function buildFormStates(actor, isCharacter) {
  let trueForm = null;
  if (actor.system.race?.system.power?.("trueForm")) {
    const st = trueFormState(actor);
    if (!st.active) {
      trueForm = {
        action: "go",
        label: "Истинная форма",
        hint: st.cooldown ? `Откат: ещё ${st.cooldown}` : st.blocked
          ? "Провал — до следующей сцены" : "Превращение: Воля + Превращение + d10 против СЛ 14, 20 ОК",
        off: !!st.cooldown || st.blocked
      };
    } else if (st.frenzy) {
      trueForm = {
        action: "regain",
        label: `Вернуть разум ${st.streak}/3`,
        hint: "Сопротивление Жажде крови СЛ 14: 3 успеха, не обязательно подряд",
        bad: true
      };
    } else {
      trueForm = {
        action: "end",
        label: `Выйти из формы${st.rounds ? ` · ${st.rounds} р.` : ""}`,
        hint: st.extended ? "Форму уже продлевали" : "Shift — продлить на 1d6 раундов за 10 ОК (один раз)"
      };
    }
  }

  let bearForm = null;
  if (isCharacter) {
    const st = bearFormState(actor);
    if (st.available) {
      bearForm = st.active
        ? { action: "end", label: `Снова человек${st.hours ? ` · ${st.hours} ч` : ""}`, hint: `Самоконтроль в бою — СЛ ${st.dc}. ПЗ при возврате вдвое меньше` }
        : { action: "go", label: "Медвежья форма", hint: st.mardrem ? `Съесть ${MARDREM} (есть ${st.mardrem})` : `Нет грибов «${MARDREM}»`, off: !st.mardrem };
    }
  }

  const snailSlime = isSnail(actor) ? { on: !!igniSlime(actor) } : null;
  return { trueForm, bearForm, snailSlime };
}
