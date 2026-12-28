// Лёгкое боевое ядро способностей древа профессий (PLAN 4.353):
// уровни, пассивные модификаторы атаки/защиты/урона, виды атак, кровотечение, заживление и предложения карточек.
// Диалоги, броски с карточек и сокет-обработчики остаются в ленивом tree-abilities.mjs (~145 КБ не грузятся на старте).

import { STATS } from "../config/stats.mjs";
import { performCheck } from "../dice/check.mjs";
import { statusRollMods } from "./statuses.mjs";
import { resolveActor, isReadyWeapon } from "./common.mjs";

const SYS = "vedmak";

/** Профессии по ключу и, для своих профессий без ключа, по названию. */
export const PROF_NAMES = {
  witcher: "Ведьмак", warrior: "Воин", medic: "Медик", criminal: "Преступник", swordmaster: "Мастер меча",
  barbarian: "Варвар", fistfighter: "Кулачный боец", poacher: "Браконьер", hunter: "Ловчий", hunterAlz: "Охотник",
  "mercenary-leo": "Наёмник", "secret-agent-leo": "Тайный агент"
};

/** Ключи способностей древа с интерактивными обработчиками в ленивом tree-abilities.mjs. */
export const TREE_HANDLER_KEYS = new Set([
  "witcher|Быстрый удар",
  "witcher|Вихрь",
  "warrior|Крепче стали",
  "warrior|Тактическое преимущество",
  "swordmaster|Оценка происходящего",
  "swordmaster|Калечащий удар",
  "swordmaster|Глубокий порез",
  "swordmaster|Крыло сокола",
  "swordmaster|Отскок",
  "swordmaster|Третий меч",
  "barbarian|Ярость",
  "barbarian|Верхний рубящий",
  "barbarian|Шквал",
  "barbarian|Улучшенный метаболизм",
  "barbarian|Боевой клич",
  "barbarian|Дикие инстинкты",
  "fistfighter|Готовый к погрому",
  "fistfighter|Жидкое мужество",
  "poacher|Слабое место",
  "hunterAlz|Слабое место",
  "poacher|Ловушка следопыта",
  "hunterAlz|Ловушка следопыта",
  "hunter|Снайперская позиция",
  "hunter|Мёртвый глаз",
  "mercenary-leo|Избранное оружие",
  "secret-agent-leo|Coup De Grace",
  "secret-agent-leo|En Garde",
  "bard|Уличное выступление",
  "bard|Повторное выступление",
  "bard|Подколка",
  "bard|Коварство",
  "bard|Заворожить публику",
  "bard|Сойти за своего",
  "criminal|Присмотреться",
  "merchant|Хорошие связи",
  "merchant|Трущобы",
  "merchant|Нечестная сделка",
  "medic|Палатка лекаря",
  "hunter|Хозяин дикой природы",
  "warrior|Двуручник",
  "swordmaster|Двуручник",
  "criminal|Прямо в глаз",
  "medic|Калечащая рана",
  "medic|Кровавая рана",
  "medic|Практическая резня",
  "medic|Эффективная хирургия"
]);

/** Есть ли у способности древа интерактивный обработчик броска (без загрузки tree-abilities.mjs). */
export function hasTreeAbilityHandler(actor, ab) {
  const prof = actor?.system?.profession;
  if (!prof || !ab?.name) return false;
  const key = prof.system?.key || Object.entries(PROF_NAMES).find(([, n]) => n === prof.name)?.[0] || "";
  return TREE_HANDLER_KEYS.has(`${key}|${ab.name}`);
}

export const half = v => Math.floor(v / 2);
export const today = () => new Date().toLocaleDateString("sv");

/** Уровень способности древа; 0 — нет способности или профессия другая. */
export function treeLevel(actor, name, profKeys = null) {
  if (actor?.type !== "character") return 0;
  const prof = actor.system?.profession;
  if (!prof) return 0;
  if (profKeys) {
    const key = prof.system?.key ?? "";
    const ok = profKeys.some(k => key === k || (!key && prof.name === PROF_NAMES[k]));
    if (!ok) return 0;
  }
  const ds = prof.system?.definingSkill;
  if (ds?.name === name) return Number(ds.value) || 0;
  for (const b of prof.system?.branches ?? []) {
    for (const a of b.abilities ?? []) if (a.name === name) return Number(a.value) || 0;
  }
  return 0;
}

/** Досягаемость оружия ближнего боя в метрах. */
export function reachOf(weapon) {
  const effs = (weapon?.system ?? weapon)?.effects ?? [];
  if (effs.some(e => e.key === "superLongReach")) return 4;
  if (effs.some(e => e.key === "veryLongReach")) return 3;
  if (effs.some(e => e.key === "longReach")) return 2;
  return 1;
}

export const isMelee = w => !!w && !w.isRanged && w.category !== "natural";

/** Вихрь идёт: эффект на актёре. */
export const whirlEffect = actor => actor?.effects?.find(e => e.active && e.flags?.[SYS]?.whirl) ?? null;

/** Виды атаки из способностей древа для оружия (describeSource). */
export function treeAttackTypes(actor, w) {
  if (actor?.type !== "character" || !w) return {};
  const out = {};
  const melee = isMelee(w);

  const twoHand = treeLevel(actor, "Двуручник", ["warrior"]);
  if (twoHand && melee) {
    out.treeTwoHand = {
      label: "Двуручник", mod: -3, damage: 2, staCost: 10,
      ability: { stat: "body", label: "Двуручник", value: twoHand },
      tree: { key: "twoHand", ap: true },
      hint: "Способность Воина: 10 Вын, Тел + Двуручник −3. Урон ×2, пробивает броню (пробивающее — улучшенное, улучшенное — +3d6)."
    };
  }
  const twoHandSm = treeLevel(actor, "Двуручник", ["swordmaster"]);
  if (twoHandSm && melee) {
    out.treeTwoHand = {
      label: "Двуручник (сильная)", mod: -3, damage: 3, staCost: 10,
      ability: { stat: "body", label: "Двуручник", value: twoHandSm },
      tree: { key: "twoHand", ap: true },
      hint: "Способность Мастера меча: 10 Вын, Тел + Двуручник −3. Сильная атака ×3, пробивает броню (пробивающее — улучшенное, улучшенное — +3d6)."
    };
  }
  const eye = treeLevel(actor, "Прямо в глаз", ["criminal"]);
  if (eye && melee) {
    out.treeEye = {
      label: "Прямо в глаз", mod: -3, damage: 1, formula: "2d6", fixedDamage: true,
      ability: { stat: "dex", label: "Прямо в глаз", value: eye },
      status: "blind", statusRounds: eye,
      tree: { key: "eye", plain: true },
      hint: `Способность Преступника вместо атаки: Лвк + Прямо в глаз −3. 2d6 урона без модификаторов, цель ослеплена на ${eye} р.`,
      hit: `Цель ослеплена на ${eye} р.`
    };
  }
  for (const [name, prof, aStat, who] of [["Калечащая рана", "medic", "int", "Медика"], ["Калечащий удар", "swordmaster", "body", "Мастера меча"]]) {
    const cripple = treeLevel(actor, name, [prof]);
    if (!cripple) continue;
    for (const [stat, label] of [["ref", "Реа"], ["body", "Тел"], ["spd", "Скор"]]) {
      out[`treeCripple_${stat}`] = {
        label: `${name}: ${label}`, mod: -6, damage: 1,
        ability: { stat: aStat, label: name, value: cripple },
        tree: { key: "cripple", stat },
        hint: `Способность ${who}: ${STATS[aStat].abbr} + ${name} −6. При попадании ${label} цели −1 за каждые 3 сверх броска защиты; снять — Эффективной хирургией выше результата атаки.`
      };
    }
  }
  const dbl = treeLevel(actor, "Двойной выстрел", ["warrior"]);
  const split = treeLevel(actor, "Разделяющиеся снаряды", ["poacher"]);
  if ((dbl && (w.isBow || w.isThrown)) || (split && (w.isBow || w.isCrossbow))) {
    const name = dbl && (w.isBow || w.isThrown) ? "Двойной выстрел" : "Разделяющиеся снаряды";
    out.treeDoubleShot = {
      label: name, mod: 0, damage: 1,
      ability: { stat: "dex", label: name, value: name === "Двойной выстрел" ? dbl : split },
      tree: { key: "doubleShot" },
      hint: "Способность Воина: Лвк + Двойной выстрел вместо навыка. При попадании — два снаряда: второй в случайную часть тела. Защита одна на оба; отбивание — с −6 вместо −3.",
      hit: "Два снаряда: второй — в случайную часть тела."
    };
  }
  const falcon = treeLevel(actor, "Крыло сокола", ["swordmaster"]);
  if (falcon && melee && w.skill === "swordsmanship") {
    out.treeFalcon = {
      label: "Крыло сокола", mod: 0, damage: 1, staCost: 5, location: "torso",
      ability: { stat: "body", label: "Крыло сокола", value: falcon },
      tree: { key: "falcon" },
      hint: "Способность Мастера меча: 5 Вын, размашистый удар по всем перед собой в 2 м — столько атак, сколько мечей. Всегда в туловище."
    };
  }
  const deadEye = treeLevel(actor, "Мёртвый глаз", ["hunter"]);
  if (deadEye && w.isRanged) {
    out.treeDeadEye = {
      label: "Мёртвый глаз", mod: 0, damage: 1, staCost: 5,
      ability: { stat: "dex", label: "Мёртвый глаз", value: deadEye },
      tree: { key: "deadEye", noAimPenalty: true },
      hint: "Способность Ловчего: раз за раунд в любой момент, 5 Вын. Прицельный выстрел без штрафа части тела."
    };
  }
  const coup = treeLevel(actor, "Coup De Grace", ["secret-agent-leo"]);
  if (coup && melee && (w.damageTypes ?? []).some(t => t === "piercing" || t === "slashing")) {
    out.treeCoup = {
      label: "Coup De Grace", mod: -3, damage: 3, ignoreArmor: true, status: "bleeding",
      ability: { stat: "ref", label: "Coup De Grace", value: coup },
      tree: { key: "coup" },
      hint: "Способность Тайного агента: цель дезориентирована или в засаде, действие, Реа + уровень −3 (точность оружия учитывается). Урон ×3 мимо брони, кровотечение наверняка, 2d6 раундов без голоса.",
      hit: "Горло перерезано: кровотечение; цель не может произносить звуки 2d6 раундов."
    };
  }
  const whirl = treeLevel(actor, "Вихрь", ["witcher"]);
  if (whirl && melee && whirlEffect(actor)) {
    out.treeWhirl = {
      label: "Вихрь", mod: 0, damage: 1, staCost: 5,
      ability: { stat: "ref", label: "Вихрь", value: whirl },
      tree: { key: "whirl" },
      hint: "Вихрь: 5 Вын за раунд, по одной атаке против всех в досягаемости. Пока он идёт — только уклонение и 2 м за раунд."
    };
  }
  return out;
}

/** Пробивание броней от «Двуручника». */
export function applyTreeArmorPiercing(weapon, formula) {
  const effs = weapon.effects ?? (weapon.effects = []);
  if (effs.some(e => e.key === "improvedAP")) return { formula: formula ? `${formula} + 3d6` : formula, note: "Двуручник: улучшенное пробивающее броню — +3d6 урона." };
  const ap = effs.findIndex(e => e.key === "armorPiercing");
  if (ap >= 0) { effs.splice(ap, 1, { key: "improvedAP", value: "" }); return { formula, note: "Двуручник: оружие становится улучшенным пробивающим броню." }; }
  effs.push({ key: "armorPiercing", value: "" });
  return { formula, note: "Двуручник: атака пробивает броню." };
}

function tacticalAgainst(actor, other) {
  if (!actor || !other) return "";
  const eff = actor.effects?.find(e => e.active && e.flags?.[SYS]?.tactical);
  if (!eff) return "";
  const ids = eff.flags[SYS].tactical.ids ?? [];
  return ids.includes(other.uuid) || (other.token && ids.includes(other.token.uuid)) || ids.includes(other.id) ? eff.name : "";
}

/** Слагаемые проверки способности: параметр + уровень, ранения и состояния. */
export function abilityParts(actor, stat, label, value) {
  const parts = [
    { label: STATS[stat]?.label ?? stat, value: actor.system.stats[stat]?.effective ?? 0, always: true },
    { label, value, always: true }
  ];
  if (actor.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: actor.system.derived.actionMod });
  parts.push(...statusRollMods(actor, "skill"));
  return parts;
}

/** Поправки атаки от способностей древа. */
export function treeAttackParts(actor, target, { isRanged = false, bandMod = 0, skill = "" } = {}) {
  const parts = [];
  const tac = tacticalAgainst(actor, target);
  if (tac) parts.push({ label: tac, value: 3 });
  for (const [name, prof] of [["Максимальная дистанция", "warrior"], ["Орлиный взор", "poacher"]]) {
    const lvl = isRanged && bandMod < 0 ? treeLevel(actor, name, [prof]) : 0;
    const cut = Math.min(-bandMod, Math.floor(lvl / 2));
    if (cut > 0) parts.push({ label: name, value: cut });
  }
  for (const e of actor?.effects ?? []) {
    if (!e.active) continue;
    if (isRanged && e.flags?.[SYS]?.sniperNest) parts.push({ label: "Снайперская позиция", value: e.flags[SYS].sniperNest.bonus });
    if (e.flags?.[SYS]?.enGarde?.bonus) parts.push({ label: "En Garde", value: e.flags[SYS].enGarde.bonus });
  }
  const drunk = skill === "brawling" && actor?.statuses?.has("intoxicated") ? treeLevel(actor, "Пьяный вояка", ["fistfighter"]) : 0;
  if (drunk >= 2) parts.push({ label: "Пьяный вояка", value: Math.floor(drunk / 2) });
  return parts;
}

/** Поправки защиты: «Тактическое преимущество», «Пьяный вояка». */
export function treeDefenseParts(actor, attacker, { defense = "" } = {}) {
  const parts = [];
  const tac = tacticalAgainst(actor, attacker);
  if (tac) parts.push({ label: tac, value: 3 });
  const drunk = defense === "dodge" && actor?.statuses?.has("intoxicated") ? treeLevel(actor, "Пьяный вояка", ["fistfighter"]) : 0;
  if (drunk >= 2) parts.push({ label: "Пьяный вояка", value: Math.floor(drunk / 2) });
  return parts;
}

export function favoredWeaponLimit(actor) {
  if (!treeLevel(actor, "Избранное оружие", ["mercenary-leo"])) return 0;
  const trick = treeLevel(actor, "Профессиональный трюк", ["mercenary-leo"]);
  const clarity = treeLevel(actor, "Боевая ясность", ["mercenary-leo"]);
  return 1 + (trick >= 10 ? 1 : 0) + (clarity >= 10 ? 1 : 0);
}

export function favoredWeaponIds(actor) {
  const raw = actor?.getFlag?.(SYS, "favoredWeapon");
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  return [...new Set(arr.filter(id => typeof id === "string" && id))];
}

export function isFavoredWeapon(actor, itemId) {
  return !!itemId && favoredWeaponIds(actor).includes(itemId);
}

export function treeDamageBonuses(actor, { isRanged = false, itemId = null } = {}) {
  const out = [];
  const wRage = treeLevel(actor, "Ярость", ["witcher"]);
  if (wRage && !isRanged && actor.statuses?.has("poisoned")) {
    out.push({ value: wRage, note: `Ярость (отравлен): +${wRage} к урону в ближнем бою. Цель — безопасное место или отравитель; выйти раньше — Стойкость СЛ 15.` });
  }
  if (actor?.effects?.some(e => e.active && e.flags?.[SYS]?.barbRage)) out.push({ value: 2, note: "Ярость варвара: +2 к урону." });
  const fav = treeLevel(actor, "Избранное оружие", ["mercenary-leo"]);
  if (fav >= 2 && itemId && isFavoredWeapon(actor, itemId)) {
    out.push({ value: Math.floor(fav / 2), note: `Избранное оружие: +${Math.floor(fav / 2)} к урону.` });
  }
  return out;
}

/** Начало хода: Вихрь идёт — кнопки удара и остановки. */
export function treeStartOfTurn(actor, buttons) {
  const lines = [];
  if (whirlEffect(actor)) {
    lines.push("Вихрь: 5 Вын — удар по всем в досягаемости; иначе Вихрь заканчивается. Можно только уклоняться и двигаться на 2 м.");
    buttons.push({ action: "treeWhirlStrike", label: "Удар Вихря (5 Вын)" });
    buttons.push({ action: "treeWhirlStop", label: "Остановить Вихрь" });
  }
  if (actor.system?.fx?.steelWill > 0 && actor.system.hp.value < 0) {
    lines.push("Крепче стали: сражается, как ниже порога ранения. Новый урон — новая проверка.");
  }
  return lines;
}

export async function breakWhirlOnHit(actor) {
  const eff = whirlEffect(actor);
  if (!eff) return null;
  await eff.delete();
  return "Вихрь прерван полученным ударом.";
}

export const steelLevel = actor => treeLevel(actor, "Крепче стали", ["warrior"]);

export async function steelAfterDamage(actor, hp) {
  if (!steelLevel(actor) || hp >= 0) return null;
  const old = actor.effects.filter(e => e.flags?.[SYS]?.steelWill).map(e => e.id);
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
  return { dc: -hp * 2 };
}

export function crippleOutcome(attack, hit, margin) {
  const stat = attack?.tree?.key === "cripple" ? attack.tree.stat : "";
  if (!stat || !hit) return null;
  const amount = Math.floor(Math.max(0, margin) / 3);
  return { stat, amount, label: STATS[stat]?.abbr ?? STATS[stat]?.label ?? stat, total: attack.roll?.total ?? attack.total ?? 0 };
}

export function bleedPerTurn(actor, critExtra = 0) {
  const bloody = actor.effects.filter(e => e.active && e.flags?.[SYS]?.bloodyWound);
  const plain = actor.effects.some(e => e.active && e.statuses?.has("bleeding") && !e.flags?.[SYS]?.bloodyWound);
  const rate = bloody.reduce((s, e) => s + (Number(e.flags[SYS].bloodyWound.rate) || 0), 0);
  return (plain ? 2 + critExtra : 0) + rate;
}

export function bleedStopDc(actor, dc) {
  for (const e of actor.effects) if (e.active && e.flags?.[SYS]?.bloodyWound) dc = Math.max(dc, Number(e.flags[SYS].bloodyWound.dc) || 0);
  return dc;
}

export async function clearBloodyWounds(actor) {
  const ids = actor.effects.filter(e => e.flags?.[SYS]?.bloodyWound).map(e => e.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

export async function precisionAim(attack, attacker, target) {
  const lvl = attack?.isRanged && !attack.spell ? treeLevel(attacker, "Точный прицел", ["warrior"]) : 0;
  if (!lvl || !target) return null;
  const dc = (target.system?.stats?.dex?.effective ?? 0) * 3;
  const res = await performCheck({ actor: attacker, title: "Точный прицел", parts: abilityParts(attacker, "dex", "Точный прицел", lvl), dc, toChat: false });
  return {
    bonus: res.success ? lvl : 0, rolls: res.rolls ?? [],
    note: `Точный прицел: ${res.total} против Лвк ×3 цели (${dc}) — ${res.success ? `+${lvl} к броску места крита` : "мимо"}.`
  };
}

export function ignoreBlowLeft(actor) {
  if (!treeLevel(actor, "Игнорировать удар", ["warrior"])) return 0;
  const limit = actor.system.stats?.body?.total ?? 0;
  const f = actor.getFlag?.(SYS, "ignoreBlow");
  return Math.max(0, limit - (f?.day === today() ? f.used ?? 0 : 0));
}

export function ignoreBlowOffer(defenderRef, critLevel) {
  if (!critLevel) return null;
  const actor = resolveActor(defenderRef?.tokenUuid) ?? resolveActor(defenderRef?.actorUuid);
  const left = ignoreBlowLeft(actor);
  if (!left || (actor.system.sta?.value ?? 0) < 10) return null;
  return { left };
}

export function healRate(actor) {
  const slow = actor?.effects?.some(e => e.active && e.flags?.[SYS]?.slowHealing);
  const fast = actor?.effects?.some(e => e.active && e.flags?.[SYS]?.fastHealing);
  return slow && !fast ? 0.5 : fast && !slow ? 2 : 1;
}

export const healDays = (actor, days) => {
  const r = healRate(actor);
  return r === 1 ? days : Math.max(1, Math.ceil(days / r));
};

export const rageOn = actor => !!actor?.effects?.some(e => e.active && e.flags?.[SYS]?.barbRage);

export function ragePoints(actor) {
  const lvl = treeLevel(actor, "Ярость", ["barbarian"]);
  if (!lvl) return null;
  const max = Math.floor(lvl / 2);
  const f = actor.getFlag(SYS, "rage");
  return { max, points: f?.day === today() ? f.points : max };
}

export async function rageGain(actor, why) {
  const rp = ragePoints(actor);
  if (!rp || rp.points >= rp.max) return null;
  await actor.setFlag(SYS, "rage", { day: today(), points: rp.points + 1 });
  return `${actor.name}: +1 очко ярости (${why}) — ${rp.points + 1}/${rp.max}.`;
}

export async function consumeNextAttack(actor, { isRanged = false, aimed = false } = {}) {
  const eff = actor?.effects?.find(e => e.active && e.flags?.[SYS]?.nextAttack);
  if (!eff) return null;
  const b = eff.flags[SYS].nextAttack;
  if ((b.melee && isRanged) || (b.ranged && !isRanged) || (b.aimed && !aimed)) return null;
  await eff.delete();
  return {
    parts: b.mod ? [{ label: b.label, value: b.mod }] : [],
    formula: b.formula ?? "", mult: b.mult ?? 1, status: b.status ?? "",
    note: `${b.label}: ${b.text ?? `+${b.formula} к урону`}.`
  };
}

export function treeAdjustTypes(actor, types) {
  const lvl = treeLevel(actor, "Искусство тяжёлых ударов", ["swordmaster"]);
  if (lvl >= 3 && types.strong) {
    const mod = lvl >= 10 ? 0 : lvl >= 6 ? -1 : -2;
    types.strong = { ...types.strong, mod, hint: `${types.strong.hint ?? ""} Искусство тяжёлых ударов: штраф ${mod || "снят"}.`.trim() };
  }
  return types;
}

export function treeUnarmed(actor, weapon) {
  const lvl = treeLevel(actor, "Крепче стали", ["fistfighter"]);
  if (!lvl) return weapon;
  const dice = Math.floor(lvl / 2);
  const add = f => (dice && f ? `${f} + ${dice}d6` : f);
  return { ...weapon, punch: add(weapon.punch), kick: add(weapon.kick), nonLethal: false, treeSteelFists: true };
}

export function combatClarityLeft(actor) {
  if (!treeLevel(actor, "Боевая ясность", ["mercenary-leo"])) return 0;
  const limit = Math.max(0, Number(actor.system?.stats?.will?.total) || 0);
  const f = actor.getFlag?.(SYS, "combatClarity");
  return Math.max(0, limit - (f?.day === today() ? (Number(f.used) || 0) : 0));
}

export function attackClarityOffer(actor, weaponId, roll) {
  if (!actor || !roll?.fumble || !isFavoredWeapon(actor, weaponId)) return null;
  const left = combatClarityLeft(actor);
  return left > 0 ? { left } : null;
}

export function fortitudeUses(actor) {
  const f = actor?.getFlag?.(SYS, "fortitude");
  if (!f) return 0;
  const combatId = game.combat?.started ? game.combat.id : null;
  if (combatId) return f.combatId === combatId ? (Number(f.used) || 0) : 0;
  return !f.combatId && f.day === today() ? (Number(f.used) || 0) : 0;
}

export function fortitudeOffer(target, result) {
  if (!target || !result || result.nonLethal || !(Number(result.final) > 0)) return null;
  const lvl = treeLevel(target, "Сила духа", ["barbarian"]);
  if (!lvl) return null;
  const uses = fortitudeUses(target);
  const dc = 10 + Math.floor(Number(result.final)) + 2 * uses;
  const rage = rageOn(target);
  const staFrac = rage ? 0.25 : 0.5;
  const staCost = Math.floor((Number(target.system?.sta?.value) || 0) * staFrac);
  return { dc, uses, staFrac, staCost, rage };
}

function defendedWithFavoredWeapon(defender, r) {
  if (!defender) return false;
  if (r.defenseItemId) return isFavoredWeapon(defender, r.defenseItemId);
  if (r.defense === "dodge" || r.defense === "reposition") {
    return (defender.itemTypes?.weapon ?? []).some(w => isFavoredWeapon(defender, w.id) && isReadyWeapon(defender, w));
  }
  return false;
}

export function defenseTreeOffers(attack, defenderRef, r) {
  const out = {};
  const defender = resolveActor(defenderRef?.tokenUuid) ?? resolveActor(defenderRef?.actorUuid);
  const attacker = resolveActor(attack?.attacker?.tokenUuid) ?? resolveActor(attack?.attacker?.actorUuid);
  if (!r.hit && r.defense === "parry" && treeLevel(defender, "Воспользоваться моментом", ["fistfighter"])) {
    out.treeMoment = { dc: (attacker?.system?.stats?.ref?.effective ?? 0) * 3 };
  }
  if (!r.hit && attack?.isRanged && !attack.spell && treeLevel(attacker, "Расчётный выстрел", ["hunter"])) {
    const stat = r.defense === "dodge" ? "ref" : "dex";
    out.treeCalc = { dc: (defender?.system?.stats?.[stat]?.effective ?? 0) * 3, stat };
  }
  const isAmbush = Boolean(attack?.config?.situations?.includes?.("ambush"));
  if (r.hit && !attack?.spell && !r.auto && r.defense !== "none" && !isAmbush && !defender?.statuses?.has("unconscious")
    && !r.treeOcelotRebound && treeLevel(defender, "Реакция оцелота", ["swordmaster"])) {
    out.treeOcelot = { dc: (attacker?.system?.stats?.ref?.effective ?? 0) * 3 };
  }
  if (r.hit && !r.auto && !r.reverted && defendedWithFavoredWeapon(defender, r)) {
    const left = combatClarityLeft(defender);
    if (left > 0) out.treeClarity = { left };
  }
  return out;
}

export function arousal(actor) {
  const lvl = treeLevel(actor, "Возбуждение", ["courtesan"]);
  if (!lvl) return null;
  const f = actor.getFlag(SYS, "arousal");
  return { max: half(lvl), points: f?.day === today() ? f.points : half(lvl) };
}

export async function breakMesmerizeOnHit(actor) {
  const ids = actor.effects.filter(e => e.flags?.[SYS]?.mesmerized).map(e => e.id);
  if (!ids.length) return null;
  await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  return "Атакован — больше не заворожён.";
}
