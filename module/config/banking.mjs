// Справочник «Континентального банка» (#6): 5 банковских домов, 16 уровней счёта по 5 валютным таблицам + орены + марки,
// 3 режима начисления процентов (moderate / annual / bookOriginal), защита от процентов на заёмные средства,
// тарифы комиссий (50 / 20 / 40 кр., мин. 10 кр., Демиплан ≥ 500 кр.) и шпаргалка ГМа по ограблению Демиплана.
// Нулевой слой — импортирует только money.mjs.

import { moneySetting, CURRENCY_KEYS } from "./money.mjs";

export const BANK_HOUSES = {
  vivaldi:     { key: "vivaldi",     label: "Банк Вивальди",           city: "Новиград",  icon: "fa-solid fa-landmark",      color: "#c9a44c" },
  cianfanelli: { key: "cianfanelli", label: "Банк Чианфанелли",        city: "Туссент",   icon: "fa-solid fa-building-columns", color: "#9c475f" },
  giancardi:   { key: "giancardi",   label: "Банк Джанкарди",          city: "Горс Велен", icon: "fa-solid fa-scale-balanced", color: "#5879a8" },
  imperial:    { key: "imperial",    label: "Имперский банк",          city: "Нильфгаард", icon: "fa-solid fa-sun",           color: "#d4b068" },
  custom:      { key: "custom",      label: "Частный меняльный дом",   city: "Континент", icon: "fa-solid fa-coins",         color: "#8a8275" }
};

export const BANK_INTEREST_MODES = {
  moderate:     { key: "moderate",     label: "Умеренный (0,5%–2,0%/мес., рекомендуется)" },
  annual:       { key: "annual",       label: "Книжные как годовые (÷12 · ~0,38%–1,04%/мес.)" },
  bookOriginal: { key: "bookOriginal", label: "Оригинал книги (4,5%–12,5%/мес.)" }
};

export const BANK_FEES = {
  openCrowns: 50,
  minBalanceCrowns: 10,
  jointOnOpenCrowns: 20,
  jointLaterCrowns: 40,
  replaceLetterCrowns: 40,
  demiplaneThresholdCrowns: 500,
  loanFeePct: 10,
  loanMultiples: [100, 1000, 10000]
};

export const INVESTMENT_OUTCOMES = {
  loss:   { key: "loss",   label: "Убыток (−10%)",    pct: -10 },
  quiet:  { key: "quiet",  label: "Тихий месяц (0%)", pct: 0 },
  good:   { key: "good",   label: "Успешный (+10%)",  pct: 10 },
  boom:   { key: "boom",   label: "Бум (+25%)",       pct: 25 }
};

/**
 * Все 16 уровней счёта по 5 точным валютным таблицам из книги (орены используют таблицу крон).
 * min: нижний порог включительно для каждой валюты.
 */
export const BANK_TIERS = [
  { rank: 1,  key: "iron",             label: "Железный",           bookOriginal: 4.5,  moderate: 0.5, min: { crowns: 0,        florens: 0,       ducats: 0,        bizants: 0,       lintars: 0 } },
  { rank: 2,  key: "copper",           label: "Медный",             bookOriginal: 5.5,  moderate: 0.6, min: { crowns: 1000,     florens: 333,     ducats: 3000,     bizants: 250,     lintars: 500 } },
  { rank: 3,  key: "bronze",           label: "Бронзовый",          bookOriginal: 6.0,  moderate: 0.7, min: { crowns: 2500,     florens: 833,     ducats: 7500,     bizants: 625,     lintars: 1250 } },
  { rank: 4,  key: "silver",           label: "Серебряный",         bookOriginal: 6.5,  moderate: 0.8, min: { crowns: 5000,     florens: 1667,    ducats: 15000,    bizants: 1250,    lintars: 2500 } },
  { rank: 5,  key: "gold",             label: "Золотой",            bookOriginal: 7.0,  moderate: 0.9, min: { crowns: 10000,    florens: 3333,    ducats: 30000,    bizants: 2500,    lintars: 5000 } },
  { rank: 6,  key: "electrum",         label: "Электрумовый",       bookOriginal: 7.5,  moderate: 1.0, min: { crowns: 25000,    florens: 8333,    ducats: 75000,    bizants: 6250,    lintars: 12500 } },
  { rank: 7,  key: "platinum",         label: "Платиновый",         bookOriginal: 8.0,  moderate: 1.1, min: { crowns: 50000,    florens: 16667,   ducats: 150000,   bizants: 12500,   lintars: 25000 } },
  { rank: 8,  key: "doublePlatinum",   label: "Двойной платиновый", bookOriginal: 8.5,  moderate: 1.2, min: { crowns: 75000,    florens: 25000,   ducats: 225000,   bizants: 18750,   lintars: 37500 } },
  { rank: 9,  key: "diamond",          label: "Алмазный",           bookOriginal: 9.0,  moderate: 1.3, min: { crowns: 100000,   florens: 33333,   ducats: 300000,   bizants: 25000,   lintars: 50000 } },
  { rank: 10, key: "diamondPlus",      label: "Алмазный плюс",      bookOriginal: 9.5,  moderate: 1.4, min: { crowns: 250000,   florens: 83333,   ducats: 750000,   bizants: 62500,   lintars: 125000 } },
  { rank: 11, key: "diamondGold",      label: "Алмазно-золотой",    bookOriginal: 10.0, moderate: 1.5, min: { crowns: 500000,   florens: 166667,  ducats: 1500000,  bizants: 125000,  lintars: 250000 } },
  { rank: 12, key: "millionaire",      label: "Миллионер",          bookOriginal: 10.5, moderate: 1.6, min: { crowns: 1000000,  florens: 333333,  ducats: 3000000,  bizants: 250000,  lintars: 500000 } },
  { rank: 13, key: "doubleMillionaire",label: "Двойной миллионер",  bookOriginal: 11.0, moderate: 1.7, min: { crowns: 2000000,  florens: 666667,  ducats: 6000000,  bizants: 500000,  lintars: 1000000 } },
  { rank: 14, key: "megaMillionaire",  label: "Мегамиллионер",      bookOriginal: 11.5, moderate: 1.8, min: { crowns: 5000000,  florens: 1666667, ducats: 15000000, bizants: 1250000, lintars: 2500000 } },
  { rank: 15, key: "continental",      label: "Континентальный",    bookOriginal: 12.0, moderate: 1.9, min: { crowns: 7500000,  florens: 2500000, ducats: 22500000, bizants: 1875000, lintars: 3750000 } },
  { rank: 16, key: "supreme",          label: "Высший",             bookOriginal: 12.5, moderate: 2.0, min: { crowns: 10000000, florens: 3333333, ducats: 30000000, bizants: 2500000, lintars: 5000000 } }
];

/** Перевести сумму в кронах в выбранную валюту по текущим курсам `money.mjs`. */
export function crownsToCurrency(crowns, currency = "crowns") {
  const rate = Number(moneySetting().list?.[currency]?.rate) || 1;
  return Math.max(1, Math.round(crowns / rate));
}

/** Перевести сумму выбранной валюты в кроны по текущим курсам `money.mjs`. */
export function currencyToCrowns(amount, currency = "crowns") {
  const rate = Number(moneySetting().list?.[currency]?.rate) || 1;
  return (Number(amount) || 0) * rate;
}

/** Определить уровень счёта (1..16) по остатку в конкретной валюте. */
export function accountTierFor(balance, currency = "crowns") {
  const n = Math.max(0, Number(balance) || 0);
  // Темерские орены используют таблицу крон; марки пересчитываются через курс к кроне
  let tableKey = currency === "orens" ? "crowns" : currency;
  let valueForTable = n;
  if (!["crowns", "florens", "ducats", "bizants", "lintars"].includes(tableKey)) {
    tableKey = "crowns";
    valueForTable = currencyToCrowns(n, currency);
  }
  let tier = BANK_TIERS[0];
  for (const t of BANK_TIERS) {
    if (valueForTable >= (t.min[tableKey] ?? 0)) tier = t;
    else break;
  }
  return tier;
}

/** Процентная ставка в месяц (%) для уровня счёта и выбранного режима начисления. */
export function interestRateFor(tier, mode = "moderate") {
  const t = tier ?? BANK_TIERS[0];
  if (mode === "bookOriginal") return t.bookOriginal;
  if (mode === "annual") return Math.round((t.bookOriginal / 12) * 100) / 100;
  return t.moderate;
}

/**
 * Посчитать начисление процентов по счёту в конкретной валюте за 1 полный месяц.
 * Правило защиты экономики: заёмные средства и внесённые внутри текущего месяца суммы НЕ приносят проценты!
 */
export function monthlyInterestFor(account, currency = "crowns", mode = "moderate") {
  const balance = Math.max(0, Number(account?.balances?.[currency]) || 0);
  const unpaidLoanPrincipal = (account?.loans ?? [])
    .filter(l => l.currency === currency && (l.totalDue - (l.paid || 0)) > 0)
    .reduce((sum, l) => sum + Math.max(0, (l.principal || 0) - (l.paid || 0)), 0);
  const intraMonth = Math.max(0, Number(account?.depositedAfterTick?.[currency]) || 0);
  const eligible = Math.max(0, balance - unpaidLoanPrincipal - intraMonth);
  const tier = accountTierFor(eligible, currency);
  const ratePct = interestRateFor(tier, mode);
  const interest = Math.floor((eligible * ratePct) / 100);
  return { currency, balance, unpaidLoanPrincipal, intraMonth, eligible, tier, ratePct, interest };
}

/** Общий эквивалент всех балансов счёта в кронах и высший уровень счёта. */
export function accountSummary(account, mode = "moderate") {
  let totalCrowns = 0;
  for (const k of CURRENCY_KEYS) {
    totalCrowns += currencyToCrowns(account?.balances?.[k] ?? 0, k);
  }
  const tier = accountTierFor(totalCrowns, "crowns");
  const ratePct = interestRateFor(tier, mode);
  return { totalCrowns: Math.round(totalCrowns), tier, ratePct };
}

/** Шпаргалка ГМа: Ограбление банка и устройство Демиплана-хранилища (Глава VI). */
export const DEMIPLANE_HEIST_GUIDE = [
  {
    title: "1. Входной зал и Мирный узел",
    text: "У входа дежурит элитная охрана; встроенный магический Мирный узел гасит враждебные намерения и подавляет открытую агрессию."
  },
  {
    title: "2. Антимагическое поле в операционном зале",
    text: "Внутри главного зала действует сплошное антимагическое поле (Энергия = 0, порталы и невидимость рассеиваются), защищающее клерков и кровавые печати."
  },
  {
    title: "3. Демиплан-хранилище (4 двери и трёхзубый замок)",
    text: "Крупные суммы (≥ 500 крон) хранятся в основном Демиплане-хранилище. Доступ к нему охраняют 4 последовательные двери и парный красно-зелёный замок, требующий одновременного поворота трёхзубым ключом."
  },
  {
    title: "4. «Тревожная кнопка» переноса здания",
    text: "При прорыве обороны управляющий активирует аварийный оберег, переносящий всё здание филиала (или хранилище целиком) в изолированный карман Демиплана до прибытия имперских/городских магов."
  }
];
