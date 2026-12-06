// Базовые таблицы, предикаты, учёт Решительности и расчёт урона словесной дуэли.
// Нулевой уровень внутри module/combat/verbal/ — не импортирует другие файлы verbal/.

import {
  voEnabled, voOpt, voRecoveryMode, getLoadedVoGroups, getLoadedVoActions
} from "../../config/verbal-overhaul-core.mjs";
import { rollFormula, actorToken } from "../common.mjs";

/**
 * Базовые действия дуэли Корника (при выключенной Переработке словесного боя).
 */
export const VERBAL_GROUPS = [
  {
    key: "empathic", label: "Эмпатические атаки",
    about: "Располагают цель к вам. Слабее, но не портят отношений.",
    actions: [
      { key: "seduce", label: "Соблазнить", skill: "seduction", damage: "1d6 + @emp", empathic: true,
        effect: "Защищающийся смущён: +2 накапливающегося урона от каждого Соблазнения в дуэли." },
      { key: "persuade", label: "Убедить", skill: "persuasion", damage: "floor(1d6 / 2) + @emp", empathic: true,
        effect: "Завершите дуэль успешным Убеждением — противник признал вашу правоту." },
      { key: "reason", label: "Привести довод", skill: "leadership", damage: "1d10 + @emp", empathic: true,
        effect: "+1 накапливающегося урона от эмпатических атак за каждый успешный довод." },
      { key: "befriend", label: "Сдружиться", skill: "charisma", damage: "1d6 + @emp", empathic: true,
        effect: "Завершите дуэль успешным «сдружиться» — противник станет знакомым, потом другом." }
    ]
  },
  {
    key: "antagonistic", label: "Антагонистические атаки",
    about: "Сильнее и выигрывают чаще, но настраивают противника против вас.",
    actions: [
      { key: "deceive", label: "Обмануть", skill: "deceit", damage: "1d6 + @int",
        effect: "Завершите дуэль успешным Обманом — противник поверил в вашу ложь." },
      { key: "ridicule", label: "Насмехаться", skill: "etiquette", damage: "1d6 + @will",
        effect: "Публичная насмешка: −2 к репутации противника у окружающих за каждую, на 1 день." },
      { key: "intimidate", label: "Запугать", skill: "intimidation", damage: "1d10 + @will",
        effect: "Цель боится вас: +4 накапливающегося урона за каждое Запугивание в дуэли." }
    ]
  },
  {
    key: "defense", label: "Защита",
    about: "Успешная защита наносит урон Решительности атакующего.",
    actions: [
      { key: "ignore", label: "Игнорировать", skill: "resistCoercion", damage: "1d10 + @emp", effect: "" },
      { key: "changeSubject", label: "Смена темы", skill: "persuasion", damage: "1d6 + @int", effect: "" },
      { key: "disengage", label: "Прекращение", skill: "resistCoercion", damage: "",
        effect: "Успех — спор окончен, никто не выиграл." }
    ],
    note: "Контраргумент: вместо защиты бросьте любую атаку. Если ваш результат выше — атака противника отменяется, а ваша наносит урон."
  },
  {
    key: "leverage", label: "Рычаги давления",
    about: "Полный ход вместо атаки: урона нет, зато бонус в дальнейшей дуэли.",
    actions: [
      { key: "love", label: "Любовь", skill: "charisma", damage: "", empathic: true,
        effect: "Противник влюблён: −3 против вас в дуэли, пока вы с ним хорошо обращаетесь." },
      { key: "examine", label: "Изучение", skill: "perception", damage: "", empathic: true,
        effect: "Против Инт × 3 противника: успех даёт +2 в дуэли на 1 раунд." },
      { key: "hint", label: "Намёк", skill: "persuasion", damage: "",
        effect: "Успех — противник получает −4 к защите. Один раз за дуэль (можно и Обманом)." },
      { key: "bribe", label: "Подкуп", skill: "gambling", damage: "",
        effect: "За каждые 50 крон — +1 к эмпатическим проверкам до конца дуэли." }
    ]
  }
];

/** Кнопки защиты в базовом Корнике. */
export const DUEL_DEFENSES = [
  { key: "ignore", short: "Игнор", label: "Игнорировать — Сопротивление убеждению; успех бьёт атакующего" },
  { key: "changeSubject", short: "Тема", label: "Смена темы — Убеждение; успех бьёт атакующего" },
  { key: "counter", short: "Ответ", label: "Контраргумент — ответная атака: выше — атака отменена, ваша наносит урон" },
  { key: "disengage", short: "Уйти", label: "Прекращение — успех: спор окончен, никто не выиграл" },
  { key: "none", short: "Принять", label: "Без защиты — атака проходит" }
];

/** Базовые стеки урона Корника и Переработки. */
export const STACKS = { seduce: 2, intimidate: 4, reason: 1, flirt: 2, haggle: 3 };

const RAW_ACTIONS = Object.fromEntries(VERBAL_GROUPS.flatMap(g => g.actions.map(a => [a.key, { ...a, group: g.key, groupLabel: g.label }])));

/** Активный набор групп (Корник или Переработка словесного боя). */
export function activeVerbalGroups() {
  if (!voEnabled()) return VERBAL_GROUPS;
  const groups = getLoadedVoGroups();
  if (!groups) return VERBAL_GROUPS;
  const expHag = voOpt("voExpandedHaggling");
  return groups.map(g => ({
    ...g,
    actions: g.actions.filter(a => !a.onlyExpandedHaggling || expHag)
  }));
}

/** Найти описание действия (сначала в активном наборе, затем в запасном — для старых карточек). */
export function activeVerbalAction(key) {
  const voActions = getLoadedVoActions();
  if (voEnabled()) return voActions?.[key] ?? RAW_ACTIONS[key] ?? null;
  return RAW_ACTIONS[key] ?? voActions?.[key] ?? null;
}

export const isAttack = def => ["empathic", "friendly", "antagonistic"].includes(def?.group);
export const isFriendly = def => def?.group === "friendly" || def?.group === "empathic" || def?.empathic;
export const isHostile = def => def?.group === "antagonistic";
export const isTool = def => Boolean(def?.isTool);

/** Ключ пары «кто/против кого» для флагов (без точек). */
export const pairKey = actor => String(actor?.uuid ?? actor ?? "").replaceAll(".", "_");
export const SAFE_FLAG_PART = /^[a-zA-Z0-9_-]+$/;

export const refOf = (actor, tokenUuid = null) => ({
  actorUuid: actor.uuid, tokenUuid: tokenUuid ?? actor.token?.uuid ?? actorToken(actor)?.document.uuid ?? null,
  name: actor.name, img: actor.img
});

/** Текущая Решительность с учётом стойкого штрафа −5 (при Переработке). */
export function currentResolve(actor) {
  const baseMax = actor.system.derived?.resolve ?? 0;
  const penalty = voEnabled() && voRecoveryMode() !== "off"
    ? Math.max(0, Math.floor(Number(actor.getFlag("vedmak", "resolvePenalty")) || 0))
    : 0;
  const max = Math.max(0, baseMax - penalty);
  const raw = actor.getFlag("vedmak", "duelResolve");
  const value = Number.isFinite(raw) ? Math.min(max, Math.max(0, raw)) : max;
  return { value, max, baseMax, penalty };
}

/** Правка Решительности с листа. */
export async function setDuelResolve(actor, value) {
  if (value === null || value === undefined || String(value).trim() === "") {
    return actor.getFlag("vedmak", "duelResolve") === undefined ? null : actor.unsetFlag("vedmak", "duelResolve");
  }
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return null;
  const { max } = currentResolve(actor);
  if (n >= max) return actor.getFlag("vedmak", "duelResolve") === undefined ? null : actor.unsetFlag("vedmak", "duelResolve");
  return actor.setFlag("vedmak", "duelResolve", Math.max(0, n));
}

/** Завершить дуэль: сброс временных накоплений и восстановление до эффективного максимума (сохраняя resolvePenalty, если не hard). */
export async function resetDuel(actor, { hard = false } = {}) {
  await actor.unsetFlag("vedmak", "duelResolve");
  await actor.unsetFlag("vedmak", "duelStacks");
  await actor.unsetFlag("vedmak", "duelMods");
  if (hard) {
    await actor.unsetFlag("vedmak", "resolvePenalty");
    await actor.unsetFlag("vedmak", "verbalBonds");
  }
}

/** Формула урона с подставленными параметрами действующего. */
export function damageText(actor, def) {
  if (!def?.damage) return "";
  const s = actor.system.stats;
  return def.damage
    .replace("@emp", s.emp.effective).replace("@int", s.int.effective).replace("@will", s.will.effective)
    .replace("floor(1d6 / 2)", "½d6");
}

/** Накопленный бонус урона от прошлых успехов этого действующего против этой цели + бафф союзника. */
export function stackBonus(dealer, action, victim) {
  const st = victim?.getFlag("vedmak", `duelStacks.${pairKey(dealer)}`) ?? {};
  const why = [];
  let bonus = 0;
  if (action.key === "seduce" && st.seduce) { bonus += STACKS.seduce * st.seduce; why.push(`смущение +${STACKS.seduce * st.seduce}`); }
  if (action.key === "intimidate" && st.intimidate) { bonus += STACKS.intimidate * st.intimidate; why.push(`страх +${STACKS.intimidate * st.intimidate}`); }
  if (action.empathic && st.reason) { bonus += st.reason; why.push(`доводы +${st.reason}`); }
  if (voEnabled()) {
    if (isFriendly(action) && st.flirt) { bonus += STACKS.flirt * st.flirt; why.push(`флирт +${STACKS.flirt * st.flirt}`); }
    if (action.key === "haggle" && st.haggle) { bonus += STACKS.haggle * st.haggle; why.push(`торг +${STACKS.haggle * st.haggle}`); }
    const allyDmg = Number(dealer?.getFlag("vedmak", "duelMods.allyDmgMod") || 0);
    if (allyDmg) { bonus += allyDmg; why.push(`поддразнивание +${allyDmg}`); }
  }
  return { bonus, why };
}

/** Урон Решительности: формула действия с параметрами действующего, накопление и правка из окна. */
export async function rollDuelDamage(dealer, action, victim, extraMod = 0) {
  if (!action?.damage) return null;
  const { bonus, why } = stackBonus(dealer, action, victim);
  const mod = (Number(extraMod) || 0) + bonus;
  const s = dealer.system.stats;
  const formula = mod ? `${action.damage} ${mod > 0 ? "+" : "-"} ${Math.abs(mod)}` : action.damage;
  const res = await rollFormula(formula, { emp: s.emp.effective, int: s.int.effective, will: s.will.effective });
  return {
    total: Math.max(0, res.total), roll: res.roll, why,
    formula: damageText(dealer, action) + (mod ? ` ${mod > 0 ? "+" : "−"} ${Math.abs(mod)}` : "")
  };
}

/** Состояние противника меняет дуэль (стр. 177). */
export function targetStateParts(def, target) {
  const sys = target?.system;
  if (!sys?.hp || sys.hp.value >= sys.hp.max) return [];
  const badly = sys.hp.value < (sys.derived?.woundThreshold ?? 0);
  const n = badly ? 10 : 3;
  const label = `${target.name} ${badly ? "ниже порога ранения" : "ранен"}`;
  if (def.empathic) return [{ label, value: -n, checked: true }];
  if (def.key === "intimidate") return [{ label, value: n, checked: true }];
  return [];
}
