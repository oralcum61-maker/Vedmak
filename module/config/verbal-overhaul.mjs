// Хоумрул «Переработка словесного боя» (Verbal Combat Overhaul, Spysander Looner / The Duderonomistic Corpus) —
// нулевой уровень (без импортов): настройки мира, обновлённые действия, пассивная вторичная защита,
// правила Ведьмаков и Школы Кота, Потворства восстановления Решительности и таблицы Расширенного торга.

const SYS = "vedmak";

/** Ключ флага хоумрула. */
export const VO_HOMEBREW_TAG = "verbalOverhaul";

/** Ключи под-настроек Переработки словесного боя. */
export const VO_SUB_KEYS = [
  "voPhysicalCombat",
  "voOneVsOne",
  "voResolveRecovery",
  "voExpandedHaggling"
];

/** Активна ли Переработка словесного боя (требует включённого verbalDuel И verbalOverhaul). */
export function voEnabled() {
  try {
    const gs = globalThis.game?.settings;
    if (!gs) return false;
    return Boolean(gs.get(SYS, "verbalDuel")) && Boolean(gs.get(SYS, "verbalOverhaul"));
  } catch {
    return false;
  }
}

/** Значение булевой под-настройки (всегда false при выключенном verbalOverhaul). */
export function voOpt(key) {
  if (!voEnabled()) return false;
  try { return Boolean(globalThis.game?.settings?.get(SYS, key)); } catch { return false; }
}

/** Режим стойкого штрафа −5 к Решительности и её восстановления ("off" | "simple5" | "fullSleep" | "indulgence"). */
export function voRecoveryMode() {
  if (!voEnabled()) return "off";
  try { return String(globalThis.game?.settings?.get(SYS, "voResolveRecovery") || "simple5"); } catch { return "simple5"; }
}

export const VO_RECOVERY_MODES = {
  off: "Выключено (без стойкого штрафа −5)",
  simple5: "Простой (−5 за поражение, +5 за сон)",
  fullSleep: "Полный сон (−5 за поражение, снимается за ночь)",
  indulgence: "Система Потворств (ночлег, еда, удовольствия)"
};

/** Действия, к которым полностью невосприимчивы ведьмаки Школы Кота. */
export const CAT_IMMUNE_ACTIONS = new Set(["taunt", "tease", "flirt", "befriend", "romance"]);

/** Является ли актёр ведьмаком (по расе, профессии или школе). */
export function isWitcherActor(actor) {
  if (!actor || actor.type !== "character") return false;
  const s = actor.system ?? {};
  return s.raceKey === "witcher" || s.professionKey === "witcher" || Boolean(s.details?.school);
}

/** Является ли актёр ведьмаком Школы Кота. */
export function isCatSchoolActor(actor) {
  if (!actor || actor.type !== "character") return false;
  const s = actor.system ?? {};
  if (s.details?.school === "cat") return true;
  const prof = s.profession;
  if (prof?.system?.branches) {
    for (const br of prof.system.branches) {
      for (const ab of br.abilities ?? []) {
        if ((Number(ab.value) || 0) > 0 && /школ[аы]\s+кота|закалка.*кота/i.test(ab.name ?? "")) return true;
      }
    }
  }
  return false;
}

/** Все группы действий при активной Переработке словесного боя. */
export const VO_GROUPS = [
  {
    key: "friendly",
    label: "Дружелюбные атаки",
    about: "Располагают цель к вам. Направленные на союзника (СЛ 22 − Эмп), восстанавливают ½ урона Решительности и дают бафф.",
    actions: [
      {
        key: "befriend", label: "Сдружиться", skill: "charisma", damage: "1d6 + @emp", empathic: true, canSupport: true,
        effect: "При 0 Реш: цель становится знакомым → преданным другом → преданным вам. (Иммунитет у Школы Кота.)",
        supportEffect: "Восстанавливает ½ урона Решительности союзнику."
      },
      {
        key: "persuade", label: "Убедить", skill: "persuasion", damage: "1d6 + @emp", empathic: true, canSupport: true,
        effect: "При 0 Реш: цель верит доводам или выполняет разумную просьбу.",
        supportEffect: "Восстанавливает ½ урона Решительности союзнику."
      },
      {
        key: "whiteLie", label: "Ложь во благо", skill: "deceit", damage: "1d6 + @emp", empathic: true, canSupport: true,
        effect: "При 0 Реш: верит лжи и действует по ней. Нельзя применять во прямой вред кому-либо.",
        supportEffect: "Восстанавливает ½ урона Решительности союзнику."
      },
      {
        key: "appeal", label: "Воззвание", skill: "leadership", damage: "floor(1d6 / 2) + @emp", empathic: true, canSupport: true,
        effect: "Накоп. +1 к броскам Дружелюбных атак против этой цели до конца сцены.",
        supportEffect: "Восст. ½ урона Реш + накоп. +1 к защитам «Игнорировать» и «Прекратить» до конца сцены."
      },
      {
        key: "flirt", label: "Флирт", skill: "seduction", damage: "floor(1d6 / 2) + @emp", empathic: true, canSupport: true,
        effect: "Накоп. +2 к урону всех Дружелюбных атак против цели до конца сцены. (Иммунитет у Школы Кота.)",
        supportEffect: "Восст. ½ урона Реш + накоп. +1 к Смелости союзника до конца сцены."
      },
      {
        key: "tease", label: "Поддразнить", skill: "charisma", damage: "floor(1d6 / 2) + @emp", empathic: true, canSupport: true,
        effect: "Накоп. −1 к Враждебным атакам цели до конца сцены. (Иммунитет у Школы Кота.)",
        supportEffect: "Восст. ½ урона Реш + накоп. +1 к броскам словесного урона союзника до конца сцены."
      },
      {
        key: "haggle", label: "Торговаться", skill: "business", damage: "floor(1d6 / 2) + @int", empathic: true, canSupport: false,
        onlyExpandedHaggling: true,
        effect: "Накоп. +3 к урону атак «Торговаться» до конца торга. Доступно в Расширенном торге."
      }
    ]
  },
  {
    key: "antagonistic",
    label: "Враждебные атаки",
    about: "Сильнее, но проверяются также против пассивной Вторичной защиты цели (при непробитии — пат, без урона).",
    actions: [
      {
        key: "deceive", label: "Обмануть", skill: "deceit", damage: "1d6 + @int",
        secondarySkill: "perception", secondaryLabel: "Понимание людей", secondaryFailHint: "Цель подозревает ложь!",
        effect: "Накоп. +1 к Враждебным атакам против цели до конца сцены. При 0 Реш — верит лжи."
      },
      {
        key: "intimidate", label: "Запугать", skill: "intimidation", damage: "1d10 + @will",
        secondarySkill: "courage", secondaryLabel: "Смелость (ведьмак: max Инт/Воля ×3)",
        effect: "Накоп. +4 к урону Запугивания против цели до конца сцены. Ведьмаки в физ. бою невосприимчивы."
      },
      {
        key: "provoke", label: "Спровоцировать", skill: "persuasion", damage: "1d10 + @int",
        secondarySkill: "deduction", secondaryLabel: "Дедукция", secondaryFailHint: "Цель раскусила провокацию!",
        effect: "При 0 Реш: цель бросает Смелость vs Сопр. убеждению/Этикет — победа Смелости → физический бой, провал → репутация труса."
      },
      {
        key: "ridicule", label: "Насмехаться", skill: "etiquette", damage: "1d6 + @will",
        secondarySkill: "etiquette", secondaryLabel: "Этикет",
        effect: "Публично: цель получает временную дурную местную репутацию (+1 ур. за каждую насмешку, спадает по 1/день)."
      },
      {
        key: "taunt", label: "Язвить", skill: "charisma", damage: "1d6 + @int",
        secondarySkill: "resistCoercion", secondaryLabel: "Сопротивление убеждению",
        effect: "Накоп. −2 к Дружелюбным атакам цели до конца сцены. (Иммунитет у Школы Кота.)"
      }
    ]
  },
  {
    key: "defense",
    label: "Защита",
    about: "Успешная защита бьёт атакующего. Контраргумент должен СТРОГО превзойти атаку.",
    actions: [
      { key: "ignore", label: "Игнорировать", skill: "resistCoercion", damage: "1d10 + @emp", effect: "Стандартная защита; успех наносит 1d10 + Эмп Решительности атакующему." },
      { key: "changeSubject", label: "Смена темы", skill: "persuasion", damage: "1d10 + @int", effect: "Усилено в Переработке: успех наносит 1d10 + Инт Решительности атакующему." },
      { key: "disengage", label: "Прекратить", skill: "resistCoercion", damage: "", penalty: -2,
        effect: "Штраф −2 (Школа Кота игнорирует штраф). Успех — выход из словесного боя." },
      { key: "resist", label: "Сопротивляться магии", skill: "resistMagic", damage: "1d6 + @will",
        effect: "Обязательная защита против словесных атак ментальной магией (Аксий и аналоги)." }
    ],
    note: "Контраргумент: бросьте любую атаку в ответ. При переработке результат должен быть СТРОГО выше атаки противника (равенство — в пользу атакующего)."
  },
  {
    key: "friendlyTools",
    label: "Дружелюбные приёмы",
    about: "Полный ход. Защищаются своей проверкой (не обычными словесными защитами).",
    actions: [
      {
        key: "dressToImpress", label: "Эффектный вид", skill: "grooming", damage: "", empathic: true, isTool: true,
        opposedSkills: ["etiquette", "resistCoercion"],
        effect: "Только в 1-й ход дуэли. Поражённые получают −2 к Дружелюбным атакам против вас до конца сцены."
      },
      {
        key: "gracefulIntro", label: "Изящное представление", skill: "etiquette", damage: "", empathic: true, isTool: true,
        opposedSkills: ["etiquette", "resistCoercion"],
        effect: "Представить до ⌊Этикет/2⌋ союзников: они получают +2 к Харизме и Этикету против цели до конца сцены (1 раз/дуэль)."
      },
      {
        key: "romance", label: "Роман / Влюбить", skill: "charisma", damage: "", empathic: true, isTool: true,
        opposedSkills: ["resistCoercion"], singleTargetOnly: true,
        effect: "Только 1 цель (иммунитет у Школы Кота). Постоянный +3 ко всем словесным проверкам против цели (+1 цели в союзе); при разрыве −3."
      },
      {
        key: "study", label: "Изучение", skill: "perception", damage: "", empathic: true, isTool: true,
        opposedSkills: ["etiquette", "deceit"], multiTargetPenalty: -1,
        effect: "−1 за каждую цель сверх первой. Раскрывает намерения и даёт +2 ко всем словесным атакам и защитам против цели до конца след. хода."
      }
    ]
  },
  {
    key: "antagonisticTools",
    label: "Враждебные приёмы",
    about: "Полный ход. Давление, подкуп, намёки и пытки.",
    actions: [
      {
        key: "bribe", label: "Подкуп", skill: "gambling", damage: "", isTool: true,
        opposedSkills: ["resistCoercion"], needsCrowns: true,
        effect: "Отдельная взятка каждой цели: успех даёт +⌊кроны / 50⌋ ко всем словесным атакам против цели до конца сцены."
      },
      {
        key: "imply", label: "Намёк", skill: "persuasion", altSkills: ["persuasion", "deceit"], damage: "", isTool: true,
        opposedStat: "int3", multiTargetPenalty: -1,
        effect: "Обман или Убеждение vs Инт × 3 (−1 за доп. цель): −4 ко всем Словесным защитам цели до конца сцены (1 раз/дуэль)."
      },
      {
        key: "torture", label: "Пытка", skill: "intimidation", damage: "", isTool: true,
        opposedSkills: ["courage"], isTorture: true,
        effect: "Полный ход на пленнике. Свидетели и жертва бросают Смелость: провал → постоянные +3 Запугиванию; ВСЕ цели → −3 ко всем навыкам на Эмп."
      }
    ]
  }
];

/** Кнопки защиты в обычной словесной дуэли при Переработке. */
export const VO_DEFENSES = [
  { key: "ignore", short: "Игнор", label: "Игнорировать — Сопротивление убеждению (1d10 + Эмп)" },
  { key: "changeSubject", short: "Тема", label: "Смена темы — Убеждение (1d10 + Инт)" },
  { key: "counter", short: "Ответ", label: "Контраргумент — ответная атака (должна СТРОГО превзойти атаку!)" },
  { key: "disengage", short: "Уйти", label: "Прекратить — Сопр. убеждению −2 (Школа Кота без штрафа)" },
  { key: "resist", short: "Магия", label: "Сопротивляться магии — против ментальной магии (1d6 + Воля)" },
  { key: "none", short: "Принять", label: "Без защиты — атака проходит" }
];

/** Быстрый список словесных действий на Боевом худе при Переработке. */
export const VO_HUD_QUICK = ["persuade", "flirt", "tease", "deceive", "intimidate", "provoke", "taunt", "ignore", "changeSubject", "resist"];

/**
 * Вычислить пассивную вторичную защиту актёра против Враждебной атаки.
 * Ведьмаки против «Запугать» используют max(Инт×3, Воля×3) вместо Базы Смелости.
 */
export function passiveSecondaryDefense(actor, actionDef) {
  if (!actor || !actionDef?.secondarySkill) return null;
  if (actionDef.key === "intimidate" && isWitcherActor(actor)) {
    const int3 = (actor.system?.stats?.int?.effective ?? 0) * 3;
    const will3 = (actor.system?.stats?.will?.effective ?? 0) * 3;
    const val = Math.max(int3, will3);
    return { value: val, label: int3 >= will3 ? "Инт × 3 (ведьмак)" : "Воля × 3 (ведьмак)", skill: null };
  }
  const sk = actor.system?.skills?.[actionDef.secondarySkill];
  const val = Number(sk?.base ?? 0);
  return { value: val, label: actionDef.secondaryLabel || actionDef.secondarySkill, skill: actionDef.secondarySkill };
}

/** Таблица Потворств для восстановления стойкого штрафа Решительности (режим "indulgence"). */
export const VO_INDULGENCES = {
  lodging: {
    label: "Ночлег (1/день)",
    items: [
      { key: "camp", label: "Лагерь / конюшня", formula: "1" },
      { key: "shady", label: "Сомнительный постоялый двор", formula: "floor(1d6 / 2)" },
      { key: "cheap", label: "Дешёвая комната", formula: "1d6" },
      { key: "medium", label: "Средняя корчма", formula: "1d6 + 1" },
      { key: "quality", label: "Качественная гостиница", formula: "1d6 + 2" },
      { key: "luxury", label: "Высокий класс / поместье", formula: "1d6 + 3" }
    ]
  },
  food: {
    label: "Еда и питьё (1/день)",
    items: [
      { key: "rations", label: "Сухпаёк", formula: "1" },
      { key: "simple", label: "Простая еда", formula: "floor(1d6 / 2)" },
      { key: "sweets", label: "Сладости / угощения", formula: "1d6" },
      { key: "alcohol", label: "Алкоголь", formula: "1d6 + 1" },
      { key: "goodFood", label: "Хорошая еда", formula: "1d6 + 2" },
      { key: "feast", label: "Пир", formula: "1d6 + 3" }
    ]
  },
  pleasure: {
    label: "Удовольствия (1/день)",
    items: [
      { key: "coldBath", label: "Холодная ванна", formula: "floor(1d6 / 2)" },
      { key: "warmBath", label: "Тёплая ванна", formula: "1d6" },
      { key: "games", label: "1 ч игр / Гвинт / спарринг", formula: "1d6 + 1" },
      { key: "intimacy", label: "Близость", formula: "1d6 + 2" },
      { key: "vice", label: "Потворство зависимости (не сумм. с 1-й дозой)", formula: "2d6 + 1" },
      { key: "entertainment", label: "1 ч развлечений / театра", formula: "3d6" }
    ]
  }
};

/** Таблица СЛ поселений для Расширенного торга (voExpandedHaggling). */
export const VO_HAGGLE_SETTLEMENTS = {
  hamlet:     { label: "Выселок (≤100)",        dc: 22, retryText: "2 месяца" },
  village:    { label: "Деревня (≤300)",        dc: 20, retryText: "1 месяц" },
  smallTown:  { label: "Малый городок (≤1000)", dc: 18, retryText: "2 недели" },
  countyTown: { label: "Крупный уезд (≤3000)",  dc: 16, retryText: "1 неделя" },
  smallCity:  { label: "Малый мегаполис (≤10000)", dc: 14, retryText: "3 дня" },
  majorCity:  { label: "Крупный город (>10000)", dc: 12, retryText: "1 день" }
};

/** Плавная шкала цены продажи в Расширенном торге: 50% + 10% × запас успеха (макс. 200% при +15). */
export function voHaggleSalePct(margin) {
  const m = Math.max(0, Math.min(15, Math.floor(Number(margin) || 0)));
  return 50 + m * 10;
}
