// Способности древа профессий: боевая автоматика основной книги (PLAN 4.353).
// Три вида способностей:
//  - вид атаки в окне атаки (уровень способности вместо навыка): «Двуручник», «Прямо в глаз», «Калечащая рана», «Вихрь»;
//  - проверка со следствием (бросок способности на листе → карточка с кнопкой): «Быстрый удар», «Вихрь», «Кровавая
//    рана», «Практическая резня», «Тактическое преимущество», «Крепче стали»;
//  - постоянные поправки: «Ярость» Ведьмака, «Максимальная дистанция», «Тактическое преимущество» в бою.
// Одноимённые способности разных профессий разные, поэтому уровень ищется по ключу профессии.
// Модуль не тянет атаку статически (attack/common.mjs импортирует его): атака — динамическим импортом.

import { STATS } from "../config/stats.mjs";
import { performCheck, askCheck } from "../dice/check.mjs";
import { renderTemplate, esc, inCombat, roundsAsTime } from "../util.mjs";
import { statusRollMods } from "./statuses.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { userOwnsAny, actorVisibleOnScene, findRecentMessage, verifiedCheckTotal } from "../core/sockets.mjs";
import { resolveActor, asGM, registerGMHandler, actorToken, tokenDistance, isReadyWeapon, targetInfo, doneKey } from "./common.mjs";
import { sameOrVisibleLevel, hasSurfaceBetween } from "../core/levels.mjs";
import { registerChatAction } from "./chat-actions.mjs";

const SYS = "vedmak";

function isPureD10Roll(r) {
  if (!r) return false;
  const f = String(r.formula ?? "").replace(/\s+/g, "").toLowerCase();
  if (f !== "1d10" && f !== "1d10x10") return false;
  if ((r.terms?.length ?? 1) !== 1) return false;
  const dice = r.dice ?? [];
  if (dice.length !== 1) return false;
  const die = dice[0];
  if (die.faces !== 10 || die.number !== 1) return false;
  const active = (die.results ?? []).filter(x => x.active !== false);
  if (!active.length || active.some(x => !Number.isInteger(x.result) || x.result < 1 || x.result > 10)) return false;
  return active.reduce((s, x) => s + x.result, 0) === Number(r.total);
}

function verifyTreeCheckRoll(msg, check = msg?.flags?.[SYS]?.check) {
  const rolls = msg?.rolls ?? [];
  if (!isPureD10Roll(rolls[0])) return null;
  const natural = Number(rolls[0]?.dice?.[0]?.results?.[0]?.result);
  if (natural === 1 && !isPureD10Roll(rolls[1])) return null;
  if (natural !== 1 && rolls.length !== 1) return null;
  return verifiedCheckTotal(msg, check);
}

function treeAbilityLevelForKey(actor, key) {
  if (key === "bloody") return Math.max(treeLevel(actor, "Кровавая рана", ["medic"]), treeLevel(actor, "Глубокий порез", ["swordmaster"]));
  if (key === "butchery") return treeLevel(actor, "Практическая резня", ["medic"]);
  if (key === "surgery") return treeLevel(actor, "Эффективная хирургия", ["medic"]);
  if (key === "taunt") return treeLevel(actor, "Подколка", ["bard"]);
  if (key === "insidious") return treeLevel(actor, "Коварство", ["bard"]);
  if (key === "mesmerize") return treeLevel(actor, "Заворожить публику", ["bard"]);
  if (key === "rattled") return treeLevel(actor, "Готовый к погрому", ["fistfighter"]);
  if (key === "warCry") return treeLevel(actor, "Боевой клич", ["barbarian"]);
  return 0;
}

/** Профессии по ключу и, для своих профессий без ключа, по названию. */
const PROF_NAMES = {
  witcher: "Ведьмак", warrior: "Воин", medic: "Медик", criminal: "Преступник", swordmaster: "Мастер меча",
  barbarian: "Варвар", fistfighter: "Кулачный боец", poacher: "Браконьер", hunter: "Ловчий", hunterAlz: "Охотник",
  "mercenary-leo": "Наёмник", "secret-agent-leo": "Тайный агент"
};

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
  // Определяющий навык тоже бывает способностью со своей механикой («Крепче стали» Воина)
  const ds = prof.system?.definingSkill;
  if (ds?.name === name) return Number(ds.value) || 0;
  for (const b of prof.system?.branches ?? []) {
    for (const a of b.abilities ?? []) if (a.name === name) return Number(a.value) || 0;
  }
  return 0;
}

/** Досягаемость оружия ближнего боя в метрах (как weaponReachMeters в attack/common.mjs — без импорта оттуда). */
function reachOf(weapon) {
  const effs = (weapon?.system ?? weapon)?.effects ?? [];
  if (effs.some(e => e.key === "superLongReach")) return 4;
  if (effs.some(e => e.key === "veryLongReach")) return 3;
  if (effs.some(e => e.key === "longReach")) return 2;
  return 1;
}

const isMelee = w => !!w && !w.isRanged && w.category !== "natural";

/* ------------------------------------------------------------------ Виды атаки */

/** Вихрь идёт: эффект на актёре. */
export const whirlEffect = actor => actor?.effects?.find(e => e.active && e.flags?.[SYS]?.whirl) ?? null;

/**
 * Виды атаки из способностей древа для оружия (describeSource). w — `item.system` оружия.
 * Поля вида сверх обычных: `ability` (параметр + уровень вместо навыка), `staCost`, `formula` (урон вместо оружия),
 * `statusRounds` (длительность состояния от попадания), `tree` (признаки для защиты и урона).
 */
export function treeAttackTypes(actor, w) {
  if (actor?.type !== "character" || !w) return {};
  const out = {};
  const melee = isMelee(w);

  // «Двуручник» Воина: Тел + уровень −3, 10 Вын, одна атака ×2, пробивающая броню
  const twoHand = treeLevel(actor, "Двуручник", ["warrior"]);
  if (twoHand && melee) {
    out.treeTwoHand = {
      label: "Двуручник", mod: -3, damage: 2, staCost: 10,
      ability: { stat: "body", label: "Двуручник", value: twoHand },
      tree: { key: "twoHand", ap: true },
      hint: "Способность Воина: 10 Вын, Тел + Двуручник −3. Урон ×2, пробивает броню (пробивающее — улучшенное, улучшенное — +3d6)."
    };
  }
  // «Двуручник» Мастера меча: сильная атака ×3
  const twoHandSm = treeLevel(actor, "Двуручник", ["swordmaster"]);
  if (twoHandSm && melee) {
    out.treeTwoHand = {
      label: "Двуручник (сильная)", mod: -3, damage: 3, staCost: 10,
      ability: { stat: "body", label: "Двуручник", value: twoHandSm },
      tree: { key: "twoHand", ap: true },
      hint: "Способность Мастера меча: 10 Вын, Тел + Двуручник −3. Сильная атака ×3, пробивает броню (пробивающее — улучшенное, улучшенное — +3d6)."
    };
  }
  // «Прямо в глаз» Преступника: Лвк + уровень −3, 2d6 без модификаторов, ослепление на уровень раундов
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
  // «Калечащая рана» Медика: Инт + уровень −6; при попадании параметр −1 за каждые 3 сверх защиты
  // «Калечащий удар» Мастера меча — то же, через Тел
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
  // «Двойной выстрел» Воина: из лука или метательным — Лвк + уровень вместо навыка; при попадании второй снаряд
  // в случайную часть тела (allowedHits +1, вторая карточка урона — workflow.mjs)
  // «Разделяющиеся снаряды» Браконьера — то же из лука или арбалета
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
  // «Крыло сокола» Мастера меча: 5 Вын, Тел + уровень по всем в 2 м перед собой, всегда в туловище
  const falcon = treeLevel(actor, "Крыло сокола", ["swordmaster"]);
  if (falcon && melee && w.skill === "swordsmanship") {
    out.treeFalcon = {
      label: "Крыло сокола", mod: 0, damage: 1, staCost: 5, location: "torso",
      ability: { stat: "body", label: "Крыло сокола", value: falcon },
      tree: { key: "falcon" },
      hint: "Способность Мастера меча: 5 Вын, размашистый удар по всем перед собой в 2 м — столько атак, сколько мечей. Всегда в туловище."
    };
  }
  // «Мёртвый глаз» Ловчего: раз за раунд, 5 Вын — выстрел без штрафов прицеливания по частям тела
  const deadEye = treeLevel(actor, "Мёртвый глаз", ["hunter"]);
  if (deadEye && w.isRanged) {
    out.treeDeadEye = {
      label: "Мёртвый глаз", mod: 0, damage: 1, staCost: 5,
      ability: { stat: "dex", label: "Мёртвый глаз", value: deadEye },
      tree: { key: "deadEye", noAimPenalty: true },
      hint: "Способность Ловчего: раз за раунд в любой момент, 5 Вын. Прицельный выстрел без штрафа части тела."
    };
  }
  // «Coup De Grace» Тайного агента: дезориентированная цель или засада, колющим или рубящим −3 — мимо брони, ×3,
  // кровотечение наверняка, 2d6 раундов без голоса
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
  // «Вихрь» Ведьмака — пока он идёт: Реа + Вихрь по всем в досягаемости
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

/** Пробивание броней от «Двуручника»: пробивающее → улучшенное, улучшенное → +3d6. Правит копию оружия атаки. */
export function applyTreeArmorPiercing(weapon, formula) {
  const effs = weapon.effects ?? (weapon.effects = []);
  if (effs.some(e => e.key === "improvedAP")) return { formula: formula ? `${formula} + 3d6` : formula, note: "Двуручник: улучшенное пробивающее броню — +3d6 урона." };
  const ap = effs.findIndex(e => e.key === "armorPiercing");
  if (ap >= 0) { effs.splice(ap, 1, { key: "improvedAP", value: "" }); return { formula, note: "Двуручник: оружие становится улучшенным пробивающим броню." }; }
  effs.push({ key: "armorPiercing", value: "" });
  return { formula, note: "Двуручник: атака пробивает броню." };
}

/**
 * Поправки атаки от способностей древа (rollAttack и окно атаки): «Тактическое преимущество» против цели,
 * «Максимальная дистанция» против штрафа дистанции.
 */
export function treeAttackParts(actor, target, { isRanged = false, bandMod = 0, skill = "" } = {}) {
  const parts = [];
  const tac = tacticalAgainst(actor, target);
  if (tac) parts.push({ label: tac, value: 3 });
  // «Максимальная дистанция» Воина и «Орлиный взор» Браконьера: штраф дистанции меньше на уровень/2
  for (const [name, prof] of [["Максимальная дистанция", "warrior"], ["Орлиный взор", "poacher"]]) {
    const lvl = isRanged && bandMod < 0 ? treeLevel(actor, name, [prof]) : 0;
    const cut = Math.min(-bandMod, Math.floor(lvl / 2));
    if (cut > 0) parts.push({ label: name, value: cut });
  }
  for (const e of actor?.effects ?? []) {
    if (!e.active) continue;
    // «Снайперская позиция» Ловчего: +уровень/2 к дальним атакам с этой позиции
    if (isRanged && e.flags?.[SYS]?.sniperNest) parts.push({ label: "Снайперская позиция", value: e.flags[SYS].sniperNest.bonus });
    // «En Garde» Тайного агента: +½ отмеченных целей к атакам до начала его хода
    if (e.flags?.[SYS]?.enGarde?.bonus) parts.push({ label: "En Garde", value: e.flags[SYS].enGarde.bonus });
  }
  // «Пьяный вояка» Кулачного бойца: пьян — +уровень/2 к Борьбе
  const drunk = skill === "brawling" && actor?.statuses?.has("intoxicated") ? treeLevel(actor, "Пьяный вояка", ["fistfighter"]) : 0;
  if (drunk >= 2) parts.push({ label: "Пьяный вояка", value: Math.floor(drunk / 2) });
  return parts;
}

/** Поправки защиты: «Тактическое преимущество» против атакующего, «Пьяный вояка» к уклонению. */
export function treeDefenseParts(actor, attacker, { defense = "" } = {}) {
  const parts = [];
  const tac = tacticalAgainst(actor, attacker);
  if (tac) parts.push({ label: tac, value: 3 });
  const drunk = defense === "dodge" && actor?.statuses?.has("intoxicated") ? treeLevel(actor, "Пьяный вояка", ["fistfighter"]) : 0;
  if (drunk >= 2) parts.push({ label: "Пьяный вояка", value: Math.floor(drunk / 2) });
  return parts;
}

/** Сколько слотов «Избранного оружия» у Наёмника: 1 + (+1 на 10 ур. «Профессионального трюка») + (+1 на 10 ур. «Боевой ясности»). */
export function favoredWeaponLimit(actor) {
  if (!treeLevel(actor, "Избранное оружие", ["mercenary-leo"])) return 0;
  const trick = treeLevel(actor, "Профессиональный трюк", ["mercenary-leo"]);
  const clarity = treeLevel(actor, "Боевая ясность", ["mercenary-leo"]);
  return 1 + (trick >= 10 ? 1 : 0) + (clarity >= 10 ? 1 : 0);
}

/** Список ID избранного оружия Наёмника (нормализует строку и массив строк). */
export function favoredWeaponIds(actor) {
  const raw = actor?.getFlag?.(SYS, "favoredWeapon");
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  return [...new Set(arr.filter(id => typeof id === "string" && id))];
}

/** Является ли предмет избранным оружием Наёмника. */
export function isFavoredWeapon(actor, itemId) {
  return !!itemId && favoredWeaponIds(actor).includes(itemId);
}

/**
 * Прибавки к урону атаки: «Ярость» отравленного Ведьмака (ближний бой), «Ярость» Варвара (+2 к любому урону),
 * «Избранное оружие» Наёмника (+1 за каждые 2 уровня).
 */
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

/** Название эффекта «Тактического преимущества» (или «Оценки происходящего»), если он против этого противника. */
function tacticalAgainst(actor, other) {
  if (!actor || !other) return "";
  const eff = actor.effects?.find(e => e.active && e.flags?.[SYS]?.tactical);
  if (!eff) return "";
  const ids = eff.flags[SYS].tactical.ids ?? [];
  return ids.includes(other.uuid) || (other.token && ids.includes(other.token.uuid)) || ids.includes(other.id) ? eff.name : "";
}

/* ------------------------------------------------------- Проверка способности */

/** Слагаемые проверки способности: параметр + уровень, ранения и состояния — как у rollAbility. */
function abilityParts(actor, stat, label, value) {
  const parts = [
    { label: STATS[stat]?.label ?? stat, value: actor.system.stats[stat]?.effective ?? 0, always: true },
    { label, value, always: true }
  ];
  if (actor.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: actor.system.derived.actionMod });
  parts.push(...statusRollMods(actor, "skill"));
  return parts;
}

/** Первая выбранная цель-актёр (не сам). */
function firstTarget(actor) {
  for (const t of game.user.targets ?? []) if (t.actor && t.actor !== actor) return t;
  return null;
}

/** Окно модификаторов и бросок без карточки; карточку ставит postTreeCard — с кнопками по исходу. */
async function treeRoll(actor, { title, subtitle, parts, dc = null, skipDialog = false, intro = "" }) {
  const choice = await askCheck({ actor, title, parts, dc, skipDialog, intro });
  if (!choice) return null;
  const all = [...parts];
  if (choice.mod) all.push({ label: "Модификатор", value: choice.mod });
  const res = await performCheck({ actor, title, subtitle, parts: all, dc, luck: choice.luck ?? 0, messageMode: choice.messageMode, toChat: false });
  res.messageMode = choice.messageMode;
  return res;
}

/** Карточка проверки способности: исход, строки и кнопки (флаг `tree` — что делать по кнопке). */
async function postTreeCard(actor, res, { lines = [], buttons = [], tree = null } = {}) {
  const content = await renderTemplate("systems/vedmak/templates/chat/check.hbs", {
    ...res, buttons, showButtons: buttons.length > 0, notes: lines,
    actorUuid: actor.uuid, tokenUuid: actor.token?.uuid ?? ""
  });
  const chosen = res.messageMode ?? game.settings.get("core", "messageMode");
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), content, rolls: res.rolls ?? [],
    flags: { [SYS]: { check: { ...res }, ...(tree ? { tree } : {}) } }
  }, { messageMode: !chosen || chosen === "ic" ? "public" : chosen });
}

/** Проверить достаточность Выносливости ДО открытия диалога/траты Удачи; не хватает — предупреждение и false. */
function hasSta(actor, n, label) {
  const cur = Number(actor.system.sta?.value ?? 0);
  if ((actor.system.sta?.max ?? 0) > 0 && cur < n) {
    ui.notifications.warn(`${label}: нужно ${n} Вын, у «${actor.name}» ${cur}.`);
    return false;
  }
  return true;
}

/** Потратить Выносливость; не хватает — предупреждение и false. */
async function spendSta(actor, n, label) {
  if (!hasSta(actor, n, label)) return false;
  const cur = Number(actor.system.sta?.value ?? 0);
  await actor.update({ "system.sta.value": Math.max(0, cur - n) });
  return true;
}

/** Оружие ближнего боя в руках: одно — сразу, несколько — окно выбора. */
async function pickMeleeWeapon(actor, label, { ranged = false, any = false } = {}) {
  const list = (actor.itemTypes?.weapon ?? []).filter(w => (any ? true : ranged ? w.system.isRanged : isMelee(w.system))
    && (any || isReadyWeapon(actor, w)));
  if (!list.length) { ui.notifications.warn(`${label}: нужно ${any ? "оружие" : ranged ? "дальнобойное оружие в руках" : "оружие ближнего боя в руках"}.`); return null; }
  if (list.length === 1) return list[0];
  const options = list.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join("");
  const id = await foundry.applications.api.DialogV2.wait({
    window: { title: `${label}: оружие` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog"],
    position: { width: 360 },
    content: `<div class="vedmak-roll-dialog"><div class="dlg-body"><label class="dlg-row"><span class="cap">Оружие</span><select name="w">${options}</select></label></div></div>`,
    buttons: [
      { action: "ok", label: "Выбрать", default: true, callback: (e, b) => b.form.elements.w.value },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  return id && id !== "cancel" ? actor.items.get(id) ?? null : null;
}

/** Противники в досягаемости оружия: токены сцены другой стороны (не союзники) не дальше досягаемости. */
function foesInReach(actor, weapon, meters = 0) {
  const me = actorToken(actor);
  if (!me) return [];
  const reach = meters || reachOf(weapon);
  const limit = reach > 1 ? reach : Math.max(reach, canvas.grid?.distance ?? 2);
  const out = [];
  for (const t of canvas.tokens?.placeables ?? []) {
    if (t === me || !t.actor || t.document.hidden) continue;
    if (t.actor.statuses?.has("dead")) continue;
    if (t.document.disposition === me.document.disposition && me.document.disposition !== 0) continue;
    if (!sameOrVisibleLevel(me, t) || hasSurfaceBetween(me, t, "move")) continue;
    const d = tokenDistance(me, t);
    if (d !== null && d <= limit + 0.01) out.push(targetInfo(t));
  }
  return out;
}

/** Противники в радиусе (м) — для «Тактического преимущества». */
function foesWithin(actor, meters) {
  const me = actorToken(actor);
  if (!me) return [];
  return (canvas.tokens?.placeables ?? []).filter(t => t !== me && t.actor && !t.document.hidden
    && !(t.document.disposition === me.document.disposition && me.document.disposition !== 0)
    && sameOrVisibleLevel(me, t)
    && (tokenDistance(me, t) ?? Infinity) <= meters + 0.01);
}

/** Способности, бросок которых ведёт этот модуль (rollAbility). */
let HANDLERS = null;
/** Таблица строится при первом броске: формы ниже объявлены позже (константы-фабрики). */
const handlers = () => (HANDLERS ??= {
  "witcher|Быстрый удар": extraAttackFor({ intro: "Закончив ход: 5 Вын. Успех — ещё одна атака по этому противнику в этот раунд (можно разоружение, подсечку и т. п.)." }),
  "witcher|Вихрь": startWhirl,
  "warrior|Крепче стали": steelCheck,
  "warrior|Тактическое преимущество": tacticalFor("dex"),
  // Дополнения (PLAN 4.355)
  "swordmaster|Оценка происходящего": tacticalFor("ref"),
  "swordmaster|Калечащий удар": ab => openTreeAttack(ab, "treeCripple_ref"),
  "swordmaster|Глубокий порез": bloodyWound,
  "swordmaster|Крыло сокола": ab => openTreeAttack(ab, "treeFalcon", { reach: 2 }),
  "swordmaster|Отскок": counterCheck({ sta: 5, stat: "ref", intro: "После атаки: 5 Вын. Успех — сместиться от цели на Прж метров в любую сторону.",
    win: a => `Можно сместиться от цели на ${a.system.derived?.leap ?? "Прж"} м.` }),
  "swordmaster|Третий меч": dcCheck({ dc: 16, intro: "В начале раунда. Успех — третий меч в «Крыле сокола» и доп. быстрая атака им (урон ½, без прибавки Тел).",
    win: () => "Третий меч в деле: ещё один удар в «Крыле сокола» и доп. быстрая атака (урон ½, без прибавки Тел)." }),
  "barbarian|Ярость": enterRage,
  "barbarian|Верхний рубящий": nextAttackFor({ sta: 5, foeStat: "dex", mod: -3, melee: true,
    intro: "До броска атаки: 5 Вын, против Лвк ×3 цели с −3. Успех — +2d6 к урону следующей атаки (в ярости +3d6).",
    buff: a => ({ formula: rageOn(a) ? "3d6" : "2d6", label: "Верхний рубящий" }) }),
  "barbarian|Шквал": extraAttackFor({ half: true, intro: "Совершив атаку: 5 Вын. Успех — ещё одна атака по цели с уменьшенным вдвое уроном." }),
  "barbarian|Улучшенный метаболизм": metabolism,
  "barbarian|Боевой клич": warCry,
  "barbarian|Дикие инстинкты": wildInstinctsCheck,
  "fistfighter|Готовый к погрому": counterCheck({ foeStat: "will", stat: "will", intro: "Против Воли ×3 цели. Успех — цель нервничает: −2 к следующему действию против вас.",
    apply: "rattled", win: (a, t) => `«${t.actor.name}» нервничает: −2 к следующему действию против «${a.name}».` }),
  "fistfighter|Жидкое мужество": liquidCourage,
  "poacher|Слабое место": weakSpot,
  "hunterAlz|Слабое место": weakSpot,
  "poacher|Ловушка следопыта": rangerTrap,
  "hunterAlz|Ловушка следопыта": rangerTrap,
  "hunter|Снайперская позиция": sniperNest,
  "hunter|Мёртвый глаз": ab => openTreeAttack(ab, "treeDeadEye", { ranged: true }),
  "mercenary-leo|Избранное оружие": favoredWeapon,
  "secret-agent-leo|Coup De Grace": ab => openTreeAttack(ab, "treeCoup"),
  "secret-agent-leo|En Garde": enGarde,
  // Небоевые (PLAN 4.356)
  "bard|Уличное выступление": streetPerformance,
  "bard|Повторное выступление": editDcCheck({ dc: 15, intro: "СЛ — решение ведущего. Успех — бард здесь уже популярен: доход «Уличного выступления» вдвое, +2 к Харизме с теми, кто пришёл на выступление.",
    onWin: async a => { await selfSkillBonus(a, { name: "Популярен в городе", skills: ["charisma"], value: 2, label: "Популярен: с теми, кто пришёл на выступление", days: 1,
      description: "Доход «Уличного выступления» вдвое, +2 к Харизме со зрителями." });
      const e = a.effects.find(x => x.name === "Популярен в городе"); if (e) await e.setFlag(SYS, "popular", true);
      return ["Популярен: доход «Уличного выступления» вдвое, +2 к Харизме со зрителями."]; } }),
  "bard|Подколка": opposedCheck({ skill: "resistCoercion", key: "taunt", value: half, rounds: v => v,
    intro: "Встречная против Сопротивления убеждению цели. Успех — цель раздразнена: −½ уровня к атаке и защите на уровень раундов или пока не нападёт.",
    win: (t, v, r) => `«${t.actor.name}» раздразнён: −${v} к атаке и защите, ${r} р.` }),
  "bard|Коварство": insidious,
  "bard|Заворожить публику": mesmerize,
  "bard|Сойти за своего": editDcCheck({ dc: 15, intro: "СЛ по поселению: деревня 25, посёлок 20, город 15, столица 10. Успех — свой среди местных: +2 к Харизме и Убеждению с ними.",
    onWin: async (a, ab) => { await selfSkillBonus(a, { name: "Свой среди местных", skills: ["charisma", "persuasion"], value: 2, label: "Свой: с местными",
      description: "Не чужак: +2 к Харизме и Убеждению с местными." }); return ["Свой среди местных: +2 к Харизме и Убеждению с ними (галочкой в окне броска)."]; } }),
  "criminal|Присмотреться": editDcCheck({ dc: 20, intro: "Час по улицам. СЛ: деревня 16, посёлок 18, город 20, столица 22. Успех — +2 к Скрытности в этом районе на уровень дней.",
    onWin: async (a, ab) => { await selfSkillBonus(a, { name: "Присмотрелся", skills: ["stealth"], value: 2, label: "Присмотрелся: в этом районе", days: ab.value,
      description: "Маршруты патрулей, улицы и укрытия: +2 к Скрытности в этом районе." }); return [`+2 к Скрытности в этом районе на ${ab.value} дн.`]; } }),
  "merchant|Хорошие связи": editDcCheck({ dc: 18, intro: "Час на вести о прибытии. СЛ: деревня 14, небольшой город 18, столица 22. Успех — репутация в поселении +½ превышения (мин. 1) на 1d6 недель.",
    onWin: async (a, ab, res) => { const add = Math.max(1, half(res.margin)); const weeks = (await new Roll("1d6").evaluate()).total;
      await a.createEmbeddedDocuments("ActiveEffect", [{ name: "Хорошие связи", img: "icons/skills/social/diplomacy-handshake-yellow.webp",
        description: `Репутация в этом поселении +${add}.`, duration: { value: weeks * 7 * 86400, units: "seconds", expiry: null },
        system: { changes: [{ key: "system.reputation.value", type: "add", value: String(add), phase: "initial" }] } }]);
      return [`Репутация в этом поселении +${add} на ${weeks} нед.`]; } }),
  "merchant|Трущобы": editDcCheck({ dc: 18, intro: "СЛ: деревня 14, небольшой город 18, столица 22. Успех — по беспризорнику за каждое очко сверх (макс. 10): +1 к Ориентированию в городе за каждого, по 1 кроне за совет.",
    onWin: async (a, ab, res) => { const n = Math.min(10, res.margin); await selfSkillBonus(a, { name: "Информаторы", skills: ["streetwise"], value: n,
      label: `Совет информаторов (${n} крон)`, days: 1, description: `${n} беспризорников: +${n} к Ориентированию в городе, 1 крона каждому за совет.` });
      return [`${n} информаторов: +${n} к Ориентированию в городе (галочкой), по 1 кроне за совет.`]; } }),
  "merchant|Нечестная сделка": counterCheck({ foeStat: "will", stat: "emp", intro: "Подкуп: против Воли ×3 цели (несуразная взятка — СЛ +5). Успех — взятка любым предметом от 5 крон, +3 к Убеждению.",
    win: (a, t) => `Взятка принята: +3 к Убеждению «${t.actor.name}» (галочкой в окне броска).`,
    onWin: (a, t) => selfSkillBonus(a, { name: "Взятка принята", skills: ["persuasion"], value: 3, label: `Взятка: с «${t.actor.name}»`, checked: true, days: 1,
      description: `+3 к Убеждению «${t.actor.name}». Снимите эффект, когда разговор окончен.` }) }),
  "medic|Палатка лекаря": editDcCheck({ dc: 15, intro: "Час на укрытие, СЛ — решение ведущего. Успех — +3 к Лечащему прикосновению и Первой помощи внутри, +2 к скорости исцеления на уровень дней.",
    onWin: async (a, ab) => { await selfSkillBonus(a, { name: "Палатка лекаря", img: "icons/environment/settlement/tent.webp", skills: ["firstAid"], value: 3, label: "В палатке лекаря", days: ab.value,
      description: "+3 к Лечащему прикосновению и Первой помощи внутри; +2 к скорости исцеления находящихся в палатке." });
      return [`Палатка на ${ab.value} дн.: +3 к Первой помощи и Лечащему прикосновению внутри (галочкой), +2 к исцелению.`]; } }),
  "hunter|Хозяин дикой природы": editDcCheck({ dc: 15, intro: "День на изучение. СЛ 15 (20 в очень суровых условиях). Успех — +½ уровня к Вниманию, Дедукции, Выживанию и Атлетике в этой местности.",
    onWin: async (a, ab) => { const v = half(ab.value); await selfSkillBonus(a, { name: "Хозяин дикой природы", img: "icons/environment/wilderness/tree-oak.webp",
      skills: ["awareness", "deduction", "wilderness", "athletics"], value: v, label: "Хозяин дикой природы: в этой местности",
      description: `+${v} к Вниманию, Дедукции, Выживанию и Атлетике в этой местности.` }); return [`+${v} к Вниманию, Дедукции, Выживанию и Атлетике в этой местности.`]; } }),
  "warrior|Двуручник": ab => openTreeAttack(ab, "treeTwoHand"),
  "swordmaster|Двуручник": ab => openTreeAttack(ab, "treeTwoHand"),
  "criminal|Прямо в глаз": ab => openTreeAttack(ab, "treeEye"),
  "medic|Калечащая рана": ab => openTreeAttack(ab, "treeCripple_ref"),
  "medic|Кровавая рана": bloodyWound,
  "medic|Практическая резня": practicalButchery,
  "medic|Эффективная хирургия": effectiveSurgery
});

/** Обработчик броска способности древа или null (тогда — обычная проверка). */
export function treeAbilityHandler(actor, ab) {
  const prof = actor?.system?.profession;
  if (!prof || !ab?.name) return null;
  const key = prof.system?.key || Object.entries(PROF_NAMES).find(([, n]) => n === prof.name)?.[0] || "";
  const fn = handlers()[`${key}|${ab.name}`];
  return fn ? opts => fn({ actor, ab, opts: opts ?? {} }) : null;
}

/** Способность-вид атаки: окно атаки с этим видом. */
async function openTreeAttack({ actor, ab, opts }, typeKey, { reach = 0, ranged = false } = {}) {
  const w = await pickMeleeWeapon(actor, ab.name, { ranged });
  if (!w) return null;
  const { attack } = await import("./attack.mjs");
  // «Крыло сокола» — по всем противникам в 2 м
  const targets = reach ? foesInReach(actor, null, reach) : null;
  return attack(actor, { kind: "weapon", itemId: w.id }, { attackType: typeKey, skipDialog: !!opts.skipDialog, ...(targets?.length ? { targets } : {}) });
}

/**
 * Дополнительная атака: «Быстрый удар» Ведьмака (после хода) и «Шквал» Варвара (после атаки, урон ½):
 * 5 Вын, СЛ = Реа цели ×3; успех — кнопка атаки по ней.
 */
const extraAttackFor = ({ half = false, intro }) => async ({ actor, ab, opts }) => {
  const t = firstTarget(actor);
  if (!t) return ui.notifications.warn(`${ab.name}: выберите цель — противника, по которому удар.`);
  if (!hasSta(actor, 5, ab.name)) return null;
  const dc = (t.actor.system.stats?.ref?.effective ?? 0) * 3;
  const parts = abilityParts(actor, ab.stat || "ref", ab.name, ab.value);
  const res = await treeRoll(actor, { title: ab.name, subtitle: `Против ${t.actor.name}: Реа ×3`, parts, dc, skipDialog: opts.skipDialog, intro });
  if (!res) return null;
  if (!(await spendSta(actor, 5, ab.name))) return null;
  const lines = ["Потрачено 5 Вын."];
  if (res.success) lines.push(`Ещё одна атака по «${t.actor.name}» в этот раунд${half ? " — урон вдвое меньше" : ""}.`);
  if (half && rageOn(actor)) lines.push("В ярости — можно бросить «Шквал» ещё раз с −3, без Вын.");
  return postTreeCard(actor, res, {
    lines,
    buttons: res.success ? [{ action: "treeAct", mode: "quickStrike", label: "Атаковать ещё раз" }] : [],
    tree: res.success ? { key: "quickStrike", actorUuid: actor.uuid, target: targetInfo(t), half, name: ab.name } : null
  });
};

/** «Вихрь»: 5 Вын за раунд; проверка Вихря — это атака по всем в досягаемости. */
async function startWhirl({ actor, ab, opts }) {
  const w = await pickMeleeWeapon(actor, ab.name);
  if (!w) return null;
  const targets = foesInReach(actor, w);
  if (!targets.length && !game.user.targets.size) return ui.notifications.warn("Вихрь: в досягаемости оружия нет противников.");
  if (!hasSta(actor, 5, ab.name)) return null;
  let created = null;
  if (!whirlEffect(actor)) {
    [created] = await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: "Вихрь", img: "icons/skills/melee/strike-sword-steel-yellow.webp",
      description: "Каждый ход — по одной атаке против всех в досягаемости меча (5 Вын за раунд). Можно только поддерживать Вихрь, уклоняться и двигаться на 2 м за раунд. Любое другое действие или полученный удар прекращают его.",
      flags: { [SYS]: { whirl: { itemId: w.id } } }
    }]);
  }
  const { attack } = await import("./attack.mjs");
  let card = null;
  try {
    card = await attack(actor, { kind: "weapon", itemId: w.id }, {
      targets: targets.length ? targets : undefined, attackType: "treeWhirl", skipDialog: !!opts.skipDialog
    });
  } finally {
    if ((!card || card.flags?.[SYS]?.attack?.attackType !== "treeWhirl") && created && actor.effects.has(created.id)) {
      await created.delete().catch(() => {});
    }
  }
  return card;
}

/** Удар Вихря в начале следующего хода: снова 5 Вын и атака по всем в досягаемости. */
async function whirlStrike(actor) {
  const eff = whirlEffect(actor);
  if (!eff) return ui.notifications.info("Вихрь уже закончился.");
  const w = actor.items.get(eff.flags[SYS].whirl.itemId);
  if (!w || !isReadyWeapon(actor, w)) { await eff.delete(); return ui.notifications.warn("Вихрь: оружия больше нет в руках — Вихрь закончился."); }
  if (!hasSta(actor, 5, "Вихрь")) { await eff.delete(); return null; }
  const targets = foesInReach(actor, w);
  if (!targets.length && !game.user.targets.size) return ui.notifications.warn("Вихрь: в досягаемости нет противников.");
  const { attack } = await import("./attack.mjs");
  return attack(actor, { kind: "weapon", itemId: w.id }, { targets: targets.length ? targets : undefined, attackType: "treeWhirl" });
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

/** Полученный удар прекращает Вихрь (apply.mjs). */
export async function breakWhirlOnHit(actor) {
  const eff = whirlEffect(actor);
  if (!eff) return null;
  await eff.delete();
  return "Вихрь прерван полученным ударом.";
}

/* ------------------------------------------------------ Крепче стали (Воин) */

/** Воин может держаться «Крепче стали»: уровень или 0. */
export const steelLevel = actor => treeLevel(actor, "Крепче стали", ["warrior"]);

/** Урон уронил ПЗ ниже 0: снять прежний «Крепче стали» и попросить новую проверку (apply.mjs). */
export async function steelAfterDamage(actor, hp) {
  if (!steelLevel(actor) || hp >= 0) return null;
  const old = actor.effects.filter(e => e.flags?.[SYS]?.steelWill).map(e => e.id);
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
  return { dc: -hp * 2 };
}

/** Проверка «Крепче стали»: СЛ = отрицательные ПЗ ×2; успех — как ниже порога ранения, провал — при смерти. */
async function steelCheck({ actor, ab, opts }) {
  const hp = actor.system.hp.value;
  if (hp >= 0) return ui.notifications.info("Крепче стали: проверка нужна, когда ПЗ опускаются ниже 0.");
  const dc = -hp * 2;
  const parts = abilityParts(actor, "body", ab.name, ab.value);
  const res = await treeRoll(actor, { title: ab.name, subtitle: `ПЗ ${hp}: СЛ ${dc}`, parts, dc, skipDialog: opts.skipDialog,
    intro: "Успех — сражается дальше, как ниже порога ранения. Провал — при смерти. Новый урон — новая проверка." });
  if (!res) return null;
  const old = actor.effects.filter(e => e.flags?.[SYS]?.steelWill).map(e => e.id);
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
  const lines = [];
  if (res.success) {
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: "Крепче стали", img: "icons/equipment/shield/heater-steel-worn.webp",
      description: "ПЗ ниже 0, но воин сражается, как ниже порога ранения. Новый урон — новая проверка.",
      system: { changes: [{ key: "system.fx.steelWill", type: "add", value: "1", phase: "initial" }] },
      flags: { [SYS]: { steelWill: true } }
    }]);
    if (actor.statuses.has("dying")) await actor.toggleStatusEffect("dying", { active: false });
    lines.push("Сражается дальше, как ниже порога ранения: испытаний против смерти нет, пока не получит новый урон.");
  } else lines.push("При смерти: испытания против смерти каждый раунд.");
  return postTreeCard(actor, res, { lines });
}

/* ------------------------------------------------- Тактическое преимущество */

/** «Тактическое преимущество» Воина (против Лвк ×3) и «Оценка происходящего» Мастера меча (против Реа ×3). */
const tacticalFor = foeStat => async ({ actor, ab, opts }) => {
  const abbr = STATS[foeStat].abbr;
  const parts = abilityParts(actor, ab.stat || "int", ab.name, ab.value);
  const res = await treeRoll(actor, { title: ab.name, subtitle: "Вместо перемещения", parts, skipDialog: opts.skipDialog,
    intro: `+3 к атаке и защите на раунд против врагов в 10 м, у которых ${abbr} ×3 меньше результата. Видно, что каждый из них собирается делать.` });
  if (!res) return null;
  const foes = foesWithin(actor, 10).filter(t => (t.actor.system.stats?.[foeStat]?.effective ?? 0) * 3 < res.total);
  const old = actor.effects.filter(e => e.flags?.[SYS]?.tactical).map(e => e.id);
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
  const lines = [];
  if (foes.length) {
    const fight = inCombat(actor);
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: ab.name, img: "icons/skills/targeting/crosshair-pointed-orange.webp",
      description: `+3 к атаке и защите против: ${foes.map(t => t.actor.name).join(", ")}.`,
      ...(fight ? {} : { duration: roundsAsTime(1) }),
      flags: { [SYS]: { tactical: { ids: foes.map(t => t.document.uuid).concat(foes.map(t => t.actor.uuid)), total: res.total },
        ...(fight ? { timed: { rounds: 1, key: "tactical" } } : {}) } }
    }]);
    lines.push(`+3 к атаке и защите на раунд против: ${foes.map(t => esc(t.actor.name)).join(", ")}.`);
  } else lines.push(`В 10 м нет врагов с ${abbr} ×3 ниже результата.`);
  return postTreeCard(actor, res, { lines });
};

/* ------------------------------------------------------- Анатом (Медик) */

/** «Кровавая рана» Медика и «Глубокий порез» Мастера меча: СЛ 15, кровотечение 1 за каждые 2 сверх. */
async function bloodyWound({ actor, ab, opts }) {
  const t = firstTarget(actor);
  const parts = abilityParts(actor, ab.stat || "int", ab.name, ab.value);
  const res = await treeRoll(actor, { title: ab.name, subtitle: t ? `Цель: ${t.actor.name}` : "Нанося урон клинком", parts, dc: 15, skipDialog: opts.skipDialog,
    intro: "Нанося урон клинковым оружием. Успех — кровотечение 1 урон за каждые 2 сверх СЛ за раунд; остановить — Первая помощь со СЛ этой проверки." });
  if (!res) return null;
  const rate = res.success ? Math.floor((res.total - 15) / 2) : 0;
  const lines = [];
  if (res.success && rate > 0) lines.push(`Кровотечение ${rate} за раунд; остановить — Первая помощь СЛ ${res.total}.`);
  else if (res.success) lines.push("Успех на 1 — кровотечения нет (1 урон за каждые 2 сверх СЛ).");
  const can = res.success && rate > 0 && t;
  if (res.success && rate > 0 && !t) lines.push("Цель не выбрана — наложите кровотечение вручную.");
  return postTreeCard(actor, res, {
    lines,
    buttons: can ? [{ action: "treeAct", mode: "apply", label: `Кровотечение у «${t.actor.name}»` }] : [],
    tree: can ? { key: "bloody", actorUuid: actor.uuid, target: targetInfo(t), rate, dc: res.total, name: ab.name } : null
  });
}

async function practicalButchery({ actor, ab, opts }) {
  const t = firstTarget(actor);
  if (!t) return ui.notifications.warn("Практическая резня: выберите цель.");
  const dc = (t.actor.system.stats?.body?.effective ?? 0) * 3;
  const parts = abilityParts(actor, "int", ab.name, ab.value);
  const res = await treeRoll(actor, { title: ab.name, subtitle: `Против ${t.actor.name}: Тел ×3`, parts, dc, skipDialog: opts.skipDialog,
    intro: "Успех — обычные и критические ранения цели исцеляются вдвое медленнее (снимают Эффективная хирургия и предметы, ускоряющие исцеление)." });
  if (!res) return null;
  return postTreeCard(actor, res, {
    lines: res.success ? [`Раны «${t.actor.name}» заживают вдвое медленнее.`] : [],
    buttons: res.success ? [{ action: "treeAct", mode: "apply", label: `Наложить на «${t.actor.name}»` }] : [],
    tree: res.success ? { key: "butchery", actorUuid: actor.uuid, target: targetInfo(t), total: res.total } : null
  });
}

/* ------------------------------------------------------------- Кнопки */

const usedTree = message => !!message?.flags?.[SYS]?.treeUsed;

registerChatAction("treeAct", async (message, button) => {
  const tree = message?.flags?.[SYS]?.tree;
  if (!tree) return;
  const actor = resolveActor(tree.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Кнопка — владельцу персонажа или ведущему.");
  if (usedTree(message)) return ui.notifications.info("Уже сделано по этой карточке.");
  if (tree.key === "quickStrike") {
    const w = await pickMeleeWeapon(actor, "Быстрый удар");
    if (!w) return null;
    const { attack } = await import("./attack.mjs");
    const card = await attack(actor, { kind: "weapon", itemId: w.id }, { targets: tree.target ? [tree.target] : undefined,
      treeHalf: !!tree.half, extraNotes: [`${tree.name || "Быстрый удар"}: дополнительная атака в этот раунд${tree.half ? ", урон вдвое меньше" : ""}.`] });
    if (card) await markTreeUsed(message);
    return card;
  }
  return asGM("treeApply", { messageId: message.id });
});

registerChatAction("treeWhirlStrike", async (message, button) => {
  const actor = resolveActor(button.dataset.actor) ?? resolveActor(button.dataset.fallback);
  if (!actor?.isOwner) return ui.notifications.warn("Вихрь — владельцу персонажа или ведущему.");
  return whirlStrike(actor);
});

registerChatAction("treeSteel", async (message, button, event) => {
  const actor = resolveActor(button.dataset.actor) ?? resolveActor(button.dataset.fallback);
  if (!actor?.isOwner) return ui.notifications.warn("Проверку делает владелец персонажа или ведущий.");
  const value = steelLevel(actor);
  if (!value) return;
  return steelCheck({ actor, ab: { name: "Крепче стали", value }, opts: { skipDialog: !!event?.shiftKey } });
});

registerChatAction("treeWhirlStop", async (message, button) => {
  const actor = resolveActor(button.dataset.actor) ?? resolveActor(button.dataset.fallback);
  if (!actor?.isOwner) return;
  const eff = whirlEffect(actor);
  if (eff) await eff.delete();
  ui.notifications.info(`${actor.name}: Вихрь остановлен.`);
});

async function markTreeUsed(message) {
  if (message.isOwner) return message.update({ [`flags.${SYS}.treeUsed`]: true });
  return asGM("treeUsed", { messageId: message.id });
}

registerGMHandler("treeUsed", async ({ messageId }, userId) => {
  const message = game.messages.get(messageId);
  const tree = message?.flags?.[SYS]?.tree;
  const user = game.users.get(userId);
  if (!tree || !user) return;
  if (!user.isGM && !resolveActor(tree.actorUuid)?.testUserPermission(user, "OWNER")) return;
  await message.update({ [`flags.${SYS}.treeUsed`]: true });
});

/** Ведущий накладывает следствие проверки на цель: просит владелец того, кто бросал, один раз на карточку. */
registerGMHandler("treeApply", async ({ messageId }, userId) => {
  const message = game.messages.get(messageId)
    ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
  const tree = message?.flags?.[SYS]?.tree;
  const user = game.users.get(userId);
  // «Боевой клич» — без СЛ: его следствие — в самом флаге карточки
  if (!tree || !user || usedTree(message) || (!message.flags[SYS].check?.success && !["warCry", "mesmerize"].includes(tree.key))) return;
  const source = resolveActor(tree.actorUuid);
  if (!source) return;
  if (!user.isGM && !source.testUserPermission(user, "OWNER")) return;
  if (!user.isGM && !(message.author?.isGM || message.author?.id === userId || userOwnsAny(message.author?.id, source))) return;
  const abLvl = treeAbilityLevelForKey(source, tree.key);
  if (!abLvl) return;

  const chk = message.flags?.[SYS]?.check ?? null;
  let realTotal = null;
  if (message.rolls?.length) {
    realTotal = verifyTreeCheckRoll(message, chk);
    if (realTotal === null && !user.isGM) return;
  } else if (!user.isGM) {
    return;
  }
  if (!user.isGM) {
    if (!chk || realTotal === null) return;
    const maxStat = Math.max(...Object.values(source.system?.stats ?? {}).map(s => Number(s?.effective) || 0), 0);
    const luckCap = Math.max(0, Number(source.system?.luck?.max ?? 10));
    if (Number(chk.base) > maxStat + abLvl + luckCap + 15) return;
    if (Number.isFinite(chk.dc) && !(realTotal > chk.dc)) return;
  }

  const target = resolveActor(tree.target?.tokenUuid) ?? resolveActor(tree.target?.actorUuid);
  if (!["warCry", "mesmerize"].includes(tree.key)) {
    if (!target) return;
    if (!user.isGM && !actorVisibleOnScene(target)) return;
  }
  if (tree.key === "bloody") {
    const rawDc = !user.isGM && realTotal !== null ? realTotal : (realTotal ?? Number(tree.dc));
    const dc = Math.max(15, Math.min(100, Math.floor(Number(rawDc) || 15)));
    const maxRate = Math.min(30, Math.floor((dc - 15) / 2));
    if (maxRate < 1) return;
    const rate = !user.isGM && realTotal !== null
      ? maxRate
      : Math.max(1, Math.min(maxRate, Math.floor(Number(tree.rate) || 0)));
    await target.createEmbeddedDocuments("ActiveEffect", [{
      name: tree.name || "Кровавая рана", img: "systems/vedmak/assets/fan/status/st-bleeding.webp",
      statuses: ["bleeding"],
      description: `Кровотечение ${rate} за раунд. Остановить — Первая помощь СЛ ${dc}.`,
      flags: { [SYS]: { bloodyWound: { rate, dc, by: source?.name ?? "" } } }
    }]);
  } else if (tree.key === "butchery") {
    const total = Math.max(0, Math.min(100, Math.floor(Number(realTotal ?? tree.total) || 0)));
    await target.createEmbeddedDocuments("ActiveEffect", [{
      name: "Практическая резня", img: "icons/skills/wounds/injury-stitched-flesh-red.webp",
      description: `Обычные и критические ранения исцеляются вдвое медленнее (${esc(source?.name ?? "медик")}, ${total}). Снимают Эффективная хирургия и предметы, ускоряющие исцеление.`,
      flags: { [SYS]: { slowHealing: { mult: 2, total } } }
    }]);
    await rescaleWoundDays(target, 2);
  } else if (tree.key === "taunt") {
    const value = Math.max(1, Math.min(Math.max(1, half(abLvl)), Math.floor(Number(tree.value) || 0)));
    const rounds = Math.max(1, Math.min(Math.max(1, abLvl), Math.floor(Number(tree.rounds) || 0)));
    await applySocial({ ...tree, value, rounds }, target, source);
  } else if (tree.key === "insidious") {
    const empDc = (target.system?.stats?.emp?.effective ?? 0) * 3;
    if (!user.isGM && !(realTotal > empDc)) return;
    const rawVal = !user.isGM && realTotal !== null ? (realTotal - empDc) : Math.floor(Number(tree.value) || 0);
    const value = Math.max(1, Math.min(20, rawVal));
    await applySocial({ ...tree, value }, target, source);
  } else if (tree.key === "mesmerize") {
    const total = Math.max(0, Math.min(100, Math.floor(Number(realTotal ?? tree.total) || 0)));
    for (const c of tree.caught ?? []) {
      const a = resolveActor(c.uuid);
      if (!a || a.effects.some(e => e.flags?.[SYS]?.mesmerized)) continue;
      if (!user.isGM && !actorVisibleOnScene(a)) continue;
      await a.createEmbeddedDocuments("ActiveEffect", [{
        name: "Заворожён", img: "icons/magic/control/hypnosis-mesmerism-swirl.webp",
        description: `Стоит и смотрит выступление «${esc(source?.name ?? "")}» (${total}), пока не выбросит больше Сопротивлением убеждению. Атака будит.`,
        flags: { [SYS]: { mesmerized: { total } } }
      }]);
    }
  } else if (tree.key === "rattled") {
    const willDc = (target.system?.stats?.will?.effective ?? 0) * 3;
    if (!user.isGM && !(realTotal > willDc)) return;
    const fight = inCombat(target);
    await target.createEmbeddedDocuments("ActiveEffect", [{
      name: `${tree.name}: нервничает`, img: "icons/magic/control/fear-fright-white.webp",
      description: `−2 к следующему действию против «${esc(source?.name ?? "")}».`,
      ...(fight ? {} : { duration: roundsAsTime(1) }),
      flags: { [SYS]: { rollMods: { all: -2 }, ...(fight ? { timed: { rounds: 1, key: "rattled" } } : {}) } }
    }]);
  } else if (tree.key === "warCry") {
    if (!game.combat) return;
    const maxBy = Math.max(1, Math.min(40, realTotal ?? 40));
    const updates = [];
    for (const h of tree.hits ?? []) {
      const tok = fromUuidSync(h.uuid);
      const cb = game.combat.combatants.find(c => c.tokenId === tok?.id);
      if (!cb || !Number.isFinite(cb.initiative)) continue;
      if (!user.isGM && !actorVisibleOnScene(cb.actor)) continue;
      const by = Math.max(1, Math.min(maxBy, Math.floor(Number(h.by) || 0)));
      const next = cb.initiative - by;
      updates.push({ _id: cb.id, initiative: next });
    }
    if (updates.length) {
      await game.combat.updateEmbeddedDocuments("Combatant", updates, { turnEvents: false, vedmakPreserveCurrent: true });
    }
  } else if (tree.key === "surgery") {
    const total = Math.max(0, Math.min(100, Math.floor(Number(realTotal ?? tree.total) || 0)));
    // Снять «Практическую резню» и «Калечащие раны» с результатом ниже этой проверки; ускорить заживление
    const hadSlow = target.effects.some(e => e.flags?.[SYS]?.slowHealing);
    const del = target.effects.filter(e => e.flags?.[SYS]?.slowHealing || e.flags?.[SYS]?.fastHealing
      || (e.flags?.[SYS]?.crippled && total > (e.flags[SYS].crippled.total ?? 0))).map(e => e.id);
    if (del.length) await target.deleteEmbeddedDocuments("ActiveEffect", del);
    await target.createEmbeddedDocuments("ActiveEffect", [{
      name: "Эффективная хирургия", img: "icons/skills/wounds/injury-stitched-flesh-red.webp",
      description: `Раны зашиты искусно (${esc(source?.name ?? "медик")}, ${total}): исцеляются вдвое быстрее.`,
      flags: { [SYS]: { fastHealing: { mult: 2, total } } }
    }]);
    // Хирургия вдвое ускоряет; если была резня — сначала снять её удвоение
    await rescaleWoundDays(target, hadSlow ? 0.25 : 0.5);
  } else return;
  await message.update({ [`flags.${SYS}.treeUsed`]: true });
}, { lockKey: ({ messageId }) => messageId || null });

/* ------------------------------------------------ Калечащая рана: попадание */

/** На карточке защиты: сколько отнимает «Калечащая рана» (buildOutcome). */
export function crippleOutcome(attack, hit, margin) {
  const stat = attack?.tree?.key === "cripple" ? attack.tree.stat : "";
  if (!stat || !hit) return null;
  const amount = Math.floor(Math.max(0, margin) / 3);
  return { stat, amount, label: STATS[stat]?.abbr ?? STATS[stat]?.label ?? stat, total: attack.roll?.total ?? attack.total ?? 0 };
}

/** Наложить «Калечащую рану» по карточке защиты (ведущий; автоматика или кнопка атакующего). */
registerGMHandler("treeCripple", async ({ messageId }, userId) => {
  const message = game.messages.get(messageId)
    ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
  const def = message?.flags?.[SYS]?.defense;
  const c = def?.treeCripple;
  const user = game.users.get(userId);
  if (!c?.amount || def.treeCrippleApplied || !user) return;
  if (def.attack?.tree?.key !== "cripple") return;
  if (!c.stat || !STATS[c.stat]) return;
  const rawAmt = Math.floor(Number(c.amount) || 0);
  if (rawAmt < 1) return;
  const amount = Math.min(10, rawAmt);
  const attacker = resolveActor(def.attack?.attacker?.tokenUuid) ?? resolveActor(def.attack?.attacker?.actorUuid);
  if (!user.isGM && !attacker?.testUserPermission(user, "OWNER")) return;
  const target = resolveActor(def.defender?.tokenUuid) ?? resolveActor(def.defender?.actorUuid);
  if (!target) return;
  if (!(message.author?.isGM || userOwnsAny(message.author?.id, target))) return;
  await message.update({ [`flags.${SYS}.defense.treeCrippleApplied`]: true });
  const data = foundry.utils.deepClone(message.flags[SYS].defense);
  const content = await renderTemplate("systems/vedmak/templates/chat/defense.hbs", data);
  await message.update({ content });
  const total = Math.max(0, Math.min(200, Math.floor(Number(c.total) || 0)));
  await target.createEmbeddedDocuments("ActiveEffect", [{
    name: `Калечащая рана: ${STATS[c.stat]?.label ?? c.stat} −${amount}`, img: "icons/skills/wounds/bone-broken-marrow-red.webp",
    description: `Снять — Эффективная хирургия с результатом выше ${total}.`,
    system: { changes: [{ key: `system.stats.${c.stat}.mod`, type: "add", value: String(-amount), phase: "initial" }] },
    flags: { [SYS]: { crippled: { stat: c.stat, amount, total } } }
  }]);
}, { lockKey: ({ messageId }) => messageId || null });

registerChatAction("treeCripple", async message => {
  const def = message?.flags?.[SYS]?.defense;
  if (!def?.treeCripple?.amount) return;
  if (def.treeCrippleApplied) return ui.notifications.info("Калечащая рана уже наложена.");
  const attacker = resolveActor(def.attack.attacker.tokenUuid) ?? resolveActor(def.attack.attacker.actorUuid);
  if (!game.user.isGM && !attacker?.isOwner) return ui.notifications.warn("Наложить может атакующий или ведущий.");
  return asGM("treeCripple", { messageId: message.id });
});

/* ------------------------------------------------- Кровотечение «Кровавой раны» */

/** Урон за ход от кровотечения: обычное — 2 (+ от ранений), «Кровавые раны» — своя скорость каждая. */
export function bleedPerTurn(actor, critExtra = 0) {
  const bloody = actor.effects.filter(e => e.active && e.flags?.[SYS]?.bloodyWound);
  const plain = actor.effects.some(e => e.active && e.statuses?.has("bleeding") && !e.flags?.[SYS]?.bloodyWound);
  const rate = bloody.reduce((s, e) => s + (Number(e.flags[SYS].bloodyWound.rate) || 0), 0);
  return (plain ? 2 + critExtra : 0) + rate;
}

/** СЛ Первой помощи от кровотечения: «Кровавая рана» — результат проверки медика, если он выше. */
export function bleedStopDc(actor, dc) {
  for (const e of actor.effects) if (e.active && e.flags?.[SYS]?.bloodyWound) dc = Math.max(dc, Number(e.flags[SYS].bloodyWound.dc) || 0);
  return dc;
}

/** Кровотечение остановлено — снять и «Кровавые раны». */
export async function clearBloodyWounds(actor) {
  const ids = actor.effects.filter(e => e.flags?.[SYS]?.bloodyWound).map(e => e.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
}

/* ----------------------------------------------- Точный прицел, Игнорировать удар */

/**
 * «Точный прицел» Воина при крите дистанционной атакой (compute.mjs): проверка Лвк + уровень против Лвк ×3 цели;
 * успех — уровень к броску места крита. Возвращает прибавку, броски и строку для карточки урона.
 */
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

/** Партия — игровой день, как у «Упрямства». */
const today = () => new Date().toLocaleDateString("sv");

/** «Игнорировать удар» Воина: сколько раз за партию осталось (Тел раз). */
export function ignoreBlowLeft(actor) {
  if (!treeLevel(actor, "Игнорировать удар", ["warrior"])) return 0;
  const limit = actor.system.stats?.body?.total ?? 0;
  const f = actor.getFlag?.(SYS, "ignoreBlow");
  return Math.max(0, limit - (f?.day === today() ? f.used ?? 0 : 0));
}

/** Предложение на карточке защиты: крит по Воину, у которого остались «Игнорировать удар» и 10 Вын. */
export function ignoreBlowOffer(defenderRef, critLevel) {
  if (!critLevel) return null;
  const actor = resolveActor(defenderRef?.tokenUuid) ?? resolveActor(defenderRef?.actorUuid);
  const left = ignoreBlowLeft(actor);
  if (!left || (actor.system.sta?.value ?? 0) < 10) return null;
  return { left };
}

/** Кнопка на карточке защиты: 10 Вын, Тел + уровень выше атаки — крит отменён. */
registerChatAction("treeIgnoreBlow", async (message, button, event) => {
  const def = message?.flags?.[SYS]?.defense;
  if (!def?.treeIgnore || !def.critLevel) return ui.notifications.info("Крита по этой карточке нет.");
  if (def.treeIgnoreUsed) return ui.notifications.info("«Игнорировать удар» по этой карточке уже брошен.");
  const actor = resolveActor(def.defender.tokenUuid) ?? resolveActor(def.defender.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Бросает владелец защищающегося или ведущий.");
  const lvl = treeLevel(actor, "Игнорировать удар", ["warrior"]);
  if (!ignoreBlowLeft(actor)) return ui.notifications.warn(`${actor.name}: «Игнорировать удар» на эту партию исчерпан.`);
  const curSta = Number(actor.system.sta?.value ?? 0);
  if ((actor.system.sta?.max ?? 0) > 0 && curSta < 10) {
    return ui.notifications.warn(`Игнорировать удар: нужно 10 Вын, у «${actor.name}» ${curSta}.`);
  }
  const dc = def.attack.total;
  const res = await treeRoll(actor, { title: "Игнорировать удар", subtitle: `Против атаки ${dc}`, parts: abilityParts(actor, "body", "Игнорировать удар", lvl), dc, skipDialog: !!event?.shiftKey,
    intro: "10 Вын. Результат выше проверки атаки — критическое ранение отменено, как если бы атака не была критической." });
  if (!res) return null;
  const staNow = Number(actor.system.sta?.value ?? 0);
  if ((actor.system.sta?.max ?? 0) > 0 && staNow < 10) {
    return ui.notifications.warn(`Игнорировать удар: нужно 10 Вын, у «${actor.name}» ${staNow}.`);
  }
  const left = Math.max(0, ignoreBlowLeft(actor) - 1);
  const lines = [`Потрачено 10 Вын. Осталось на эту партию: ${left}.`];
  if (res.success) lines.push("Критическое ранение отменено.");
  const checkCard = await postTreeCard(actor, res, { lines });
  return asGM("treeIgnoreBlow", { messageId: message.id, checkMessageId: checkCard?.id ?? null, success: !!res.success, total: res.total });
});

/** Ведущий отмечает карточку защиты: попытка сделана, при успехе крит снят (урон считается без него). */
registerGMHandler("treeIgnoreBlow", async ({ messageId, checkMessageId, success, total }, userId) => {
  const message = game.messages.get(messageId);
  const def = message?.flags?.[SYS]?.defense;
  const user = game.users.get(userId);
  if (!def?.treeIgnore || def.treeIgnoreUsed || !user) return;
  const actor = resolveActor(def.defender.tokenUuid) ?? resolveActor(def.defender.actorUuid);
  if (!actor) return;
  if (!user.isGM && !actor.testUserPermission(user, "OWNER")) return;
  const lvl = treeLevel(actor, "Игнорировать удар", ["warrior"]);
  if (!user.isGM && (!lvl || !ignoreBlowLeft(actor))) return;
  const curSta = Number(actor.system.sta?.value ?? 0);
  if (!user.isGM && (actor.system.sta?.max ?? 0) > 0 && curSta < 10) return;

  const checkMsg = checkMessageId
    ? (game.messages.get(checkMessageId) ?? await findRecentMessage(m => m.id === checkMessageId, { tries: 4, delayMs: 80 }))
    : null;
  let verifiedTotal = Number(total);
  if (!user.isGM) {
    if (!checkMsg || checkMsg.author?.id !== userId || checkMsg.flags?.[SYS]?.treeCheckConsumed) return;
    if (Date.now() - (checkMsg.timestamp ?? 0) > 120_000) return;
    if (checkMsg.speaker?.actor && checkMsg.speaker.actor !== actor.id) return;
    const real = verifyTreeCheckRoll(checkMsg);
    if (real === null) return;
    const expectedBase = abilityParts(actor, "body", "Игнорировать удар", lvl).reduce((s, p) => s + (Number(p.value) || 0), 0);
    const luckCap = Math.max(0, Number(actor.system?.luck?.max ?? 10));
    if (Number(checkMsg.flags?.[SYS]?.check?.base) > expectedBase + luckCap + 10) return;
    await checkMsg.setFlag(SYS, "treeCheckConsumed", true).catch(() => {});
    verifiedTotal = real;
  } else if (checkMsg && !checkMsg.flags?.[SYS]?.treeCheckConsumed) {
    const real = verifyTreeCheckRoll(checkMsg);
    await checkMsg.setFlag(SYS, "treeCheckConsumed", true).catch(() => {});
    if (real !== null) verifiedTotal = real;
  }

  if ((actor.system.sta?.max ?? 0) > 0 || curSta >= 10) {
    await actor.update({ "system.sta.value": Math.max(0, curSta - 10) });
  }
  const f = actor.getFlag(SYS, "ignoreBlow");
  await actor.setFlag(SYS, "ignoreBlow", { day: today(), used: (f?.day === today() ? f.used ?? 0 : 0) + 1 });

  const ok = (user.isGM ? !!success : true) && Number.isFinite(verifiedTotal) && verifiedTotal > Number(def.attack.total);
  const patch = { [`flags.${SYS}.defense.treeIgnoreUsed`]: true };
  if (ok) Object.assign(patch, { [`flags.${SYS}.defense.critLevel`]: null, [`flags.${SYS}.defense.critLabel`]: "",
    [`flags.${SYS}.defense.notes`]: [...(def.notes ?? []), `Игнорировать удар (${verifiedTotal}): критическое ранение отменено.`] });
  await message.update(patch);
  const data = foundry.utils.deepClone(message.flags[SYS].defense);
  const content = await renderTemplate("systems/vedmak/templates/chat/defense.hbs", data);
  await message.update({ content });
}, { lockKey: ({ messageId }) => messageId || null });

/* --------------------------------------------- Эффективная хирургия (Медик) */

/** Оставшиеся дни уже вылеченных ранений ×k (резня ×2, хирургия ×½). */
async function rescaleWoundDays(actor, k) {
  const updates = [];
  for (const w of actor.itemTypes?.critWound ?? []) {
    if (w.system.state !== "treated" || w.system.level === "deadly" || !w.system.healingDays) continue;
    updates.push({ _id: w.id, "system.healingDays": Math.max(1, Math.ceil(w.system.healingDays * k)) });
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
}

/** Скорость заживления: «Практическая резня» ×½, «Эффективная хирургия» ×2 (вместе — как обычно). */
export function healRate(actor) {
  const slow = actor?.effects?.some(e => e.active && e.flags?.[SYS]?.slowHealing);
  const fast = actor?.effects?.some(e => e.active && e.flags?.[SYS]?.fastHealing);
  return slow && !fast ? 0.5 : fast && !slow ? 2 : 1;
}

/** Дни заживления вылеченного ранения с учётом скорости: ×½ — вдвое дольше, ×2 — вдвое быстрее. */
export const healDays = (actor, days) => {
  const r = healRate(actor);
  return r === 1 ? days : Math.max(1, Math.ceil(days / r));
};

async function effectiveSurgery({ actor, ab, opts }) {
  const t = firstTarget(actor) ?? actorToken(actor);
  const patient = t?.actor ?? actor;
  const { CRIT_LEVELS } = await import("../config/combat.mjs");
  const wounds = (patient.itemTypes?.critWound ?? []).filter(w => w.system.state !== "treated");
  // СЛ лечения самого тяжёлого невылеченного ранения; без ранений — 15
  const dc = wounds.length ? Math.max(...wounds.map(w => CRIT_LEVELS[w.system.level || "simple"]?.treatDC ?? 12)) : 15;
  const parts = abilityParts(actor, "cra", ab.name, ab.value);
  const res = await treeRoll(actor, { title: ab.name, subtitle: `Пациент: ${patient.name}`, parts, dc, skipDialog: opts.skipDialog,
    intro: "Перед лечением: СЛ — как у Лечащего прикосновения для этого ранения (без ранений — 15). Успех — раны заживают вдвое быстрее; снимает «Практическую резню» и «Калечащую рану» с результатом ниже этой проверки." });
  if (!res) return null;
  const lines = [];
  if (res.success) {
    const crippled = patient.effects.filter(e => e.flags?.[SYS]?.crippled && res.total > (e.flags[SYS].crippled.total ?? 0));
    const butch = patient.effects.filter(e => e.flags?.[SYS]?.slowHealing);
    lines.push(`Раны «${patient.name}» заживают вдвое быстрее.`);
    if (crippled.length) lines.push(`Снимается: ${crippled.map(e => e.name).join(", ")}.`);
    if (butch.length) lines.push("«Практическая резня» снята.");
  }
  return postTreeCard(actor, res, {
    lines,
    buttons: res.success ? [{ action: "treeAct", mode: "apply", label: `Наложить на «${patient.name}»` }] : [],
    tree: res.success ? { key: "surgery", actorUuid: actor.uuid, target: t?.document ? targetInfo(t) : { actorUuid: patient.uuid, tokenUuid: null, name: patient.name }, total: res.total } : null
  });
}

/* ======================================================= Дополнения (PLAN 4.355) */

/** Проверка против параметра цели ×3 (или СЛ) с ценой в Вын; успех — строка и, если надо, эффект на цели. */
const counterCheck = ({ sta = 0, stat = "ref", foeStat = "ref", intro, win, apply = "", onWin = null }) => async ({ actor, ab, opts }) => {
  const t = firstTarget(actor);
  if (!t) return ui.notifications.warn(`${ab.name}: выберите цель.`);
  if (sta && !hasSta(actor, sta, ab.name)) return null;
  const dc = (t.actor.system.stats?.[foeStat]?.effective ?? 0) * 3;
  const res = await treeRoll(actor, { title: ab.name, subtitle: `Против ${t.actor.name}: ${STATS[foeStat].abbr} ×3`,
    parts: abilityParts(actor, ab.stat || stat, ab.name, ab.value), dc, skipDialog: opts.skipDialog, intro });
  if (!res) return null;
  if (sta && !(await spendSta(actor, sta, ab.name))) return null;
  const lines = sta ? [`Потрачено ${sta} Вын.`] : [];
  if (res.success) lines.push(win(actor, t, res));
  if (res.success && onWin) await onWin(actor, t, res);
  const can = res.success && apply;
  return postTreeCard(actor, res, {
    lines,
    buttons: can ? [{ action: "treeAct", mode: "apply", label: `Наложить на «${t.actor.name}»` }] : [],
    tree: can ? { key: apply, actorUuid: actor.uuid, target: targetInfo(t), total: res.total, name: ab.name } : null
  });
};

/** Проверка со СЛ: успех — строка. */
const dcCheck = ({ dc, intro, win }) => async ({ actor, ab, opts }) => {
  const res = await treeRoll(actor, { title: ab.name, subtitle: `СЛ ${dc}`, parts: abilityParts(actor, ab.stat || "int", ab.name, ab.value), dc, skipDialog: opts.skipDialog, intro });
  if (!res) return null;
  return postTreeCard(actor, res, { lines: res.success ? [win(actor, res)] : [] });
};

/* ------------------------------------------------------------- Ярость Варвара */

/** Варвар в ярости. */
export const rageOn = actor => !!actor?.effects?.some(e => e.active && e.flags?.[SYS]?.barbRage);

/** Очки ярости на сегодня: в начале партии — половина уровня «Ярости». */
export function ragePoints(actor) {
  const lvl = treeLevel(actor, "Ярость", ["barbarian"]);
  if (!lvl) return null;
  const max = Math.floor(lvl / 2);
  const f = actor.getFlag(SYS, "rage");
  return { max, points: f?.day === today() ? f.points : max };
}

/** Ярость восполняется (нанёс или получил крит, смертельный удар, пал союзник): +1 очко, не выше половины уровня. */
export async function rageGain(actor, why) {
  const rp = ragePoints(actor);
  if (!rp || rp.points >= rp.max) return null;
  await actor.setFlag(SYS, "rage", { day: today(), points: rp.points + 1 });
  return `${actor.name}: +1 очко ярости (${why}) — ${rp.points + 1}/${rp.max}.`;
}

/** «Ярость» (определяющий навык Варвара): очко ярости — раунд ярости, +2 к урону и 5 временных ПЗ. */
async function enterRage({ actor }) {
  const rp = ragePoints(actor);
  if (!rp?.points) return ui.notifications.warn(`${actor.name}: очков ярости нет (восполняются критами и смертельными ударами).`);
  if (rageOn(actor)) return ui.notifications.info(`${actor.name} уже в ярости.`);
  await actor.setFlag(SYS, "rage", { day: today(), points: rp.points - 1 });
  const fight = inCombat(actor);
  await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: "Ярость", img: "icons/magic/control/fear-fright-monster-red.webp",
    description: "Раунд ярости: +2 ко всем броскам урона, 5 временных ПЗ. Сильнее «Верхний рубящий», «Шквал», «Улучшенный метаболизм».",
    ...(fight ? {} : { duration: roundsAsTime(1) }),
    flags: { [SYS]: { barbRage: true, ...(fight ? { timed: { rounds: 1, key: "barbRage" } } : {}) } }
  }]);
  // Временные ПЗ персонажа — запас адреналина `tempHp`: урон списывает их первыми (apply.mjs)
  await actor.update({ "system.adrenaline.tempHp": Math.max(actor.system.adrenaline?.tempHp ?? 0, 5) });
  return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="vedmak-card"><header class="card-head"><div class="card-ident"><span class="card-name">Ярость</span><span class="card-sub">${esc(actor.name)}</span></div></header><div class="card-body"><p class="card-note">Раунд ярости: +2 к урону, 5 временных ПЗ. Очков ярости осталось: ${rp.points - 1}/${rp.max}.</p></div></div>` });
}

/* ------------------------------------------------------ Бонус к следующей атаке */

/**
 * «Верхний рубящий» Варвара, «Слабое место» Браконьера и Охотника: проверка против параметра цели ×3 — успех кладёт
 * на персонажа эффект, который заберёт следующая атака (`consumeNextAttack` в rollAttack).
 */
const nextAttackFor = ({ sta = 0, foeStat, mod = 0, melee = false, ranged = false, intro, buff }) => async ({ actor, ab, opts }) => {
  const t = firstTarget(actor);
  if (!t) return ui.notifications.warn(`${ab.name}: выберите цель.`);
  if (sta && !hasSta(actor, sta, ab.name)) return null;
  const dc = (t.actor.system.stats?.[foeStat]?.effective ?? 0) * 3;
  const parts = abilityParts(actor, ab.stat || "int", ab.name, ab.value);
  if (mod) parts.push({ label: ab.name, value: mod });
  const res = await treeRoll(actor, { title: ab.name, subtitle: `Против ${t.actor.name}: ${STATS[foeStat].abbr} ×3`, parts, dc, skipDialog: opts.skipDialog, intro });
  if (!res) return null;
  if (sta && !(await spendSta(actor, sta, ab.name))) return null;
  const lines = sta ? [`Потрачено ${sta} Вын.`] : [];
  if (res.success) {
    const b = { ...buff(actor), melee, ranged, target: t.actor.uuid };
    const old = actor.effects.filter(e => e.flags?.[SYS]?.nextAttack).map(e => e.id);
    if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: ab.name, img: "icons/skills/targeting/target-strike-triple-blue.webp",
      description: `Следующая атака${b.melee ? " в ближнем бою" : b.ranged ? " дальнобойным" : ""}: ${b.text ?? `+${b.formula} к урону`}.`,
      flags: { [SYS]: { nextAttack: b } }
    }]);
    lines.push(`Следующая атака: ${b.text ?? `+${b.formula} к урону`}.`);
  }
  return postTreeCard(actor, res, { lines });
};

const weakSpot = nextAttackFor({ foeStat: "dex", ranged: false,
  intro: "1 раунд на поиск слабого места. Успех — следующая прицельная атака с −6: урон ×2 и кровотечение.",
  buff: () => ({ mod: -6, mult: 2, status: "bleeding", aimed: true, label: "Слабое место", text: "прицельно с −6, урон ×2 и кровотечение" }) });

/** Забрать бонус следующей атаки (rollAttack): слагаемые, прибавка урона, множитель, состояние, строка. */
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

/* ------------------------------------------------------------- Варвар: прочее */

const METABOLISM = ["poisoned", "nauseated", "intoxicated", "hallucinating"];

/** «Улучшенный метаболизм»: СЛ 15 (+3 за каждый снятый сегодня, −5 в ярости) — снять отравление, тошноту, опьянение или галлюцинации. */
async function metabolism({ actor, ab, opts }) {
  const has = METABOLISM.filter(s => actor.statuses.has(s));
  if (!has.length) return ui.notifications.info(`${actor.name}: ни отравления, ни тошноты, ни опьянения, ни галлюцинаций.`);
  const f = actor.getFlag(SYS, "metabolism");
  const used = f?.day === today() ? f.used ?? 0 : 0;
  const dc = 15 + used * 3 - (rageOn(actor) ? 5 : 0);
  const name = s => CONFIG.statusEffects.find(x => x.id === s)?.name ?? s;
  const res = await treeRoll(actor, { title: ab.name, subtitle: `СЛ ${dc}: ${name(has[0])}`, parts: abilityParts(actor, ab.stat || "body", ab.name, ab.value), dc, skipDialog: opts.skipDialog,
    intro: "Успех — снять одно из: отравление, тошнота, опьянение, галлюцинации. Каждое снятое за день — СЛ +3; в ярости СЛ −5." });
  if (!res) return null;
  const lines = [];
  if (res.success) {
    await actor.toggleStatusEffect(has[0], { active: false });
    await actor.setFlag(SYS, "metabolism", { day: today(), used: used + 1 });
    lines.push(`${name(has[0])} — снято. Следующее сегодня — СЛ ${dc + 3}.`);
  }
  return postTreeCard(actor, res, { lines });
}

/** «Боевой клич»: против Храбрости каждого врага рядом — его инициатива −1 за каждое очко сверх, до конца раунда. */
async function warCry({ actor, ab, opts }) {
  const foes = foesWithin(actor, 20);
  if (!foes.length) return ui.notifications.warn("Боевой клич: рядом нет врагов.");
  const res = await treeRoll(actor, { title: ab.name, subtitle: "Вступая в бой", parts: abilityParts(actor, ab.stat || "will", ab.name, ab.value), skipDialog: opts.skipDialog,
    intro: "Против Храбрости всех врагов в округе (20 м): у кого Храбрость ниже — инициатива −1 за каждое очко разницы до конца раунда." });
  if (!res) return null;
  const hits = [];
  for (const t of foes) {
    const a = t.actor;
    const parts = buildSkillParts(a, "courage");
    const r = await performCheck({ actor: a, title: "Храбрость", parts, toChat: false });
    const m = res.total - r.total;
    if (m > 0) hits.push({ uuid: t.document.uuid, name: a.name, by: m, courage: r.total });
  }
  const lines = hits.length ? hits.map(h => `${h.name}: Храбрость ${h.courage} — инициатива −${h.by}.`) : ["Никто не дрогнул."];
  const msg = await postTreeCard(actor, res, { lines, tree: hits.length ? { key: "warCry", actorUuid: actor.uuid, hits } : null });
  if (hits.length && game.combat) await asGM("treeApply", { messageId: msg.id });
  return msg;
}

/* --------------------------------------------------------- Ловчий, Наёмник, агент */

/** «Снайперская позиция»: +уровень/2 к дальним атакам с позиции, скрыт, пока Внимание врага не превзойдёт проверку. */
async function sniperNest({ actor, ab, opts }) {
  const res = await treeRoll(actor, { title: ab.name, subtitle: "5 полных раундов на позицию", parts: abilityParts(actor, ab.stat || "int", ab.name, ab.value), skipDialog: opts.skipDialog,
    intro: "Позиция для стрельбы: +уровень/2 к дальним атакам, снайпер скрыт, пока Внимание врага не превзойдёт эту проверку (−3 за каждый выстрел)." });
  if (!res) return null;
  const old = actor.effects.filter(e => e.flags?.[SYS]?.sniperNest).map(e => e.id);
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
  const bonus = Math.floor(ab.value / 2);
  await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: "Снайперская позиция", img: "icons/skills/ranged/target-bullseye-arrow-glowing.webp",
    description: `+${bonus} к дальним атакам с этой позиции; скрыт, пока Внимание врага не превзойдёт ${res.total} (−3 за каждый выстрел). Ушёл с позиции — снимите эффект.`,
    flags: { [SYS]: { sniperNest: { bonus, total: res.total } } }
  }]);
  return postTreeCard(actor, res, { lines: [`+${bonus} к дальним атакам; скрыт, пока Внимание врага не превзойдёт ${res.total}.`] });
}

/** «Избранное оружие»: выбрать до limit оружий (1 + доп. слоты на 10 ур. Проф. трюка и Боевой ясности). */
async function favoredWeapon({ actor, ab }) {
  const limit = Math.max(1, favoredWeaponLimit(actor));
  const weapons = actor.itemTypes?.weapon ?? [];
  if (!weapons.length) {
    ui.notifications.warn(`${ab.name}: у «${actor.name}» нет оружия в снаряжении.`);
    return null;
  }
  const n = Math.floor(ab.value / 2);
  if (limit === 1) {
    const w = await pickMeleeWeapon(actor, ab.name, { any: true });
    if (!w) return null;
    await actor.setFlag(SYS, "favoredWeapon", w.id);
    ui.notifications.info(`${actor.name}: избранное оружие — «${w.name}» (+${n} к урону${n ? `, +${n} к Надёжности — поправьте у оружия` : ""}).`);
    return w;
  }
  const cur = new Set(favoredWeaponIds(actor));
  const rows = weapons.map(w => `<label class="plate"><input type="checkbox" name="favWep" value="${w.id}"${cur.has(w.id) ? " checked" : ""}><span class="plate-text">${esc(w.name)}</span></label>`).join("");
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: `${ab.name} (до ${limit})` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog"],
    position: { width: 420 },
    content: `<div class="vedmak-roll-dialog"><div class="dlg-body"><p class="hint">Выберите до <b>${limit}</b> ед. избранного оружия.</p>${rows}</div></div>`,
    render: (_ev, dlg) => {
      const boxes = [...dlg.element.querySelectorAll('input[name="favWep"]')];
      const sync = () => {
        const checked = boxes.filter(b => b.checked);
        for (const b of boxes) b.disabled = !b.checked && checked.length >= limit;
      };
      for (const b of boxes) b.addEventListener("change", sync);
      sync();
    },
    buttons: [
      {
        action: "ok", label: "Сохранить", default: true,
        callback: (_e, b) => [...b.form.querySelectorAll('input[name="favWep"]:checked')].map(el => el.value).slice(0, limit)
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!Array.isArray(picked) || !picked.length) return null;
  await actor.setFlag(SYS, "favoredWeapon", picked.length === 1 ? picked[0] : picked);
  const names = picked.map(id => actor.items.get(id)?.name).filter(Boolean);
  ui.notifications.info(`${actor.name}: избранное оружие (${names.length}/${limit}) — ${names.map(x => `«${x}»`).join(", ")} (+${n} к урону).`);
  return picked;
}

/** «En Garde»: против Лвк ×3 всех в радиусе ближнего боя — +½ числа отмеченных к атакам до начала следующего хода. */
async function enGarde({ actor, ab, opts }) {
  const foes = foesWithin(actor, Math.max(2, canvas.grid?.distance ?? 2));
  if (!foes.length) return ui.notifications.warn("En Garde: рядом нет противников.");
  const res = await treeRoll(actor, { title: ab.name, subtitle: "Действие перемещения", parts: abilityParts(actor, ab.stat || "int", ab.name, ab.value), skipDialog: opts.skipDialog,
    intro: "Против Лвк ×3 всех в радиусе ближнего боя: штраф «Объединения усилий» не действует, +½ числа отмеченных к атакам до начала следующего хода." });
  if (!res) return null;
  const marked = foes.filter(t => (t.actor.system.stats?.dex?.effective ?? 0) * 3 < res.total);
  const bonus = Math.floor(marked.length / 2);
  const lines = [];
  if (marked.length) {
    const old = actor.effects.filter(e => e.flags?.[SYS]?.enGarde).map(e => e.id);
    if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
    const fight = inCombat(actor);
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: "En Garde", img: "icons/skills/melee/swords-parry-block-blue.webp",
      description: `Отмечены: ${marked.map(t => t.actor.name).join(", ")}. Штраф «Объединения усилий» не действует; +${bonus} к атакам.`,
      ...(fight ? {} : { duration: roundsAsTime(1) }),
      flags: { [SYS]: { enGarde: { bonus, ids: marked.map(t => t.document.uuid) }, ...(fight ? { timed: { rounds: 1, key: "enGarde" } } : {}) } }
    }]);
    lines.push(`Отмечены: ${marked.map(t => esc(t.actor.name)).join(", ")} — «Объединение усилий» не действует${bonus ? `, +${bonus} к атакам` : ""}.`);
  } else lines.push("Никого не удалось отметить.");
  return postTreeCard(actor, res, { lines });
}

/* ------------------------------------------- Особые формы видов атаки и безоружных */

/** «Искусство тяжёлых ударов» Мастера меча: штраф сильной атаки −2 / −1 / 0 на 3 / 6 / 10 уровне (describeSource). */
export function treeAdjustTypes(actor, types) {
  const lvl = treeLevel(actor, "Искусство тяжёлых ударов", ["swordmaster"]);
  if (lvl >= 3 && types.strong) {
    const mod = lvl >= 10 ? 0 : lvl >= 6 ? -1 : -2;
    types.strong = { ...types.strong, mod, hint: `${types.strong.hint ?? ""} Искусство тяжёлых ударов: штраф ${mod || "снят"}.`.trim() };
  }
  return types;
}

/** «Крепче стали» Кулачного бойца: +1d6 к удару рукой и ногой за каждые 2 уровня; с 1-го — урон по ПЗ (смертельный). */
export function treeUnarmed(actor, weapon) {
  const lvl = treeLevel(actor, "Крепче стали", ["fistfighter"]);
  if (!lvl) return weapon;
  const dice = Math.floor(lvl / 2);
  const add = f => (dice && f ? `${f} + ${dice}d6` : f);
  return { ...weapon, punch: add(weapon.punch), kick: add(weapon.kick), nonLethal: false, treeSteelFists: true };
}

/* ------------------------------------- Кнопки на карточке защиты: момент, расчётный выстрел, оцелот, ясность */

/** «Боевая ясность» Наёмника: остаток дневного пула (Воля раз в партию). */
export function combatClarityLeft(actor) {
  if (!treeLevel(actor, "Боевая ясность", ["mercenary-leo"])) return 0;
  const limit = Math.max(0, Number(actor.system?.stats?.will?.total) || 0);
  const f = actor.getFlag?.(SYS, "combatClarity");
  return Math.max(0, limit - (f?.day === today() ? (Number(f.used) || 0) : 0));
}

/** Предложение «Боевой ясности» на карточке проваленной атаки Избранным оружием. */
export function attackClarityOffer(actor, weaponId, roll) {
  if (!actor || !roll?.fumble || !isFavoredWeapon(actor, weaponId)) return null;
  const left = combatClarityLeft(actor);
  return left > 0 ? { left } : null;
}

/** «Сила духа» Варвара: сколько раз уже применена в текущем бою (или за день вне боя). */
export function fortitudeUses(actor) {
  const f = actor?.getFlag?.(SYS, "fortitude");
  if (!f) return 0;
  const combatId = game.combat?.started ? game.combat.id : null;
  if (combatId) return f.combatId === combatId ? (Number(f.used) || 0) : 0;
  return !f.combatId && f.day === today() ? (Number(f.used) || 0) : 0;
}

/** Предложение «Силы духа» на неприменённой карточке смертельного урона по Варвару. */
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

/** Защита велась Избранным оружием (или с Избранным оружием в руках при уклонении/смене позиции). */
function defendedWithFavoredWeapon(defender, r) {
  if (!defender) return false;
  if (r.defenseItemId) return isFavoredWeapon(defender, r.defenseItemId);
  if (r.defense === "dodge" || r.defense === "reposition") {
    return (defender.itemTypes?.weapon ?? []).some(w => isFavoredWeapon(defender, w.id) && isReadyWeapon(defender, w));
  }
  return false;
}

/** Что предложить на карточке защиты (buildOutcome): момент, расчётный выстрел, Реакция оцелота и Боевая ясность. */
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
  // «Реакция оцелота» Мастера меча: после провала немагической активной защиты — повторное уклонение (без петли и не по засаде/беззащитным)
  const isAmbush = Boolean(attack?.config?.situations?.includes?.("ambush"));
  if (r.hit && !attack?.spell && !r.auto && r.defense !== "none" && !isAmbush && !defender?.statuses?.has("unconscious")
    && !r.treeOcelotRebound && treeLevel(defender, "Реакция оцелота", ["swordmaster"])) {
    out.treeOcelot = { dc: (attacker?.system?.stats?.ref?.effective ?? 0) * 3 };
  }
  // «Боевая ясность» Наёмника: при неудачной защите с Избранным оружием — снизить превышение атаки
  if (r.hit && !r.auto && !r.reverted && defendedWithFavoredWeapon(defender, r)) {
    const left = combatClarityLeft(defender);
    if (left > 0) out.treeClarity = { left };
  }
  return out;
}

/** Проверить карточку броска способности (общая защита GM-обработчиков от подделки). */
async function verifyAndConsumeCheck(checkMessageId, actor, user, userId, { stat, abName, lvl, fallbackTotal }) {
  const checkMsg = checkMessageId
    ? (game.messages.get(checkMessageId) ?? await findRecentMessage(m => m.id === checkMessageId, { tries: 4, delayMs: 80 }))
    : null;
  let verifiedTotal = Number(fallbackTotal);
  if (!user.isGM) {
    if (!checkMsg || checkMsg.author?.id !== userId || checkMsg.flags?.[SYS]?.treeCheckConsumed) return null;
    if (Date.now() - (checkMsg.timestamp ?? 0) > 120_000) return null;
    if (checkMsg.speaker?.actor && checkMsg.speaker.actor !== actor.id) return null;
    const real = verifyTreeCheckRoll(checkMsg);
    if (real === null) return null;
    const expectedBase = abilityParts(actor, stat, abName, lvl).reduce((s, p) => s + (Number(p.value) || 0), 0);
    const luckCap = Math.max(0, Number(actor.system?.luck?.max ?? 10));
    if (Number(checkMsg.flags?.[SYS]?.check?.base) > expectedBase + luckCap + 10) return null;
    await checkMsg.setFlag(SYS, "treeCheckConsumed", true).catch(() => {});
    verifiedTotal = real;
  } else if (checkMsg && !checkMsg.flags?.[SYS]?.treeCheckConsumed) {
    const real = verifyTreeCheckRoll(checkMsg);
    await checkMsg.setFlag(SYS, "treeCheckConsumed", true).catch(() => {});
    if (real !== null) verifiedTotal = real;
  }
  return Number.isFinite(verifiedTotal) ? verifiedTotal : null;
}

/** «Реакция оцелота» (Мастер меча): проваленная защита → Реа + уровень против Реа ×3 → новое уклонение. */
registerChatAction("treeOcelot", async (message, button, event) => {
  const def = message?.flags?.[SYS]?.defense;
  if (!def?.treeOcelot || def.treeOcelotUsed || def.reverted) return ui.notifications.info("«Реакция оцелота» по этой карточке уже использована.");
  const actor = resolveActor(def.defender?.tokenUuid) ?? resolveActor(def.defender?.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Бросает владелец защищающегося или ведущий.");
  const lvl = treeLevel(actor, "Реакция оцелота", ["swordmaster"]);
  if (!lvl) return;
  const dc = Number(def.treeOcelot.dc) || 0;
  const res = await treeRoll(actor, {
    title: "Реакция оцелота",
    subtitle: `Против Реа ×3 нападавшего (${dc})`,
    parts: abilityParts(actor, "ref", "Реакция оцелота", lvl),
    dc,
    skipDialog: !!event?.shiftKey,
    intro: "После неудачной защиты. Успех — отменяет провал и даёт немедленную попытку уклониться заново."
  });
  if (!res) return null;
  const checkCard = await postTreeCard(actor, res, {
    lines: res.success ? ["Провал защиты отменён — немедленное повторное уклонение!"] : ["Перестроиться не удалось — попадание остаётся в силе."]
  });
  const ack = await asGM("treeOcelot", { messageId: message.id, checkMessageId: checkCard?.id ?? null, success: !!res.success, total: res.total });
  if (ack?.ok && ack.rebound) {
    let atkMsg = def.attackMessageId ? game.messages.get(def.attackMessageId) : null;
    if (!atkMsg?.flags?.[SYS]?.attack || (!game.user.isGM && !atkMsg.visible)) {
      atkMsg = [...(game.messages ?? [])].reverse().find(
        m => m.flags?.[SYS]?.defensePrompt?.attackMessageId === def.attackMessageId && m.flags?.[SYS]?.attack
      ) ?? atkMsg;
    }
    if (!atkMsg?.flags?.[SYS]?.attack && def.attack) {
      atkMsg = {
        id: def.attackMessageId || message.id,
        isOwner: true,
        flags: { [SYS]: { attack: { ...def.attack, roll: { total: def.attack.total } } } },
        update: async () => {}
      };
    }
    if (atkMsg) {
      const { defend } = await import("./defense.mjs");
      return defend(atkMsg, def.defender, "dodge", { treeOcelotRebound: true, skipDialog: !!event?.shiftKey });
    }
  }
  return ack;
});

registerGMHandler("treeOcelot", async ({ messageId, checkMessageId, success, total }, userId) => {
  const message = game.messages.get(messageId);
  const def = message?.flags?.[SYS]?.defense;
  const user = game.users.get(userId);
  if (!def?.treeOcelot || def.treeOcelotUsed || def.reverted || !user) return { ok: false };
  const actor = resolveActor(def.defender?.tokenUuid) ?? resolveActor(def.defender?.actorUuid);
  if (!actor) return { ok: false };
  if (!user.isGM && !actor.testUserPermission(user, "OWNER")) return { ok: false };
  const lvl = treeLevel(actor, "Реакция оцелота", ["swordmaster"]);
  if (!user.isGM && !lvl) return { ok: false };

  const verifiedTotal = await verifyAndConsumeCheck(checkMessageId, actor, user, userId, {
    stat: "ref", abName: "Реакция оцелота", lvl, fallbackTotal: total
  });
  if (verifiedTotal === null) return { ok: false };

  const dc = Number(def.treeOcelot.dc) || 0;
  const ok = (user.isGM ? !!success : true) && verifiedTotal > dc;
  const patch = { [`flags.${SYS}.defense.treeOcelotUsed`]: true };
  if (ok) {
    Object.assign(patch, {
      [`flags.${SYS}.defense.reverted`]: true,
      [`flags.${SYS}.defense.canDamage`]: false,
      [`flags.${SYS}.defense.canApplyEffects`]: false,
      [`flags.${SYS}.defense.notes`]: [...(def.notes ?? []), `Реакция оцелота (${verifiedTotal} > ${dc}): провал отменён — повторное уклонение.`]
    });
    const atkMsg = def.attackMessageId ? game.messages.get(def.attackMessageId) : null;
    const dk = doneKey(def.defender?.tokenUuid ?? def.defender?.actorUuid);
    if (atkMsg && dk && atkMsg.flags?.[SYS]?.defended?.[dk] === message.id) {
      await atkMsg.update({ [`flags.${SYS}.defended.${dk}`]: _del }).catch(() => {});
    }
    if (def.attackMessageId && dk) {
      for (const m of game.messages ?? []) {
        if (m.flags?.[SYS]?.defensePrompt?.attackMessageId === def.attackMessageId && m.flags?.[SYS]?.defended?.[dk] === message.id) {
          await m.update({ [`flags.${SYS}.defended.${dk}`]: _del }).catch(() => {});
        }
      }
    }
    if (typeof def.attackMessageId === "string" && def.attackMessageId.includes(":sw:")) {
      const [parentId, rowIdxRaw] = def.attackMessageId.split(":sw:");
      const swMsg = game.messages.get(parentId);
      if (swMsg?.flags?.[SYS]?.swarmDefended?.[rowIdxRaw] === message.id) {
        await swMsg.update({ [`flags.${SYS}.swarmDefended.${rowIdxRaw}`]: _del }).catch(() => {});
      }
    }
  } else {
    patch[`flags.${SYS}.defense.notes`] = [...(def.notes ?? []), `Реакция оцелота (${verifiedTotal} vs ${dc}): провал.`];
  }
  await message.update(patch);
  const data = foundry.utils.deepClone(message.flags[SYS].defense);
  const content = await renderTemplate("systems/vedmak/templates/chat/defense.hbs", data);
  await message.update({ content });
  return { ok: true, rebound: ok };
}, { lockKey: ({ messageId }) => (messageId ? `ocelot:${messageId}` : null) });

/** «Сила духа» (Варвар): выдержать смертельный урон и крит за счёт ½ (¼ в Ярости) текущей Вын. */
registerChatAction("treeFortitude", async (message, button, event) => {
  const dmg = message?.flags?.[SYS]?.damage;
  if (!dmg || dmg.applied || dmg.reverted || !dmg.treeFortitude || dmg.treeFortitudeUsed) {
    return ui.notifications.info("«Сила духа» по этой карточке недоступна или уже использована.");
  }
  const actor = resolveActor(dmg.target?.tokenUuid) ?? resolveActor(dmg.target?.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Бросает владелец цели или ведущий.");
  const lvl = treeLevel(actor, "Сила духа", ["barbarian"]);
  if (!lvl) return;
  const uses = fortitudeUses(actor);
  const dc = 10 + Math.floor(Number(dmg.final) || 0) + 2 * uses;
  const rage = rageOn(actor);
  const res = await treeRoll(actor, {
    title: "Сила духа",
    subtitle: `Урон ${dmg.final} · СЛ ${dc}`,
    parts: abilityParts(actor, "body", "Сила духа", lvl),
    dc,
    skipDialog: !!event?.shiftKey,
    intro: `Успех — удар и критическое ранение полностью выдержаны за счёт ${rage ? "¼" : "½"} текущей Вын (каждое повторное применение: СЛ +2).`
  });
  if (!res) return null;
  const checkCard = await postTreeCard(actor, res, {
    lines: [res.success ? "Удар полностью выдержан: ПЗ и критическое ранение не получены!" : "Выдержать удар не удалось — урон применяется как обычно."]
  });
  return asGM("treeFortitude", { messageId: message.id, checkMessageId: checkCard?.id ?? null, success: !!res.success, total: res.total });
});

registerGMHandler("treeFortitude", async ({ messageId, checkMessageId, success, total }, userId) => {
  const message = game.messages.get(messageId);
  const dmg = message?.flags?.[SYS]?.damage;
  const user = game.users.get(userId);
  if (!dmg || dmg.applied || dmg.reverted || !dmg.treeFortitude || dmg.treeFortitudeUsed || !user) return { ok: false };
  const actor = resolveActor(dmg.target?.tokenUuid) ?? resolveActor(dmg.target?.actorUuid);
  if (!actor) return { ok: false };
  if (!user.isGM && !actor.testUserPermission(user, "OWNER")) return { ok: false };
  const lvl = treeLevel(actor, "Сила духа", ["barbarian"]);
  if (!user.isGM && !lvl) return { ok: false };

  const verifiedTotal = await verifyAndConsumeCheck(checkMessageId, actor, user, userId, {
    stat: "body", abName: "Сила духа", lvl, fallbackTotal: total
  });
  if (verifiedTotal === null) return { ok: false };

  const uses = fortitudeUses(actor);
  const dc = 10 + Math.floor(Number(dmg.final) || 0) + 2 * uses;
  const ok = (user.isGM ? !!success : true) && verifiedTotal > dc;
  if (ok) {
    const staBefore = Number(actor.system.sta?.value ?? 0);
    const staFrac = rageOn(actor) ? 0.25 : 0.5;
    const staCost = Math.floor(staBefore * staFrac);
    const staAfter = Math.max(0, staBefore - staCost);
    const fortitudeBefore = foundry.utils.deepClone(actor.getFlag(SYS, "fortitude") ?? null);
    let staUpdated = false;
    let flagUpdated = false;
    try {
      await actor.update({ "system.sta.value": staAfter }, { vedmakNoSirenHeal: true });
      staUpdated = true;
      await actor.setFlag(SYS, "fortitude", {
        day: today(),
        combatId: game.combat?.started ? game.combat.id : null,
        used: uses + 1
      });
      flagUpdated = true;
      const report = {
        lines: [
          `Сила духа (${verifiedTotal} > СЛ ${dc}): удар полностью выдержан — ПЗ и критическое ранение не получены. Потрачено ${staCost} Вын (${staBefore} → ${staAfter}).`
        ]
      };
      const undo = {
        hp: actor.system.hp.value,
        sta: staBefore,
        shield: actor.system.shield?.value ?? 0,
        removedShieldEffects: [],
        adrenalineTemp: actor.type === "character" ? (actor.system.adrenaline?.tempHp ?? 0) : null,
        deathPenalty: actor.system.deathSaves?.penalty ?? 0,
        monsterArmor: actor.type === "monster" ? (actor.system.armor ?? 0) : null,
        armorDeltas: [],
        createdCritIds: [],
        createdEffectIds: [],
        wasDead: actor.statuses.has("dead"),
        markedDead: false,
        wasDisoriented: actor.statuses.has("disoriented"),
        wasFallen: Boolean(actor.getFlag(SYS, "fallen")),
        wasFortitude: true,
        fortitudeBefore,
        droppedInvisibility: false,
        coatSpent: null,
        attackerUuid: dmg.attacker?.tokenUuid ?? dmg.attacker?.actorUuid ?? null,
        attackerAdrenaline: null,
        critAdrenGained: 0,
        rejuvStaGained: 0,
        extraAdren: Number(dmg.extraAdren) || 0,
        extraAdrenSta: Number(dmg.extraAdrenSta) || 0
      };
      const nextData = { ...foundry.utils.deepClone(dmg), applied: true, reverted: false, treeFortitudeUsed: true, report };
      const content = await renderTemplate("systems/vedmak/templates/chat/damage.hbs", nextData);
      await message.update({
        content,
        [`flags.${SYS}.damage.applied`]: true,
        [`flags.${SYS}.damage.reverted`]: false,
        [`flags.${SYS}.damage.treeFortitudeUsed`]: true,
        [`flags.${SYS}.damage.report`]: report,
        [`flags.${SYS}.damage.undo`]: undo
      });
      return { ok: true, negated: true };
    } catch (err) {
      const rollback = {};
      if (staUpdated) rollback["system.sta.value"] = staBefore;
      if (flagUpdated) rollback[`flags.${SYS}.fortitude`] = fortitudeBefore ?? _del;
      if (Object.keys(rollback).length) {
        await actor.update(rollback, { vedmakNoSirenHeal: true, vedmakUndoDamage: true, vedmakNoHealGlyph: true }).catch(() => {});
      }
      throw err;
    }
  }
  const notes = [...(dmg.notes ?? []), `Сила духа (${verifiedTotal} vs СЛ ${dc}): не удалось выдержать удар.`];
  const nextData = { ...foundry.utils.deepClone(dmg), treeFortitudeUsed: true, notes };
  const content = await renderTemplate("systems/vedmak/templates/chat/damage.hbs", nextData);
  await message.update({
    content,
    [`flags.${SYS}.damage.treeFortitudeUsed`]: true,
    [`flags.${SYS}.damage.notes`]: notes
  });
  return { ok: true, negated: false };
}, { lockKey: ({ messageId }) => (messageId ? `fortitude:${messageId}` : null) });

/** «Боевая ясность» (Наёмник): на карточке защиты (снизить превышение) или проваленной атаки (смягчить провал). */
registerChatAction("treeClarity", async (message, button, event) => {
  const def = message?.flags?.[SYS]?.defense;
  const atk = !def ? message?.flags?.[SYS]?.attack : null;
  const mode = def ? "defense" : (atk ? "attack" : null);
  if (!mode) return;
  const data = mode === "defense" ? def : atk;
  if (!data.treeClarity || data.treeClarityUsed) return ui.notifications.info("«Боевая ясность» по этой карточке уже использована.");
  const who = mode === "defense" ? def.defender : atk.attacker;
  const actor = resolveActor(who?.tokenUuid) ?? resolveActor(who?.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Бросает владелец персонажа или ведущий.");
  const lvl = treeLevel(actor, "Боевая ясность", ["mercenary-leo"]);
  if (!lvl || !combatClarityLeft(actor)) return ui.notifications.warn(`${actor.name}: запас «Боевой ясности» на эту партию исчерпан.`);

  const res = await treeRoll(actor, {
    title: "Боевая ясность",
    subtitle: mode === "defense" ? "СЛ 16 · снизить превышение атаки" : "СЛ 16 · смягчить провал атаки",
    parts: abilityParts(actor, "will", "Боевая ясность", lvl),
    dc: 16,
    skipDialog: !!event?.shiftKey,
    intro: mode === "defense"
      ? "Воля + уровень (СЛ 16): превышение атаки уменьшается на (итог − 16), что может ослабить крит или отвести попадание."
      : "Воля + уровень (СЛ 16): тяжесть провала атаки уменьшается на (итог − 16)."
  });
  if (!res) return null;
  const reduction = Math.max(0, res.total - 16);
  const leftAfter = Math.max(0, combatClarityLeft(actor) - 1);
  const lines = [
    reduction > 0
      ? (mode === "defense" ? `Превышение атаки снижено на ${reduction}.` : `Тяжесть провала снижена на ${reduction}.`)
      : "Итог не превышает 16 — без снижения.",
    `Осталось использований на эту партию: ${leftAfter}.`
  ];
  const checkCard = await postTreeCard(actor, res, { lines });
  return asGM("treeClarity", { messageId: message.id, checkMessageId: checkCard?.id ?? null, mode, total: res.total });
});

registerGMHandler("treeClarity", async ({ messageId, checkMessageId, mode, total }, userId) => {
  const message = game.messages.get(messageId);
  const user = game.users.get(userId);
  if (!message || !user || !["defense", "attack"].includes(mode)) return { ok: false };
  const def = mode === "defense" ? message.flags?.[SYS]?.defense : null;
  const atk = mode === "attack" ? message.flags?.[SYS]?.attack : null;
  const srcData = def ?? atk;
  if (!srcData?.treeClarity || srcData.treeClarityUsed) return { ok: false };
  const who = mode === "defense" ? def.defender : atk.attacker;
  const actor = resolveActor(who?.tokenUuid) ?? resolveActor(who?.actorUuid);
  if (!actor) return { ok: false };
  if (!user.isGM && !actor.testUserPermission(user, "OWNER")) return { ok: false };
  const lvl = treeLevel(actor, "Боевая ясность", ["mercenary-leo"]);
  if (!user.isGM && (!lvl || !combatClarityLeft(actor))) return { ok: false };

  const verifiedTotal = await verifyAndConsumeCheck(checkMessageId, actor, user, userId, {
    stat: "will", abName: "Боевая ясность", lvl, fallbackTotal: total
  });
  if (verifiedTotal === null) return { ok: false };

  const f = actor.getFlag(SYS, "combatClarity");
  await actor.setFlag(SYS, "combatClarity", { day: today(), used: (f?.day === today() ? (Number(f.used) || 0) : 0) + 1 });
  const reduction = Math.max(0, Math.floor(verifiedTotal) - 16);

  if (mode === "defense") {
    const [{ CRIT_LEVELS, critLevelFor }, { schoolPerkOutcome }] = await Promise.all([
      import("../config/combat.mjs"),
      import("./school-perks.mjs")
    ]);
    const newMargin = Number(def.margin) - reduction;
    const newTotal = Number(def.total ?? 0) + reduction;
    const newHit = def.defense === "dispel" ? newMargin >= 0 : newMargin > 0;
    const newDamageOnBlock = !newHit && def.defense === "brawlBlock" && !def.attack?.noDamage && !def.attack?.weapon?.unarmed;
    const newFixedLocation = newDamageOnBlock
      ? (["rightArm", "leftArm"].includes(def.fixedLocation) ? def.fixedLocation : (Math.random() < 0.5 ? "rightArm" : "leftArm"))
      : (def.attack?.fixedLocation || "");
    const critAllowed = !def.attack?.spell || def.attack?.spell?.canCrit;
    const afterHit = newHit ? (def.attack?.weapon?.ammo?.afterHit ?? 0) : 0;
    let newCritLevel = newHit && critAllowed && !def.auto && !def.attack?.noDamage && !newDamageOnBlock
      ? critLevelFor(newMargin + afterHit) : null;
    const attackForPerk = def.attack?.source
      ? def.attack
      : { ...def.attack, source: def.attack?.weapon?.id ? { kind: "weapon", itemId: def.attack.weapon.id } : null };
    const perk = schoolPerkOutcome({
      attack: attackForPerk, defender: def.defender, hit: newHit, critLevel: newCritLevel, margin: newMargin,
      defense: def.defense, defenseItemId: def.defenseItemId ?? null, damageOnBlock: newDamageOnBlock
    });
    newCritLevel = newDamageOnBlock ? null : perk.critLevel;
    const newCritLabel = newCritLevel ? CRIT_LEVELS[newCritLevel].label : "";
    const newCanDamage = (newHit || newDamageOnBlock) && !def.attack?.noDamage;
    const newCanApplyEffects = newHit && !!def.attack?.spell && def.attack?.noDamage
      && !!(def.attack.spell.statuses?.length || def.attack.spell.regen || def.attack.spell.hex || def.attack.spell.buff);
    const note = reduction > 0
      ? `Боевая ясность (${verifiedTotal}): превышение атаки снижено на ${reduction}${!newHit ? (newDamageOnBlock ? " — удар принят на руку!" : " — попадание отменено!") : newCritLevel !== def.critLevel ? ` (крит: ${newCritLabel || "снят"})` : ""}.`
      : `Боевая ясность (${verifiedTotal}): итог не выше 16.`;
    const extraNotes = [...(def.notes ?? []), note];
    if (newDamageOnBlock && !def.damageOnBlock) extraNotes.push("Удар принят на руку: урон по подставленной конечности, броня работает.");
    const patch = {
      [`flags.${SYS}.defense.treeClarityUsed`]: true,
      [`flags.${SYS}.defense.margin`]: newMargin,
      [`flags.${SYS}.defense.total`]: newTotal,
      [`flags.${SYS}.defense.hit`]: newHit,
      [`flags.${SYS}.defense.damageOnBlock`]: newDamageOnBlock,
      [`flags.${SYS}.defense.fixedLocation`]: newFixedLocation,
      [`flags.${SYS}.defense.critLevel`]: newCritLevel,
      [`flags.${SYS}.defense.critLabel`]: newCritLabel,
      [`flags.${SYS}.defense.canDamage`]: newCanDamage,
      [`flags.${SYS}.defense.canApplyEffects`]: newCanApplyEffects,
      [`flags.${SYS}.defense.schoolPerk`]: perk.offer,
      [`flags.${SYS}.defense.treeCripple`]: crippleOutcome(def.attack, newHit, newMargin),
      [`flags.${SYS}.defense.treeIgnore`]: newDamageOnBlock ? null : (def.treeIgnoreUsed ? def.treeIgnore : ignoreBlowOffer(def.defender, newCritLevel)),
      [`flags.${SYS}.defense.hitStatusLabel`]: newHit ? (def.hitStatusLabel ?? "") : "",
      [`flags.${SYS}.defense.showHitText`]: newHit && !!def.attack?.hitText,
      [`flags.${SYS}.defense.stunSave`]: newHit && def.attack?.stunSaveMod !== null && def.attack?.stunSaveMod !== undefined && !!def.attack?.noDamage,
      [`flags.${SYS}.defense.notes`]: extraNotes
    };
    await message.update(patch);
    const data = foundry.utils.deepClone(message.flags[SYS].defense);
    const content = await renderTemplate("systems/vedmak/templates/chat/defense.hbs", data);
    await message.update({ content });
    return { ok: true, reduction, hit: newHit };
  }

  // mode === "attack": смягчение провала атаки Избранным оружием
  const { fumbleText, fumbleEffect } = await import("../config/combat.mjs");
  const oldVal = Number(atk.fumble?.value ?? atk.roll?.fumbleValue ?? 0);
  const newVal = Math.max(0, oldVal - reduction);
  const fKind = atk.fumble?.kind || (atk.isRanged ? "ranged" : "melee");
  const nextFumbleText = newVal > 0 ? fumbleText(fKind, newVal) : "";
  const nextFumbleAuto = !!(newVal > 0 && fumbleEffect(fKind, newVal));
  const nextFumble = newVal > 0 ? { ...(atk.fumble ?? { kind: fKind }), value: newVal } : null;
  const rollBase = Number(atk.roll?.base);
  const nextTotal = Number.isFinite(rollBase) ? Math.max(Math.min(rollBase, 0), rollBase - newVal) : atk.roll?.total;
  const note = reduction > 0
    ? (newVal === 0
      ? `Боевая ясность (${verifiedTotal}): провал полностью погашен (${oldVal} → 0)!`
      : `Боевая ясность (${verifiedTotal}): тяжесть провала снижена (${oldVal} → ${newVal}).`)
    : `Боевая ясность (${verifiedTotal}): итог не выше 16.`;
  const patch = {
    [`flags.${SYS}.attack.treeClarityUsed`]: true,
    [`flags.${SYS}.attack.fumbleText`]: nextFumbleText,
    [`flags.${SYS}.attack.fumbleLabel`]: newVal > 0 ? (atk.fumbleLabel ?? "") : "",
    [`flags.${SYS}.attack.fumbleAuto`]: nextFumbleAuto,
    [`flags.${SYS}.attack.fumble`]: nextFumble,
    [`flags.${SYS}.attack.roll.fumble`]: newVal > 0,
    [`flags.${SYS}.attack.roll.fumbleValue`]: newVal,
    [`flags.${SYS}.attack.roll.fumbleDice`]: newVal > 0 ? (atk.roll?.fumbleDice ?? []) : [],
    ...(Number.isFinite(nextTotal) ? { [`flags.${SYS}.attack.roll.total`]: nextTotal } : {}),
    [`flags.${SYS}.attack.notes`]: [...(atk.notes ?? []), note]
  };
  await message.update(patch);
  if (Number.isFinite(nextTotal)) {
    for (const m of game.messages ?? []) {
      if (m.flags?.[SYS]?.defensePrompt?.attackMessageId === message.id && m.flags?.[SYS]?.attack) {
        await m.update({ [`flags.${SYS}.attack.roll.total`]: nextTotal }).catch(() => {});
      }
    }
  }
  const data = foundry.utils.deepClone(message.flags[SYS].attack);
  const content = await renderTemplate("systems/vedmak/templates/chat/attack.hbs", { ...data, hasTargets: (data.targets?.length ?? 0) > 0 });
  await message.update({ content });
  return { ok: true, reduction, fumbleValue: newVal };
}, { lockKey: ({ messageId }) => (messageId ? `clarity:${messageId}` : null) });

/* ------------------------------------------- Дикие инстинкты, Жидкое мужество, Ловушка следопыта */

/** «Дикие инстинкты» (Варвар, с листа): сопротивление немагическим воздействиям на разум и эмоции (в Ярости — 2 броска). */
async function wildInstinctsCheck({ actor, ab, opts }) {
  const baseParts = abilityParts(actor, ab.stat || "will", ab.name, ab.value);
  const raging = rageOn(actor);
  const choice = await askCheck({
    actor,
    title: ab.name,
    parts: baseParts,
    dc: 16,
    skipDialog: opts.skipDialog,
    editDc: true,
    intro: `Сопротивление воздействию на разум или эмоции (Воля + ${ab.value}).${raging ? " Ярость активна: бросается дважды — берётся лучший итог." : " В Ярости бросается дважды (берётся лучший итог)."}`
  });
  if (!choice) return null;
  const parts = [...baseParts];
  if (choice.mod) parts.push({ label: "Модификатор", value: choice.mod });
  const dc = choice.dc ?? 16;
  const luck = choice.luck ?? 0;
  let res;
  const lines = [];
  if (raging) {
    const r1 = await performCheck({ actor, title: ab.name, subtitle: `СЛ ${dc} · Ярость`, parts, dc, luck, messageMode: choice.messageMode, toChat: false });
    const parts2 = luck ? [...parts, { label: "Удача", value: luck }] : parts;
    const r2 = await performCheck({ actor, title: ab.name, subtitle: `СЛ ${dc} · Ярость`, parts: parts2, dc, luck: 0, messageMode: choice.messageMode, toChat: false });
    res = r2.total > r1.total ? r2 : r1;
    res.rolls = [...(r1.rolls ?? []), ...(r2.rolls ?? [])];
    lines.push(`Ярость: два броска (${r1.total} и ${r2.total}), взят лучший — ${res.total}.`);
  } else {
    res = await performCheck({ actor, title: ab.name, subtitle: `СЛ ${dc}`, parts, dc, luck, messageMode: choice.messageMode, toChat: false });
  }
  res.messageMode = choice.messageMode;
  if (res.success) lines.push("Воздействие на разум или эмоции преодолено.");
  return postTreeCard(actor, res, { lines });
}

/** «Жидкое мужество» (Кулачный боец): требует «Опьянение», СЛ 15 → +2 Реа, +2 Лвк и +уровень к Храбрости, пока пьян. */
async function liquidCourage({ actor, ab, opts }) {
  if (!actor.statuses?.has("intoxicated")) {
    ui.notifications.warn(`${ab.name}: персонаж должен находиться в состоянии «Опьянение».`);
    return null;
  }
  const res = await treeRoll(actor, {
    title: ab.name,
    subtitle: "СЛ 15 · в состоянии опьянения",
    parts: abilityParts(actor, ab.stat || "will", ab.name, ab.value),
    dc: 15,
    skipDialog: opts.skipDialog,
    intro: `Требуется «Опьянение». Успех (СЛ 15): нейтрализует штрафы опьянения (+2 Реа, +2 Лвк) и даёт +${ab.value} к Храбрости, пока длится опьянение.`
  });
  if (!res) return null;
  const lines = [];
  if (res.success) {
    const old = actor.effects.filter(e => e.flags?.[SYS]?.treeLiquidCourage).map(e => e.id);
    if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: "Жидкое мужество",
      img: "icons/consumables/drinks/alcohol-beer-mug-yellow.webp",
      description: `Нейтрализует штрафы опьянения (+2 Реа, +2 Лвк) и даёт +${ab.value} к Храбрости, пока действует опьянение.`,
      system: {
        changes: [
          { key: "system.stats.ref.mod", type: "add", value: "2", phase: "initial" },
          { key: "system.stats.dex.mod", type: "add", value: "2", phase: "initial" },
          { key: "system.skills.courage.mod", type: "add", value: String(ab.value), phase: "initial" }
        ]
      },
      flags: { [SYS]: { treeLiquidCourage: true } }
    }]);
    lines.push(`+2 к Реа и Лвк (снимает штраф опьянения) и +${ab.value} к Храбрости, пока длится опьянение.`);
  }
  return postTreeCard(actor, res, { lines });
}

// Снятие «Жидкого мужества» при окончании состояния «Опьянение»
if (!globalThis.__vedmakLiquidCourageHook) {
  globalThis.__vedmakLiquidCourageHook = true;
  Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
    if (userId !== game.user?.id) return;
    const actor = effect.parent;
    if (actor?.documentName !== "Actor") return;
    if (!effect.statuses?.has("intoxicated") || actor.statuses?.has("intoxicated")) return;
    const ids = actor.effects.filter(e => e.flags?.[SYS]?.treeLiquidCourage).map(e => e.id);
    if (ids.length) actor.deleteEmbeddedDocuments("ActiveEffect", ids).catch(err => console.warn("vedmak | Жидкое мужество", err));
  });
}

const RANGER_TRAPS = {
  entangle:  { label: "Опутывающая ловушка",      dc: 14, status: "immobilized", desc: "Цель обездвижена до освобождения (Атлетика / Ловкость)." },
  disarm:    { label: "Обезоруживающая ловушка",  dc: 18, disarm: true,          desc: "Выбивает оружие из рук цели." },
  blind:     { label: "Ослепляющая ловушка",      dc: 16, status: "blind",       desc: "Цель ослеплена." },
  trip:      { label: "Подсекающая ловушка",      dc: 14, status: "prone",       desc: "Цель сбита с ног." },
  bleed:     { label: "Кровопускающая ловушка",   dc: 18, status: "bleeding",    desc: "У цели открывается кровотечение." },
  disorient: { label: "Дезориентирующая ловушка", dc: 16, status: "disoriented", desc: "Цель дезориентирована." }
};

/** «Ловушка следопыта» (Браконьер / Охотник): выбор из 6 ловушек, Рем + уровень против СЛ, растяжка 2 м на сцене. */
async function rangerTrap({ actor, ab, opts }) {
  let kind = opts?.trapKind && RANGER_TRAPS[opts.trapKind] ? opts.trapKind : null;
  if (!kind && !opts.skipDialog) {
    const options = Object.entries(RANGER_TRAPS)
      .map(([k, t]) => `<option value="${k}">${esc(t.label)} (СЛ ${t.dc}) — ${esc(t.desc)}</option>`)
      .join("");
    const picked = await foundry.applications.api.DialogV2.wait({
      window: { title: ab.name },
      classes: ["vedmak", "vedmak-dialog", "check-dialog"],
      position: { width: 480 },
      content: `<div class="vedmak-roll-dialog"><div class="dlg-body"><label class="dlg-row"><span class="cap">Вид ловушки</span><select name="kind">${options}</select></label><p class="hint">Устанавливает растяжку 2 м на сцене. Предыдущая ловушка этого следопыта снимается. СЛ обнаружения равна итогу проверки.</p></div></div>`,
      buttons: [
        { action: "ok", label: "Установить", default: true, callback: (_e, b) => b.form.elements.kind.value },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel" || !RANGER_TRAPS[picked]) return null;
    kind = picked;
  }
  kind ??= "entangle";
  const trap = RANGER_TRAPS[kind];
  const res = await treeRoll(actor, {
    title: `${ab.name}: ${trap.label}`,
    subtitle: `СЛ ${trap.dc}`,
    parts: abilityParts(actor, ab.stat || "cra", ab.name, ab.value),
    dc: trap.dc,
    skipDialog: opts.skipDialog,
    intro: `${trap.desc} Успех — на сцене ставится 2-метровая растяжка; СЛ обнаружения равна итогу проверки.`
  });
  if (!res) return null;
  const lines = [];
  let region = null;
  if (res.success) {
    const { zonesAvailable, placeZone, createZone, autoZoneShape, removeZones, zonesOf, ZONE_COLORS } = await import("./zones.mjs");
    if (canvas?.scene) {
      const prior = zonesOf(canvas.scene).filter(r => r.flags?.[SYS]?.zone?.rangerTrap === actor.uuid);
      if (prior.length) await removeZones(prior);
    }
    if (zonesAvailable()) {
      let shape = null;
      let levelId = null;
      if (opts.skipDialog) {
        shape = autoZoneShape({ type: "circle", size: 2 }, actorToken(actor), null);
      } else {
        const placed = await placeZone({ type: "circle", size: 2 }, { name: trap.label, color: ZONE_COLORS.trap });
        if (placed && !placed.cancelled && placed.shape) {
          shape = placed.shape;
          levelId = placed.levelId ?? null;
        }
      }
      if (shape) {
        region = await createZone(shape, {
          name: trap.label,
          color: ZONE_COLORS.trap,
          actor,
          itemName: ab.name,
          duration: null,
          levelId,
          extra: {
            rangerTrap: actor.uuid,
            rangerTrapData: { kind, label: trap.label, detectDc: res.total, triggered: false }
          }
        });
      }
    }
    lines.push(`${trap.label} установлена${region ? " на сцене (растяжка 2 м)" : ""}. СЛ обнаружения: ${res.total}. ${trap.desc}`);
  }
  return postTreeCard(actor, res, {
    lines,
    buttons: res.success ? [{ action: "treeTrapTrigger", label: "Сработать по цели" }] : [],
    tree: res.success ? {
      key: "rangerTrap",
      actorUuid: actor.uuid,
      sceneId: region?.parent?.id ?? canvas?.scene?.id ?? null,
      regionId: region?.id ?? null,
      kind,
      label: trap.label,
      detectDc: res.total
    } : null
  });
}

/** Срабатывание «Ловушки следопыта» с карточки установки или с карточки-подсказки входа в зону. */
registerChatAction("treeTrapTrigger", async message => {
  const prompt = message?.flags?.[SYS]?.treeTrapPrompt ?? null;
  const tree = message?.flags?.[SYS]?.tree?.key === "rangerTrap" ? message.flags[SYS].tree : null;
  const src = prompt ?? tree;
  if (!src) return;
  if (message.flags?.[SYS]?.treeTrapUsed) return ui.notifications.info("Ловушка уже сработала.");
  const setter = resolveActor(src.actorUuid);
  if (!game.user.isGM && !setter?.isOwner) return ui.notifications.warn("Ловушку активирует владелец следопыта или ведущий.");
  let targetUuid = prompt?.targetTokenUuid ?? prompt?.targetActorUuid ?? null;
  if (!targetUuid) {
    const t = firstTarget(setter);
    targetUuid = t?.document?.uuid ?? t?.actor?.uuid ?? null;
  }
  if (!targetUuid) return ui.notifications.warn("Выберите цель (токен), в которую сработала ловушка.");
  return asGM("treeTrapTrigger", {
    messageId: message.id,
    sceneId: src.sceneId ?? canvas?.scene?.id ?? null,
    regionId: src.regionId ?? null,
    targetUuid
  });
});

registerGMHandler("treeTrapTrigger", async ({ messageId, sceneId, regionId, targetUuid }, userId) => {
  const message = game.messages.get(messageId)
    ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
  const user = game.users.get(userId);
  if (!message || !user || message.flags?.[SYS]?.treeTrapUsed) return { ok: false };
  const prompt = message.flags?.[SYS]?.treeTrapPrompt ?? null;
  const tree = message.flags?.[SYS]?.tree?.key === "rangerTrap" ? message.flags[SYS].tree : null;
  const src = prompt ?? tree;
  if (!src) return { ok: false };
  const setter = resolveActor(src.actorUuid);
  if (!user.isGM && !userOwnsAny(userId, setter)) return { ok: false };
  const trap = RANGER_TRAPS[src.kind];
  if (!trap) return { ok: false };

  const target = resolveActor(targetUuid);
  if (!target) return { ok: false };
  if (!user.isGM && !actorVisibleOnScene(target)) return { ok: false };

  const scene = (sceneId ? game.scenes.get(sceneId) : null) ?? canvas?.scene ?? null;
  const region = regionId && scene ? scene.regions?.get(regionId) : null;
  if (region?.flags?.[SYS]?.zone?.rangerTrapData?.triggered) return { ok: false };

  let outcomeLine = "";
  if (trap.status) {
    const { immuneStatuses } = await import("../crafting/alchemy-triggers.mjs");
    if (immuneStatuses(target).has(trap.status)) {
      outcomeLine = `${target.name} невосприимчив к эффекту ловушки.`;
    } else {
      if (!target.statuses?.has(trap.status)) await target.toggleStatusEffect(trap.status, { active: true });
      const stName = CONFIG.statusEffects.find(s => s.id === trap.status)?.name ?? trap.status;
      outcomeLine = `${target.name} получает состояние «${stName}» (${trap.desc})`;
    }
  } else if (trap.disarm) {
    const wep = (target.itemTypes?.weapon ?? []).find(w => w.system?.equipped && w.system?.category !== "natural");
    if (wep) {
      await wep.update({ "system.equipped": false });
      outcomeLine = `Из рук «${target.name}» выбито оружие «${wep.name}»!`;
    } else {
      outcomeLine = `У «${target.name}» нет оружия в руках.`;
    }
  }

  await message.setFlag(SYS, "treeTrapUsed", true).catch(() => {});
  if (region) {
    await region.update({ [`flags.${SYS}.zone.rangerTrapData.triggered`]: true }).catch(() => {});
    const { removeZones } = await import("./zones.mjs");
    await removeZones([region]).catch(() => {});
  }
  await ChatMessage.create({
    speaker: setter ? ChatMessage.getSpeaker({ actor: setter }) : ChatMessage.getSpeaker(),
    content: `<div class="vedmak-card"><header class="card-head"><img src="icons/environment/traps/trap-jaw-steel.webp" alt="" loading="lazy" decoding="async"><div class="card-ident"><span class="card-name">${esc(trap.label)}</span><span class="card-sub">Сработала по «${esc(target.name)}»</span></div></header><div class="card-body"><p class="note">${esc(outcomeLine)}</p></div></div>`
  });
  return { ok: true, outcomeLine };
}, { lockKey: ({ regionId, messageId }) => regionId || messageId || null });

registerChatAction("treeMoment", async (message, button, event) => {
  const def = message?.flags?.[SYS]?.defense;
  if (!def?.treeMoment || def.treeMomentUsed) return ui.notifications.info("Уже использовано.");
  const actor = resolveActor(def.defender.tokenUuid) ?? resolveActor(def.defender.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Бросает владелец защищающегося или ведущий.");
  const lvl = treeLevel(actor, "Воспользоваться моментом", ["fistfighter"]);
  const res = await treeRoll(actor, { title: "Воспользоваться моментом", subtitle: `Против Реа ×3 нападавшего (${def.treeMoment.dc})`,
    parts: abilityParts(actor, "ref", "Воспользоваться моментом", lvl), dc: def.treeMoment.dc, skipDialog: !!event?.shiftKey,
    intro: "После успешного парирования. Успех — нападавший отброшен на 1d6/2 м и сбит с ног." });
  if (!res) return null;
  const lines = [];
  if (res.success) lines.push(`${def.attack.attacker.name} отброшен на ${Math.max(1, Math.floor((await new Roll("1d6").evaluate()).total / 2))} м и сбит с ног.`);
  const checkCard = await postTreeCard(actor, res, { lines });
  return asGM("treeDefenseUse", { messageId: message.id, checkMessageId: checkCard?.id ?? null, key: "treeMoment", success: !!res.success, total: res.total });
});

registerChatAction("treeCalc", async (message, button, event) => {
  const def = message?.flags?.[SYS]?.defense;
  if (!def?.treeCalc || def.treeCalcUsed) return ui.notifications.info("Уже использовано.");
  const actor = resolveActor(def.attack.attacker.tokenUuid) ?? resolveActor(def.attack.attacker.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Бросает стрелок или ведущий.");
  const curSta = Number(actor.system.sta?.value ?? 0);
  if ((actor.system.sta?.max ?? 0) > 0 && curSta < 3) {
    return ui.notifications.warn(`Расчётный выстрел: нужно 3 Вын, у «${actor.name}» ${curSta}.`);
  }
  const lvl = treeLevel(actor, "Расчётный выстрел", ["hunter"]);
  const res = await treeRoll(actor, { title: "Расчётный выстрел", subtitle: `Против ${STATS[def.treeCalc.stat].abbr} ×3 цели (${def.treeCalc.dc})`,
    parts: abilityParts(actor, "dex", "Расчётный выстрел", lvl), dc: def.treeCalc.dc, skipDialog: !!event?.shiftKey,
    intro: "После промаха: 3 Вын. Успех — снаряд всё же попадает, но с половиной урона." });
  if (!res) return null;
  const staNow = Number(actor.system.sta?.value ?? 0);
  if ((actor.system.sta?.max ?? 0) > 0 && staNow < 3) {
    return ui.notifications.warn(`Расчётный выстрел: нужно 3 Вын, у «${actor.name}» ${staNow}.`);
  }
  const checkCard = await postTreeCard(actor, res, { lines: ["Потрачено 3 Вын.", ...(res.success ? ["Снаряд попал — половина урона (кнопка «Урон» на карточке защиты)."] : [])] });
  return asGM("treeDefenseUse", { messageId: message.id, checkMessageId: checkCard?.id ?? null, key: "treeCalc", success: !!res.success, total: res.total });
});

/** Ведущий отмечает карточку защиты: «момент» — нападавший сбит с ног; «расчётный выстрел» — попадание с половиной урона. */
registerGMHandler("treeDefenseUse", async ({ messageId, checkMessageId, key, success, total }, userId) => {
  const message = game.messages.get(messageId);
  const def = message?.flags?.[SYS]?.defense;
  const user = game.users.get(userId);
  if (!def?.[key] || def[`${key}Used`] || !user || !["treeMoment", "treeCalc"].includes(key)) return;
  const who = key === "treeMoment" ? def.defender : def.attack.attacker;
  const actor = resolveActor(who.tokenUuid) ?? resolveActor(who.actorUuid);
  if (!actor) return;
  if (!user.isGM && !actor.testUserPermission(user, "OWNER")) return;
  const lvl = key === "treeMoment"
    ? treeLevel(actor, "Воспользоваться моментом", ["fistfighter"])
    : treeLevel(actor, "Расчётный выстрел", ["hunter"]);
  if (!user.isGM && !lvl) return;
  const curSta = Number(actor.system.sta?.value ?? 0);
  if (key === "treeCalc" && !user.isGM && (actor.system.sta?.max ?? 0) > 0 && curSta < 3) return;

  const checkMsg = checkMessageId
    ? (game.messages.get(checkMessageId) ?? await findRecentMessage(m => m.id === checkMessageId, { tries: 4, delayMs: 80 }))
    : null;
  let verifiedTotal = Number(total);
  if (!user.isGM) {
    if (!checkMsg || checkMsg.author?.id !== userId || checkMsg.flags?.[SYS]?.treeCheckConsumed) return;
    if (Date.now() - (checkMsg.timestamp ?? 0) > 120_000) return;
    if (checkMsg.speaker?.actor && checkMsg.speaker.actor !== actor.id) return;
    const real = verifyTreeCheckRoll(checkMsg);
    if (real === null) return;
    const statKey = key === "treeMoment" ? "ref" : "dex";
    const abName = key === "treeMoment" ? "Воспользоваться моментом" : "Расчётный выстрел";
    const expectedBase = abilityParts(actor, statKey, abName, lvl).reduce((s, p) => s + (Number(p.value) || 0), 0);
    const luckCap = Math.max(0, Number(actor.system?.luck?.max ?? 10));
    if (Number(checkMsg.flags?.[SYS]?.check?.base) > expectedBase + luckCap + 10) return;
    await checkMsg.setFlag(SYS, "treeCheckConsumed", true).catch(() => {});
    verifiedTotal = real;
  } else if (checkMsg && !checkMsg.flags?.[SYS]?.treeCheckConsumed) {
    const real = verifyTreeCheckRoll(checkMsg);
    await checkMsg.setFlag(SYS, "treeCheckConsumed", true).catch(() => {});
    if (real !== null) verifiedTotal = real;
  }

  if (key === "treeCalc" && ((actor.system.sta?.max ?? 0) > 0 || curSta >= 3)) {
    await actor.update({ "system.sta.value": Math.max(0, curSta - 3) });
  }

  const ok = (user.isGM ? !!success : true) && Number.isFinite(verifiedTotal) && verifiedTotal > Number(def[key].dc);
  const patch = { [`flags.${SYS}.defense.${key}Used`]: true };
  if (ok && key === "treeMoment") {
    const attacker = resolveActor(def.attack.attacker.tokenUuid) ?? resolveActor(def.attack.attacker.actorUuid);
    if (attacker && !attacker.statuses.has("prone")) await attacker.toggleStatusEffect("prone", { active: true });
  }
  if (ok && key === "treeCalc") {
    Object.assign(patch, {
      [`flags.${SYS}.defense.hit`]: true, [`flags.${SYS}.defense.canDamage`]: !def.attack.noDamage,
      [`flags.${SYS}.defense.attack.damageMult`]: (def.attack.damageMult ?? 1) * 0.5,
      [`flags.${SYS}.defense.notes`]: [...(def.notes ?? []), `Расчётный выстрел (${verifiedTotal}): снаряд попал — половина урона.`]
    });
  }
  await message.update(patch);
  const content = await renderTemplate("systems/vedmak/templates/chat/defense.hbs", foundry.utils.deepClone(message.flags[SYS].defense));
  await message.update({ content });
}, { lockKey: ({ messageId, key }) => (messageId && key ? `${messageId}:${key}` : null) });

/* ================================================ Ситуационные прибавки (PLAN 4.356) */

const half = v => Math.floor(v / 2);
const SOCIAL = ["charisma", "persuasion", "seduction", "deceit", "intimidation", "leadership", "perception", "etiquette"];

/**
 * Постоянные способности «+уровень к навыку в такой-то ситуации»: в окне броска навыка — галочкой (always — отмечена
 * сама). [ключ профессии, способность, навыки, прибавка от уровня, когда, отмечена сама]
 */
const SKILL_PASSIVES = [
  ["warrior", "Ищейка", ["wilderness"], v => v, "при выслеживании"],
  ["priest", "Союзник природы", ["wilderness"], v => v, "с животными"],
  ["druid", "Союзник природы", ["wilderness"], v => v, "с животными"],
  ["poacher", "Поиск следов", ["wilderness"], v => v, "найти след или идти по нему"],
  ["hunterAlz", "Поиск следов", ["wilderness"], v => v, "найти след или идти по нему"],
  ["poacher", "Тень", ["stealth"], v => v, "спрятаться в дикой местности"],
  ["hunterAlz", "Тень", ["stealth"], v => v, "спрятаться в дикой местности"],
  ["barbarian", "Честь и Слава", ["resistCoercion"], half, "", true],
  ["knight-errant", "Рыцарская добродетель", ["courage"], v => v, "", true],
  ["knight-errant", "Изысканные манеры", ["etiquette", "seduction"], half, "", true],
  ["knight-errant", "Уверенность в себе", ["leadership", "charisma"], half, "", true],
  ["knight-errant", "Истинная вера", ["resistMagic", "resistCoercion"], half, "", true],
  ["knight-errant", "Шевалье", ["riding"], half, "на своём коне"],
  ["zerrikanPriest", "Божественная власть", SOCIAL, v => v, "там, где распространена её вера"],
  ["aristocrat", "Непоколебимость", ["courage", "resistCoercion"], v => v, ""],
  ["peasant", "Землекоп", ["physique", "endurance"], half, "физический труд"],
  ["medic", "Диагноз", ["firstAid"], () => 2, "ранения, которым поставлен диагноз"],
  ["fistfighter", "Пьяный вояка", ["brawling", "dodge"], half, "пьян"]
];

/**
 * Необязательные слагаемые броска навыка от способностей древа (rollSkill): постоянные из таблицы и временные
 * эффекты проверок (`flags.vedmak.skillBonus`: «Сойти за своего», «Присмотреться», «Трущобы», «Палатка лекаря»…).
 */
export function treeSkillOptions(actor, skill) {
  const out = [];
  if (actor?.type !== "character") return out;
  const key = actor.system.profession?.system?.key ?? "";
  for (const [prof, name, skills, val, when, always] of SKILL_PASSIVES) {
    if (prof !== key || !skills.includes(skill)) continue;
    const v = val(treeLevel(actor, name, [prof]));
    if (v) out.push({ label: when ? `${name}: ${when}` : name, value: v, checked: !!always });
  }
  for (const e of actor.effects ?? []) {
    const b = e.active && e.flags?.[SYS]?.skillBonus;
    if (!b || !(b.skills ?? []).includes(skill)) continue;
    out.push({ label: b.label || e.name, value: b.value, checked: !!b.checked });
  }
  // «Возбуждение» Куртизанки: очки запаса к Соблазнению (тратятся все, если отмечено)
  if (skill === "seduction") {
    const ar = arousal(actor);
    if (ar?.points) out.push({ label: `Возбуждение: все ${ar.points} очк.`, value: ar.points, checked: false, arousal: true });
  }
  return out;
}

/** После броска навыка: потратить «Возбуждение», если его отметили. */
export async function afterSkillRoll(actor, res) {
  if (!res?.parts?.some(p => /^Возбуждение: все/.test(p.label))) return;
  const ar = arousal(actor);
  if (ar) await actor.setFlag(SYS, "arousal", { day: today(), points: 0 });
}

/** Запас «Возбуждения» Куртизанки: в начале партии — половина уровня. */
export function arousal(actor) {
  const lvl = treeLevel(actor, "Возбуждение", ["courtesan"]);
  if (!lvl) return null;
  const f = actor.getFlag(SYS, "arousal");
  return { max: half(lvl), points: f?.day === today() ? f.points : half(lvl) };
}

/* ------------------------------------------------------- Небоевые проверки */

/** Эффект-прибавка к навыкам (ситуационная, галочкой в окне броска) на себя. */
async function selfSkillBonus(actor, { name, img, skills, value, label, checked = false, days = 0, description }) {
  const old = actor.effects.filter(e => e.name === name && e.flags?.[SYS]?.skillBonus).map(e => e.id);
  if (old.length) await actor.deleteEmbeddedDocuments("ActiveEffect", old);
  await actor.createEmbeddedDocuments("ActiveEffect", [{
    name, img: img ?? "icons/skills/social/diplomacy-handshake-yellow.webp", description,
    ...(days ? { duration: { value: days * 86400, units: "seconds", expiry: null } } : {}),
    flags: { [SYS]: { skillBonus: { skills, value, label, checked } } }
  }]);
}

/** Проверка со СЛ, которую правят в окне (размер поселения, решение ведущего), успех — `onWin`. */
const editDcCheck = ({ dc, intro, onWin, subtitle = "" }) => async ({ actor, ab, opts }) => {
  const choice = await askCheck({ actor, title: ab.name, parts: abilityParts(actor, ab.stat || "int", ab.name, ab.value), dc, skipDialog: opts.skipDialog, intro, editDc: true });
  if (!choice) return null;
  const parts = abilityParts(actor, ab.stat || "int", ab.name, ab.value);
  if (choice.mod) parts.push({ label: "Модификатор", value: choice.mod });
  const realDc = choice.dc ?? dc;
  const res = await performCheck({ actor, title: ab.name, subtitle: subtitle || `СЛ ${realDc}`, parts, dc: realDc, luck: choice.luck ?? 0, messageMode: choice.messageMode, toChat: false });
  res.messageMode = choice.messageMode;
  const lines = res.success ? (await onWin(actor, ab, res)) ?? [] : [];
  return postTreeCard(actor, res, { lines });
};

/** «Уличное выступление» Барда: результат — заработок в кронах; популярность («Повторное выступление») — вдвое. */
async function streetPerformance({ actor, ab, opts }) {
  const res = await treeRoll(actor, { title: ab.name, subtitle: "Час в центре города", parts: abilityParts(actor, ab.stat || "emp", ab.name, ab.value), skipDialog: opts.skipDialog,
    intro: "Результат — заработок в кронах (с популярностью «Повторного выступления» — вдвое). Меньше нуля — освистан: −2 к Харизме со всеми в этом городе до конца дня." });
  if (!res) return null;
  const pop = actor.effects.find(e => e.flags?.[SYS]?.popular);
  const earned = Math.max(0, res.total) * (pop ? 2 : 1);
  const lines = [];
  if (res.total < 0) {
    await selfSkillBonus(actor, { name: "Освистан", img: "icons/skills/social/intimidation-impressing.webp", skills: ["charisma"], value: -2,
      label: "Освистан: с жителями этого города", checked: true, days: 1, description: "−2 к Харизме со всеми в этом городе до конца дня." });
    lines.push("Освистан: −2 к Харизме со всеми в этом городе до конца дня.");
  } else {
    await actor.update({ "system.money.crowns": Number(actor.system.money?.crowns ?? 0) + earned });
    lines.push(`Заработано ${earned} крон${pop ? " (популярен — вдвое)" : ""} — в кошельке.`);
  }
  return postTreeCard(actor, res, { lines });
}

/** Ведущий: «Подколка», «Коварство», «Заворожить публику» — эффекты на цели. */
async function applySocial(tree, target, source) {
  const fight = inCombat(target);
  if (tree.key === "taunt") {
    await target.createEmbeddedDocuments("ActiveEffect", [{
      name: "Подколка", img: "icons/skills/social/intimidation-impressing.webp",
      description: `Раздразнён «${esc(source?.name ?? "")}»: −${tree.value} к атаке и защите, пока не нападёт (до ${tree.rounds} р.).`,
      ...(fight ? {} : { duration: roundsAsTime(tree.rounds) }),
      flags: { [SYS]: { rollMods: { attack: -tree.value, defense: -tree.value }, ...(fight ? { timed: { rounds: tree.rounds, key: "taunt" } } : {}) } }
    }]);
  } else if (tree.key === "insidious") {
    await target.createEmbeddedDocuments("ActiveEffect", [{
      name: "Коварство", img: "icons/skills/social/theft-pickpocket-bribery-brown.webp",
      description: `Ехидное замечание «${esc(source?.name ?? "")}»: −${tree.value} к Соблазнению, Убеждению, Лидерству, Запугиванию и Харизме.`,
      duration: { value: 3600, units: "seconds", expiry: null },
      system: { changes: ["seduction", "persuasion", "leadership", "intimidation", "charisma"].map(k => ({ key: `system.skills.${k}.mod`, type: "add", value: String(-tree.value), phase: "initial" })) },
      flags: { [SYS]: { insidious: true } }
    }]);
  }
}

/** Встречная проверка против навыка цели («Подколка» — Сопротивление убеждению); успех — эффект на цели. */
const opposedCheck = ({ skill, intro, key, value, rounds, win }) => async ({ actor, ab, opts }) => {
  const t = firstTarget(actor);
  if (!t) return ui.notifications.warn(`${ab.name}: выберите цель.`);
  const res = await treeRoll(actor, { title: ab.name, subtitle: `Против: ${t.actor.name}`, parts: abilityParts(actor, ab.stat || "emp", ab.name, ab.value), skipDialog: opts.skipDialog, intro });
  if (!res) return null;
  const opp = await performCheck({ actor: t.actor, title: "Встречная проверка", parts: buildSkillParts(t.actor, skill), toChat: false });
  const success = res.total > opp.total;
  const lines = [`${t.actor.name}: ${opp.total} — ${success ? "проиграл" : "устоял"}.`];
  const v = value(ab.value), r = rounds ? rounds(ab.value) : 0;
  if (success) lines.push(win(t, v, r));
  return postTreeCard(actor, { ...res, success }, {
    lines,
    buttons: success ? [{ action: "treeAct", mode: "apply", label: `Наложить на «${t.actor.name}»` }] : [],
    tree: success ? { key, actorUuid: actor.uuid, target: targetInfo(t), value: v, rounds: r, name: ab.name } : null
  });
};

/** «Коварство»: против Эмп ×3 — −1 к социальным навыкам цели за каждое очко сверх. */
async function insidious({ actor, ab, opts }) {
  const t = firstTarget(actor);
  if (!t) return ui.notifications.warn(`${ab.name}: выберите цель.`);
  const dc = (t.actor.system.stats?.emp?.effective ?? 0) * 3;
  const res = await treeRoll(actor, { title: ab.name, subtitle: `Против ${t.actor.name}: Эмп ×3`, parts: abilityParts(actor, ab.stat || "emp", ab.name, ab.value), dc, skipDialog: opts.skipDialog,
    intro: "Успех — ехидное замечание: −1 к Соблазнению, Убеждению, Лидерству, Запугиванию и Харизме цели за каждое очко сверх." });
  if (!res) return null;
  const v = res.success ? res.total - dc : 0;
  return postTreeCard(actor, res, {
    lines: res.success ? [`${t.actor.name}: −${v} к социальным навыкам на час.`] : [],
    buttons: res.success ? [{ action: "treeAct", mode: "apply", label: `Наложить на «${t.actor.name}»` }] : [],
    tree: res.success ? { key: "insidious", actorUuid: actor.uuid, target: targetInfo(t), value: v } : null
  });
}

/** «Заворожить публику»: каждый в 20 м с Сопротивлением убеждению ниже — заворожён, пока не перебросит или не будет атакован. */
async function mesmerize({ actor, ab, opts }) {
  const res = await treeRoll(actor, { title: ab.name, subtitle: "Полный раунд выступления", parts: abilityParts(actor, ab.stat || "emp", ab.name, ab.value), skipDialog: opts.skipDialog,
    intro: "Все в 20 м: у кого Сопротивление убеждению ниже — только стоят и смотрят, пока не выбросят больше. Атакованный перестаёт быть заворожённым." });
  if (!res) return null;
  const caught = [];
  const myTok = actorToken(actor);
  for (const t of (canvas.tokens?.placeables ?? []).filter(t => t.actor && t.actor !== actor && !t.document.hidden
    && (!myTok || sameOrVisibleLevel(myTok, t))
    && (tokenDistance(myTok, t) ?? Infinity) <= 20)) {
    const a = t.actor;
    const r = await performCheck({ actor: a, title: "Сопротивление убеждению", parts: buildSkillParts(a, "resistCoercion"), toChat: false });
    if (r.total < res.total) caught.push({ uuid: t.document.uuid, name: a.name, total: r.total });
  }
  const lines = caught.length ? [`Заворожены: ${caught.map(c => `${esc(c.name)} (${c.total})`).join(", ")}.`] : ["Никого не заворожило."];
  const msg = await postTreeCard(actor, res, { lines, tree: caught.length ? { key: "mesmerize", actorUuid: actor.uuid, caught, total: res.total } : null });
  if (caught.length) await asGM("treeApply", { messageId: msg.id });
  return msg;
}

/** Заворожённый, которого ударили, приходит в себя (apply.mjs). */
export async function breakMesmerizeOnHit(actor) {
  const ids = actor.effects.filter(e => e.flags?.[SYS]?.mesmerized).map(e => e.id);
  if (!ids.length) return null;
  await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  return "Атакован — больше не заворожён.";
}
