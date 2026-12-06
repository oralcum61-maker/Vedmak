// Справочник «Журнала медика» (#1): 21 болезнь, проклятие и недуг Континента (Глава I).
// Нулевой слой (зависит только от campaign-chronicles.mjs) — безопасно импортируется из common.mjs, camp.mjs, cast.mjs, alchemy.mjs.

import { ccEnabled } from "./campaign-chronicles.mjs";

export const DISEASE_CATEGORIES = {
  epidemic: { key: "epidemic", label: "Эпидемия",            icon: "fa-solid fa-biohazard" },
  wound:    { key: "wound",    label: "Раневой",             icon: "fa-solid fa-bandage" },
  natural:  { key: "natural",  label: "Природный",           icon: "fa-solid fa-lungs" },
  curse:    { key: "curse",    label: "Проклятие",           icon: "fa-solid fa-moon" },
  extinct:  { key: "extinct",  label: "Вымерший / древний",  icon: "fa-solid fa-skull" },
  common:   { key: "common",   label: "Обыденный",           icon: "fa-solid fa-virus" }
};

export const DISEASE_VECTORS = {
  air:    "Воздух / пыль / пары",
  water:  "Вода / пища / сырость",
  wound:  "Рана / укус / кровь",
  contact: "Контакт / паразиты",
  curse:  "Проклятие / магия"
};

const ALL_EIGHT_STATS = ["int", "ref", "dex", "body", "spd", "emp", "cra", "will"];
const statMod = (stat, value) => ({ key: `system.stats.${stat}.mod`, type: "add", value });
const skillMod = (skill, value) => ({ key: `system.skills.${skill}.mod`, type: "add", value });

/**
 * Полный справочник 21 болезни (Журнал медика, Глава I).
 * Поля:
 *  - key, name, category, vector, symptoms
 *  - resistSkill, resistDc
 *  - tickHours (число часов или null), tickMode ("hours"|"daily"|"monthly"|"fullMoon"|"instant"|"exertion"|"manual")
 *  - tickDamage (формула ПЗ), tickStaDamage (формула Вын), tickText
 *  - changes (ActiveEffect system.changes), statuses (id статусов Foundry)
 *  - flags: { noNaturalHeal, noMagicHeal, halfSpd, halfMaxSta, vigorZero, mute, doubleMagicCost,
 *             staDrainsHp, hydrophobia, noRest, noMove, silverAversion, sunlightBurn, bloodThirst, comaRisk }
 *  - cureSkill, cureDc, cureTarget (число успехов), cureConsecutive (нужны подряд), cureText
 */
export const DISEASES = {
  blackDeath: {
    key: "blackDeath", name: "Чёрная смерть", category: "epidemic", vector: "contact",
    img: "icons/magic/unholy/hand-fire-skeleton-pink.webp",
    symptoms: "Тёмные бубоны, тошнота, стремительная лихорадка и ядовитый бред.",
    resistSkill: "endurance", resistDc: 16,
    tickHours: 24, tickMode: "hours", tickDamage: "3d6", tickText: "Каждые 24 ч: 3d6 урона ядом мимо брони.",
    statuses: ["nauseated"], changes: [], flags: {},
    cureSkill: "healingHands", cureDc: 16, cureTarget: 1, cureConsecutive: false,
    cureText: "Целительные руки (Хирургия) СЛ 16 + собачья петрушка и грибы-шибальцы (провал: 1d6 шока)."
  },
  catriona: {
    key: "catriona", name: "Чума Катрионы", category: "epidemic", vector: "contact",
    img: "icons/magic/unholy/orb-colllecting-energy-green.webp",
    symptoms: "Кровохарканье, стремительное истощение, раны не затягиваются ни сном, ни магией.",
    resistSkill: "endurance", resistDc: 18,
    tickHours: 24, tickMode: "daily", tickDamage: "", tickText: "Ежедневно: блокирует естественное и магическое исцеление; требуется 3 успешных дня лечения подряд.",
    statuses: [], changes: [statMod("ref", -2), statMod("dex", -2)],
    flags: { noNaturalHeal: true, noMagicHeal: true },
    cureSkill: "healingHands", cureDc: 18, cureTarget: 3, cureConsecutive: true,
    cureText: "Целительные руки СЛ 18 + паутинник и ласточкина трава (3 успеха подряд, по 1 в день)."
  },
  blueDeath: {
    key: "blueDeath", name: "Синяя смерть", category: "epidemic", vector: "water",
    img: "icons/consumables/potions/bottle-corked-blue.webp",
    symptoms: "Посинение кожи, обезвоживание, полный разрыв связи с Энергией.",
    resistSkill: "endurance", resistDc: 16,
    tickHours: 12, tickMode: "hours", tickDamage: "1d6", tickStaDamage: "1d6",
    tickText: "Каждые 12 ч: −1d6 Вын и −1d6 ПЗ (при Вын 0 → кома); Энергия падает до 0.",
    statuses: [], changes: [], flags: { vigorZero: true },
    cureSkill: "alchemy", cureDc: 15, cureTarget: 1, cureConsecutive: false,
    cureText: "Алхимия СЛ 15 (солевой отвар с корнем дринго, 48 часов покоя)."
  },
  tetanus: {
    key: "tetanus", name: "Столбняк (Тризм)", category: "wound", vector: "wound",
    img: "icons/commodities/metal/fragments-steel-barbed.webp",
    symptoms: "Спазм челюсти (немота), судороги спины и шеи после загрязнённой раны.",
    resistSkill: "endurance", resistDc: 15,
    tickHours: 72, tickMode: "hours", tickDamage: "",
    tickText: "Через 72 ч без лечения: Стойкость СЛ 18 или критическое ранение в туловище.",
    statuses: [], changes: [], flags: { mute: true },
    cureSkill: "firstAid", cureDc: 14, cureTarget: 1, cureConsecutive: false,
    cureText: "Сразу: Первая помощь СЛ 14 + алкоголь; позже: Алхимия СЛ 16 (зелёная плесень + корень мандрагоры)."
  },
  chokeGem: {
    key: "chokeGem", name: "Удушающий самоцвет (Силикоз)", category: "natural", vector: "air",
    img: "icons/commodities/materials/bowl-powder-grey.webp",
    symptoms: "Каменная пыль в лёгких, тяжёлая одышка, скорость снижена вдвое.",
    resistSkill: "endurance", resistDc: 15,
    tickHours: null, tickMode: "exertion", tickDamage: "",
    tickText: "При больших затратах Вын: Стойкость СЛ 15 или Дезориентация на 1 раунд.",
    statuses: [], changes: [], flags: { halfSpd: true },
    cureSkill: "healingHands", cureDc: 15, cureTarget: 7, cureConsecutive: false,
    cureText: "Целительные руки СЛ 15 (7 дней паровых ингаляций с ностриксом и вороньим глазом)."
  },
  fireGrain: {
    key: "fireGrain", name: "Огненное зерно (Эрготизм)", category: "natural", vector: "water",
    img: "icons/consumables/plants/dried-herb-bundle-brown.webp",
    symptoms: "Жгучие галлюцинации и почернение конечностей от заражённой ржи.",
    resistSkill: "endurance", resistDc: 14,
    tickHours: 48, tickMode: "hours", tickDamage: "2d6",
    tickText: "Через 48 ч: 2d6 урона в случайную конечность (при 0 ПЗ — гангрена/потеря).",
    statuses: ["hallucinating"], changes: [], flags: {},
    cureSkill: "healingHands", cureDc: 18, cureTarget: 1, cureConsecutive: false,
    cureText: "Рвотное средство сразу; при гангрене — Целительные руки (Хирургия) СЛ 18."
  },
  lycanavirus: {
    key: "lycanavirus", name: "Ликанавирус", category: "curse", vector: "curse",
    img: "icons/magic/perception/eye-ringed-glow-angry-red.webp",
    symptoms: "Звериная ярость, отвращение к серебру, приступы бешенства под полной луной.",
    resistSkill: "endurance", resistDc: 18,
    tickHours: null, tickMode: "fullMoon", tickDamage: "",
    tickText: "В Полнолуние: проверка Воли СЛ 18 или неконтролируемое Неистовство!",
    statuses: [], changes: [skillMod("brawling", 2)], flags: { silverAversion: true },
    cureSkill: "hexWeaving", cureDc: 20, cureTarget: 1, cureConsecutive: false,
    cureText: "Ритуал с аконитом: Наведение порчи СЛ 20 или Алхимия СЛ 20."
  },
  dancingPlague: {
    key: "dancingPlague", name: "Плясовая чума", category: "curse", vector: "curse",
    img: "icons/magic/unholy/beams-impact-pink.webp",
    symptoms: "Неудержимые конвульсивные пляски до изнеможения; сон не приносит покоя.",
    resistSkill: "resistCoercion", resistDc: 16,
    tickHours: 1, tickMode: "hours", tickDamage: "", tickStaDamage: "2d6",
    tickText: "Каждый 1 ч бодрствования: 2d6 урона Вын; обычный отдых не восстанавливает силы.",
    statuses: [], changes: [], flags: { noMove: true, noRest: true },
    cureSkill: "firstAid", cureDc: 16, cureTarget: 1, cureConsecutive: false,
    cureText: "Усыпить (Сомна / снотворное) + Первая помощь СЛ 16 (нюхательные соли и успокаивающие травы)."
  },
  sanguinavirus: {
    key: "sanguinavirus", name: "Сангвинавирус", category: "extinct", vector: "wound",
    img: "icons/commodities/materials/bowl-liquid-red.webp",
    symptoms: "Ожоги от солнечного света, жажда свежей крови; без крови через 24 ч все параметры −2.",
    resistSkill: "endurance", resistDc: 18,
    tickHours: 24, tickMode: "hours", tickDamage: "",
    tickText: "Солнце: 1d6/раунд. 24 ч без свежей крови → −2 ко всем параметрам. Излечимо только первые 72 ч!",
    statuses: [], changes: [], flags: { sunlightBurn: "1d6", bloodThirst: true },
    cureSkill: "healingHands", cureDc: 20, cureTarget: 1, cureConsecutive: false,
    cureText: "Только первые 72 ч: здоровый донор + Хирургия СЛ 20 + сыворотка (вербена + корень мандрагоры)."
  },
  crimsonMist: {
    key: "crimsonMist", name: "Алый туман", category: "extinct", vector: "air",
    img: "icons/magic/unholy/beam-ringed-impact-purple.webp",
    symptoms: "Кровавое марево в лёгких: максимальная Выносливость вдвое ниже, магия стоит вдвое дороже.",
    resistSkill: "endurance", resistDc: 16,
    tickHours: 24, tickMode: "daily", tickDamage: "",
    tickText: "Ежедневный уход в течение 3 дней; макс. Вын ×0,5 и двойная цена заклинаний.",
    statuses: [], changes: [], flags: { halfMaxSta: true, doubleMagicCost: true },
    cureSkill: "healingHands", cureDc: 16, cureTarget: 3, cureConsecutive: false,
    cureText: "Чистый воздух + Целительные руки СЛ 16 (3 дня, ласточкина трава + паутинник)."
  },
  sweatingSickness: {
    key: "sweatingSickness", name: "Потливая горячка", category: "extinct", vector: "air",
    img: "icons/consumables/potions/bottle-pear-corked-blue.webp",
    symptoms: "Мгновенный обморочный пот, обнуление Выносливости и риск комы (смерть через 1d4 дня).",
    resistSkill: "endurance", resistDc: 15,
    tickHours: 24, tickMode: "hours", tickDamage: "",
    tickText: "Мгновенно: Вын → 0 + Стойкость СЛ 16 или кома (смерть через 1d4 дней).",
    statuses: [], changes: [], flags: { comaRisk: true },
    cureSkill: "alchemy", cureDc: 15, cureTarget: 1, cureConsecutive: false,
    cureText: "Ледяные ванны или стимуляторы (Алхимия СЛ 15) до наступления комы."
  },
  rabies: {
    key: "rabies", name: "Бешенство (Лисса)", category: "extinct", vector: "wound",
    img: "icons/magic/perception/eye-slit-pink.webp",
    symptoms: "Водобоязнь (невозможно пить эликсиры и входить в воду), пена, неизбежное неистовство.",
    resistSkill: "endurance", resistDc: 16,
    tickHours: 24, tickMode: "hours", tickDamage: "",
    tickText: "Через 1d6 дней после симптомов → Неистовство и смерть. Нельзя пить эликсиры!",
    statuses: [], changes: [], flags: { hydrophobia: true },
    cureSkill: "alchemy", cureDc: 18, cureTarget: 1, cureConsecutive: false,
    cureText: "Только до появления симптомов: прижечь рану + вакцина Алхимия СЛ 18."
  },
  smallpox: {
    key: "smallpox", name: "Оспа", category: "common", vector: "contact",
    img: "icons/commodities/biological/eye-brown.webp",
    symptoms: "Гнойная сыпь, жар (−2 ко всем 8 базовым параметрам), риск слепоты и глубоких рубцов.",
    resistSkill: "endurance", resistDc: 16,
    tickHours: 168, tickMode: "hours", tickDamage: "",
    tickText: "Через 7 дней: 25% шанс необратимой слепоты; после выздоровления −2 Эмп от рубцов.",
    statuses: [], changes: ALL_EIGHT_STATS.map(st => statMod(st, -2)), flags: {},
    cureSkill: "firstAid", cureDc: 15, cureTarget: 1, cureConsecutive: false,
    cureText: "Карантин + ежедневная Первая помощь СЛ 15 (мази и плоды балиссы)."
  },
  diphtheria: {
    key: "diphtheria", name: "Дифтерия", category: "common", vector: "air",
    img: "icons/magic/unholy/hands-praying-fire-green.webp",
    symptoms: "Плёнки в горле, удушье, потеря голоса (немота) и ежедневный прямой урон.",
    resistSkill: "endurance", resistDc: 15,
    tickHours: 24, tickMode: "hours", tickDamage: "2d6",
    tickText: "Каждые 24 ч: 2d6 прямого урона ПЗ; немота блокирует вербальную магию.",
    statuses: [], changes: [], flags: { mute: true },
    cureSkill: "healingHands", cureDc: 16, cureTarget: 1, cureConsecutive: false,
    cureText: "Целительные руки (Хирургия) СЛ 16 (провал: сильное внутреннее кровотечение)."
  },
  dysentery: {
    key: "dysentery", name: "Дизентерия", category: "common", vector: "water",
    img: "icons/consumables/drinks/alcohol-jar-spirits-gray.webp",
    symptoms: "Жестокие спазмы, постоянная тошнота, упадок реакции и скорости.",
    resistSkill: "endurance", resistDc: 14,
    tickHours: null, tickMode: "manual", tickDamage: "",
    tickText: "Постоянно: Тошнота, Скор −3, Реа −3.",
    statuses: ["nauseated"], changes: [statMod("spd", -3), statMod("ref", -3)], flags: {},
    cureSkill: "healingHands", cureDc: 14, cureTarget: 1, cureConsecutive: false,
    cureText: "Голодание, кипячёная вода + Целительные руки СЛ 14 (одуванчик, омела)."
  },
  leprosy: {
    key: "leprosy", name: "Проказа (Лепра)", category: "common", vector: "contact",
    img: "icons/commodities/bones/skull-bird-grey.webp",
    symptoms: "Онемение тканей (игнорирование штрафов ранений!) и медленное разрушение тела.",
    resistSkill: "endurance", resistDc: 13,
    tickHours: null, tickMode: "monthly", tickDamage: "1d4",
    tickText: "Каждый 1 месяц: максимальные ПЗ навсегда уменьшаются на 1d4; игнорирует штрафы ранений.",
    statuses: [], changes: [{ key: "system.fx.ignoreWound", type: "add", value: 1 }], flags: { permanentHpLoss: true },
    cureSkill: "alchemy", cureDc: 18, cureTarget: 1, cureConsecutive: false,
    cureText: "Неизлечима; остановка развития — Алхимия СЛ 18 (печень тролля)."
  },
  malaria: {
    key: "malaria", name: "Малярия", category: "common", vector: "contact",
    img: "icons/commodities/biological/antenna-yellow.webp",
    symptoms: "Приступы озноба каждые 1d4 ч (Ошеломление, −2 Ближний бой / Стрельба из лука).",
    resistSkill: "endurance", resistDc: 14,
    tickHours: 4, tickMode: "hours", tickDamage: "",
    tickText: "Каждые 1d4 ч: 1 ч Ошеломления и −2 к Ближнему бою/Луку; тяжёлый случай — Воля СЛ 15/день.",
    statuses: ["staggered"], changes: [skillMod("melee", -2), skillMod("archery", -2)], flags: {},
    cureSkill: "alchemy", cureDc: 14, cureTarget: 1, cureConsecutive: false,
    cureText: "Хинная кора (Выживание СЛ 15) + отвар (Алхимия СЛ 14)."
  },
  scurvy: {
    key: "scurvy", name: "Цинга", category: "common", vector: "water",
    img: "icons/consumables/plants/cilantro-parsley-herb-leaf-green.webp",
    symptoms: "Кровоточащие дёсны, незаживающие раны; при тяжёлом усилии открывается кровотечение.",
    resistSkill: "endurance", resistDc: 14,
    tickHours: null, tickMode: "exertion", tickDamage: "",
    tickText: "Блокирует естественное и магическое исцеление; при серьёзном усилии → Кровотечение.",
    statuses: [], changes: [], flags: { noNaturalHeal: true, noMagicHeal: true },
    cureSkill: "healingHands", cureDc: 12, cureTarget: 1, cureConsecutive: false,
    cureText: "Правильный рацион (цитрусовые, сырое мясо) или Целительные руки СЛ 12."
  },
  consumption: {
    key: "consumption", name: "Чахотка (Туберкулёз)", category: "common", vector: "air",
    img: "icons/magic/perception/hand-eye-black.webp",
    symptoms: "Изнурительный кашель с кровью: каждая потраченная единица Выносливости отнимает столько же ПЗ!",
    resistSkill: "endurance", resistDc: 15,
    tickHours: null, tickMode: "exertion", tickDamage: "",
    tickText: "При трате Выносливости герой теряет равное число ПЗ!",
    statuses: [], changes: [], flags: { staDrainsHp: true },
    cureSkill: "healingHands", cureDc: 16, cureTarget: 1, cureConsecutive: false,
    cureText: "Месяцы покоя в горном воздухе + Целительные руки СЛ 16."
  },
  typhoid: {
    key: "typhoid", name: "Брюшной тиф", category: "common", vector: "water",
    img: "icons/consumables/drinks/alcohol-spirits-bottle-green.webp",
    symptoms: "Высокий жар, помутнение зрения (Слепота + Ошеломление), при стрессе — галлюцинации.",
    resistSkill: "endurance", resistDc: 15,
    tickHours: 24, tickMode: "daily", tickDamage: "",
    tickText: "Приступы жара (Слепота + Ошеломление); стресс вызывает Галлюцинации; 14 дней лечения.",
    statuses: ["blind", "staggered"], changes: [], flags: {},
    cureSkill: "healingHands", cureDc: 15, cureTarget: 14, cureConsecutive: false,
    cureText: "Целительные руки СЛ 15 (14 дней, восполнение жидкости и жаропонижающие)."
  },
  syphilis: {
    key: "syphilis", name: "Сифилис", category: "common", vector: "contact",
    img: "icons/commodities/materials/bowl-powder-teal.webp",
    symptoms: "Медленное поражение нервной системы: каждый месяц Эмп и Рем навсегда падают на 1.",
    resistSkill: "endurance", resistDc: 14,
    tickHours: null, tickMode: "monthly", tickDamage: "",
    tickText: "Каждый 1 месяц: −1 к Эмп и −1 к Рем навсегда.",
    statuses: [], changes: [], flags: { monthlyStatDrain: true },
    cureSkill: "healingHands", cureDc: 16, cureTarget: 1, cureConsecutive: false,
    cureText: "Препараты ртути (3d6 урона ядом пациенту) + Целительные руки СЛ 16."
  }
};

export const DISEASE_LIST = Object.values(DISEASES);

/** Найти описание болезни по ключу. */
export function diseaseDef(key) {
  return DISEASES[String(key ?? "")] ?? null;
}

/**
 * Собрать активные механические флаги всех болезней на актёре.
 * При выключенном `medicsLedger` возвращает пустой объект (0 влияния на RAW).
 */
export function aggregateDiseaseFlags(actor) {
  const empty = {
    active: false, count: 0, diseases: [],
    noNaturalHeal: false, noMagicHeal: false, halfSpd: false, halfMaxSta: false,
    vigorZero: false, mute: false, doubleMagicCost: false, staDrainsHp: false,
    hydrophobia: false, noRest: false, noMove: false, silverAversion: false,
    sunlightBurn: "", bloodThirst: false, comaRisk: false
  };
  if (!ccEnabled("medicsLedger") || !actor?.effects) return empty;
  const out = { ...empty, diseases: [] };
  for (const ef of actor.effects) {
    if (ef.disabled) continue;
    const d = ef.flags?.vedmak?.disease;
    if (!d?.key) continue;
    const def = DISEASES[d.key];
    if (!def) continue;
    out.active = true;
    out.count++;
    out.diseases.push({ effectId: ef.id, key: d.key, def, state: d });
    for (const [fk, fv] of Object.entries(def.flags ?? {})) {
      if (fv) out[fk] = fv;
    }
  }
  return out;
}

/**
 * Вычислить сработавшие тики болезней актёра при сдвиге времени мира (чистая функция для Пульса Календаря и тестов).
 * Поддерживает защиту от повторных уведомлений (`lastNotifiedTickAt` / `lastNotifiedMoonDay` / `lastNotifiedMonthKey`)
 * и подсчёт пропущенных тиков при крупных скачках времени.
 */
export function diseaseDueTicks(actor, prevWorldTime, nextWorldTime, {
  isFullMoon = false, fullMoonDay = null, monthChanged = false, monthKey = ""
} = {}) {
  const due = [];
  if (!ccEnabled("medicsLedger") || !actor?.effects || nextWorldTime <= prevWorldTime) return due;
  for (const ef of actor.effects) {
    if (ef.disabled) continue;
    const d = ef.flags?.vedmak?.disease;
    if (!d?.key) continue;
    const def = DISEASES[d.key];
    if (!def) continue;
    if (def.tickMode === "fullMoon" && isFullMoon) {
      if (fullMoonDay !== null && d.lastNotifiedMoonDay === fullMoonDay) continue;
      due.push({
        actor, effect: ef, def, kind: "fullMoon",
        notifyPatch: fullMoonDay !== null ? { "flags.vedmak.disease.lastNotifiedMoonDay": fullMoonDay } : null,
        label: "Полнолуние — Воля СЛ 18!"
      });
      continue;
    }
    if (def.tickMode === "monthly" && monthChanged) {
      if (monthKey && d.lastNotifiedMonthKey === monthKey) continue;
      due.push({
        actor, effect: ef, def, kind: "monthly",
        notifyPatch: monthKey ? { "flags.vedmak.disease.lastNotifiedMonthKey": monthKey } : null,
        label: def.tickText
      });
      continue;
    }
    if (def.tickHours > 0) {
      const interval = def.tickHours * 3600;
      const anchor = Number(d.lastTickAt ?? d.contractedAt ?? prevWorldTime) || 0;
      const elapsed = nextWorldTime - anchor;
      if (elapsed >= interval) {
        const ticks = Math.floor(elapsed / interval);
        const slotAt = anchor + ticks * interval;
        const prevNotified = Number(d.lastNotifiedTickAt ?? 0) || 0;
        if (prevNotified >= slotAt) continue;
        due.push({
          actor, effect: ef, def, kind: "interval",
          count: ticks,
          slotAt,
          notifyPatch: { "flags.vedmak.disease.lastNotifiedTickAt": slotAt },
          label: ticks > 1 ? `${def.tickText} (накопилось тиков: ${ticks})` : def.tickText
        });
      }
    }
  }
  return due;
}
