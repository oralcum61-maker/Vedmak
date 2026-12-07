// Лёгкое ядро «Книги дипломата» (#3): 5-ступенчатая шкала Положения во фракции (−100..+100),
// обратимое преобразование −3..+3 ↔ −100..+100, скорости слухов и метаданные групп.
// Полный каталог 32 фракций вынесен в factions-catalog.mjs, чтобы не тянуть ~28 КБ текстов в стартовый бандл.

export const DIPLOMAT_STANDING_LEVELS = [
  {
    key: "nemesis",
    min: -100,
    max: -51,
    label: "Заклятый враг",
    tone: "bad",
    socialMod: -5,
    markupDelta: 50,
    buybackDelta: -50,
    refuse: true,
    socialHint: "−5 к соц. проверкам (Запугивание +2) · отказ в торговле / донос страже",
    perksSummary: "Уничтожить при встрече; за голову назначена награда; торговцы отказывают в обслуживании."
  },
  {
    key: "hostile",
    min: -50,
    max: -11,
    label: "Неприязнь",
    tone: "warn",
    socialMod: -3,
    markupDelta: 20,
    buybackDelta: -15,
    refuse: false,
    socialHint: "−3 к Харизме / Соблазнению · наценка +20%",
    perksSummary: "Подозрительность; закрыт доступ в охраняемые зоны фракции (лагеря, верхние кварталы)."
  },
  {
    key: "neutral",
    min: -10,
    max: 10,
    label: "Нейтралитет",
    tone: "neu",
    socialMod: 0,
    markupDelta: 0,
    buybackDelta: 0,
    refuse: false,
    socialHint: "стандартные правила и цены Корника",
    perksSummary: "Отношение опирается на Эмп, навыки и региональный статус расы."
  },
  {
    key: "ally",
    min: 11,
    max: 50,
    label: "Союзник",
    tone: "good",
    socialMod: 3,
    markupDelta: -20,
    buybackDelta: 10,
    refuse: false,
    socialHint: "+3 к соц. проверкам · скидка 20% · выкуп +10%",
    perksSummary: "Доступ к базовым контрактам, убежищам, закрытым границам и Преимуществам «Союзника»."
  },
  {
    key: "champion",
    min: 51,
    max: 100,
    label: "Поборник",
    tone: "gold",
    socialMod: 5,
    markupDelta: -20,
    buybackDelta: 20,
    refuse: false,
    socialHint: "+5 к соц. проверкам · скидка 20% · выкуп +20%",
    perksSummary: "Бесплатный ночлег/провиант в лагерях, неприкосновенность при мелких проступках, Преимущества «Поборника»."
  }
];

export const DIPLOMAT_SCALE_PRESETS = [
  { delta: 2,  label: "Мелкое (±2)",      hint: "Взятка, простой заказ, мелкая кража" },
  { delta: 5,  label: "Заметное (±5)",    hint: "Трофейные знаки отличия, стычка с солдатом, провоз контрабанды" },
  { delta: 15, label: "Крупное (±15)",    hint: "Устранение командира, спасение важной персоны, исход битвы" },
  { delta: 30, label: "Судьбоносное (±30)", hint: "Передача территории, сожжение твердыни, спасение королевства" }
];

export const DIPLOMAT_RUMOR_SPEEDS = {
  local:    { key: "local",    label: "Мгновенно (местный · 0–24 ч)", formula: null, unitSec: 0 },
  regional: { key: "regional", label: "Региональный (1d6 дней)",      formula: "1d6", unitSec: 86400 },
  global:   { key: "global",   label: "Глобальный (2d6 недель)",      formula: "2d6", unitSec: 7 * 86400 }
};

export const FACTION_GROUPS = {
  kingdoms:       { label: "Королевства и гильдии",          icon: "fa-solid fa-crown" },
  religions:      { label: "Крупнейшие религии",             icon: "fa-solid fa-sun" },
  oldWays:        { label: "Старые пути и местные божества", icon: "fa-solid fa-seedling" },
  darkCults:      { label: "Забытые и тёмные культы",        icon: "fa-solid fa-skull" },
  paramilitary:   { label: "Военизированные и повстанцы",    icon: "fa-solid fa-crossed-swords" },
  witcherSchools: { label: "Ведьмачьи школы",                icon: "fa-solid fa-paw" },
  underworld:     { label: "Мародёры и преступный мир",      icon: "fa-solid fa-mask" }
};

/** Ограничить ПФ диапазоном −100..+100. */
export function clampStanding100(n) {
  return Math.max(-100, Math.min(100, Math.round(Number(n) || 0)));
}

/** Обратимое преобразование старой шкалы −3..+3 → −100..+100. */
export function standing3To100(s3) {
  const map = { "-3": -75, "-2": -35, "-1": -15, "0": 0, "1": 15, "2": 35, "3": 75 };
  const clamped = Math.max(-3, Math.min(3, Math.round(Number(s3) || 0)));
  return map[String(clamped)] ?? 0;
}

/** Преобразование шкалы −100..+100 обратно в −3..+3 (при отображении в базовом режиме). */
export function standing100To3(s100) {
  const n = clampStanding100(s100);
  if (n <= -51) return -3;
  if (n <= -25) return -2;
  if (n <= -11) return -1;
  if (n <= 10)  return 0;
  if (n <= 25)  return 1;
  if (n <= 50)  return 2;
  return 3;
}

/** Ступень ПФ для значения −100..+100. */
export function diplomatStandingInfo(n100) {
  const n = clampStanding100(n100);
  return DIPLOMAT_STANDING_LEVELS.find(lv => n >= lv.min && n <= lv.max) ?? DIPLOMAT_STANDING_LEVELS[2];
}

/** Текущее ПФ (−100..+100) для объекта фракции с безопасной инициализацией из старого standing. */
export function factionStanding100(fac) {
  if (!fac) return 0;
  if (Number.isFinite(Number(fac.standing100))) return clampStanding100(fac.standing100);
  return standing3To100(fac.standing ?? 0);
}
