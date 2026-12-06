// Чистый движок правил модуля #5 «Массовые сражения и осады» (Siege Rules Engine — без Foundry DOM/UI).
// НЕ затрагивает стратегический BattleApp и UnitData.
// Отряды 100 ПЗ (урон толпы floor(hp/10)d6, AoE ×2, бегство <50 ПЗ СЛ 15), 4 вида осадной техники,
// аура Вражеского командира (+2/+2, гибель → массовое бегство СЛ 18), автозагрузка обороны из актёра `estate`
// и генератор штурма по Рангу владения I–V.

import { ESTATE_FORTIFICATIONS, ESTATE_TRAPS } from "../config/estate.mjs";

export const SIEGE_PHASES = [
  { num: 1, key: "attackers", label: "Фаза I — Ход атакующих",    hint: "Осадная техника (таран 4d6, требушет раз в 2 раунда), преодоление рва и штурм стен." },
  { num: 2, key: "defenders", label: "Фаза II — Ход защитников",  hint: "Срабатывание ловушек (Ямы 2d6 / Шипы 3d6) и контратаки гарнизона (+2 башни, +РБ защита)." },
  { num: 3, key: "heroes",    label: "Фаза III — Ход героев",     hint: "По 1 Геройскому действию на каждого героя партии: Командир, Авангард, Инженер, Чародей." }
];

export const SIEGE_ENGINES = {
  ram: {
    key: "ram", label: "Крытый таран", sp: 15, hp: 30, maxHp: 30,
    damage: "4d6", everyRounds: 1, target: "doors",
    effect: "4d6 урона дверям/решётке каждый раунд; полное укрытие расчёта от немагических снарядов.",
    counterLabel: "Поджечь / разбить таран", counterSkill: "crafting", counterDc: 16
  },
  mantlets: {
    key: "mantlets", label: "Тяжёлые мантелеты", sp: 10, hp: 20, maxHp: 20,
    damage: "", everyRounds: 0, target: "none", coverSp: 20,
    effect: "Дают прикрытому отряду укрытие 20 ПБ от фронтальных дальнобойных атак.",
    counterLabel: "Опрокинуть щиты", counterSkill: "physique", counterDc: 16
  },
  ladders: {
    key: "ladders", label: "Осадные лестницы и крюки", sp: 5, hp: 10, maxHp: 10,
    damage: "", everyRounds: 0, target: "wall",
    effect: "Отменяют проверку Атлетики СЛ 18 при подъёме на стены.",
    counterLabel: "Оттолкнуть лестницу (Сила СЛ 15 → 2d6)", counterSkill: "physique", counterDc: 15, counterDamage: "2d6"
  },
  trebuchet: {
    key: "trebuchet", label: "Лёгкий требушет / баллиста", sp: 10, hp: 40, maxHp: 40,
    damage: "6d6", everyRounds: 2, target: "walls", courtyardChance: 25,
    effect: "Стреляет раз в 2 осадных раунда: 6d6 урона стенам/частоколу + 25% шанс повредить пристройку во дворе.",
    counterLabel: "Диверсия (Изготовление СЛ 16)", counterSkill: "crafting", counterDc: 16
  }
};

export const HEROIC_ROLES = {
  commander: {
    key: "commander", label: "Командир", icon: "fa-solid fa-flag",
    actions: [
      { key: "rally",     label: "Сплочение",             skill: "leadership", dc: 15, desc: "Вернуть бегущий союзный отряд в строй (Лидерство против Воли / СЛ 15)." },
      { key: "formation", label: "Тактическое построение", skill: "tactics",    dc: 15, desc: "Тактика СЛ 15 → выбранному союзному отряду +3 к Атаке и Защите до конца раунда." }
    ]
  },
  vanguard: {
    key: "vanguard", label: "Авангард", icon: "fa-solid fa-swords",
    actions: [
      { key: "cleave", label: "Прорубить путь",      skill: "swordsmanship", dc: 14, desc: "3 стремительных удара ближнего боя: каждое пробитие ПБ снимает 10 ПЗ вражескому отряду!" },
      { key: "duel",   label: "Поединок с капитаном", skill: "swordsmanship", dc: 0,  desc: "Обезглавливающий удар: вызвать Вражеского командира на дуэль 1v1 (ставит осаду на паузу)." }
    ]
  },
  engineer: {
    key: "engineer", label: "Осадный инженер", icon: "fa-solid fa-wrench",
    actions: [
      { key: "repair",    label: "Экстренный ремонт",   skill: "crafting",  dc: 16, desc: "Изготовление СЛ 16 → восстановить +10 ПЗ дверям или стене/частоколу." },
      { key: "artillery", label: "Артиллерийский удар", skill: "athletics", dc: 14, desc: "Бомба / смола / залп (AoE ×2!) по выбранному атакующему отряду (4d6 × 2)." }
    ]
  },
  mage: {
    key: "mage", label: "Чародей", icon: "fa-solid fa-wand-sparkles",
    actions: [
      { key: "barrage", label: "Магический обстрел",  skill: "spellCasting",   dc: 15, desc: "Сотворение заклинаний (AoE ×2: 4d6 × 2 по отряду; +2 Энергии при Святилище прорицания)." },
      { key: "wards",   label: "Укрепление оберегов", skill: "spellCasting",   dc: 16, desc: "Сотворение заклинаний СЛ 16 → +5 к СЛ вражеских заклинаний и +5 ПБ оберегов до конца раунда." }
    ]
  }
};

/** Число костей d6 урона толпы для отряда на 100 ПЗ: 100 ПЗ → 10, 30 ПЗ → 3, 9 ПЗ → 0. */
export function mobDiceCount(hp) {
  return Math.max(0, Math.floor((Number(hp) || 0) / 10));
}

/** Формула урона толпы (`"10d6"`, `"3d6"`, `"0"`). */
export function mobDamageFormula(hp) {
  const n = mobDiceCount(hp);
  return n > 0 ? `${n}d6` : "0";
}

/** Стреляет ли требушет в этом раунде (каждый 2-й раунд: 1, 3, 5… или кратный 2 — по выбору, здесь 1, 3, 5…). */
export function trebuchetFiresThisRound(round) {
  const r = Math.max(1, Math.floor(Number(round) || 1));
  return r % 2 === 1;
}

/** Эффективная база атаки/защиты/воли отряда с учётом ауры Вражеского командира (+2/+2) и РБ защитников. */
export function effectiveSquadStats(squad, { commanderAlive = false, defenseSr = 0, watchtowers = false } = {}) {
  const isAtk = squad.side === "attacker";
  const cmdAtk = isAtk && commanderAlive ? 2 : 0;
  const cmdWill = isAtk && commanderAlive ? 2 : 0;
  const defSr = !isAtk ? (Number(defenseSr) || 0) : 0;
  const towerAtk = !isAtk && watchtowers ? 2 : 0;
  return {
    attack: (Number(squad.attackBase) || 10) + (Number(squad.tempAtkMod) || 0) + cmdAtk + towerAtk,
    defense: (Number(squad.defenseBase) || 10) + (Number(squad.tempDefMod) || 0) + defSr,
    will: (Number(squad.willBase) || 10) + cmdWill
  };
}

/**
 * Применить урон к осадного отряду (учитывает AoE ×2, ПБ и порог проверки бегства < 50 ПЗ СЛ 15).
 * Чистая функция (возвращает обновлённую копию + сводку).
 */
export function applySquadDamage(squad, rawDamage, { isAoE = false, ignoreSp = false } = {}) {
  const base = Math.max(0, Math.floor(Number(rawDamage) || 0));
  const scaled = isAoE ? base * 2 : base;
  const sp = ignoreSp ? 0 : Math.max(0, Number(squad.sp) || 0);
  const net = Math.max(0, scaled - sp);
  const prevHp = Math.max(0, Number(squad.hp) || 0);
  const nextHp = Math.max(0, prevHp - net);
  const destroyed = nextHp <= 0;
  const needsRoutCheck = !destroyed && !squad.routed && nextHp < 50;
  return {
    squad: { ...squad, hp: nextHp, routed: destroyed ? true : !!squad.routed },
    rawDamage: base,
    scaledDamage: scaled,
    spBlocked: Math.min(scaled, sp),
    netDamage: net,
    prevHp,
    nextHp,
    destroyed,
    needsRoutCheck
  };
}

/** Проверка бегства отряда (Воля + 1d10 против СЛ 15 или СЛ 18 при гибели командира). */
export function evaluateRoutRoll(willEffective, d10Total, dc = 15) {
  const total = (Number(willEffective) || 0) + (Number(d10Total) || 0);
  return { total, dc, routed: total < dc };
}

/** Создать стандартный объект отряда осады (100 ПЗ). */
export function createSiegeSquad({
  id = "", name = "Отряд", side = "attacker", hp = 100, sp = 5,
  attackBase = 12, defenseBase = 11, willBase = 11, engine = null, moatStuckRounds = 0
} = {}) {
  return {
    id: id || `sq_${Math.random().toString(36).slice(2, 9)}`,
    name, side, hp, maxHp: hp, sp, attackBase, defenseBase, willBase,
    routed: false,
    engine: engine && SIEGE_ENGINES[engine] ? { ...SIEGE_ENGINES[engine], broken: false } : null,
    tempAtkMod: 0,
    tempDefMod: 0,
    moatStuckRounds: Math.max(0, Number(moatStuckRounds) || 0)
  };
}

/**
 * Автозагрузка обороны осады из актёра «Владение» (`estate`, модуль #4).
 */
export function buildDefenseFromEstate(estate) {
  if (!estate || estate.type !== "estate") {
    return {
      estateUuid: "",
      estateName: "Укреплённая позиция",
      rank: 2,
      sr: 0,
      wallSp: 0, wallHp: 0, wallMaxHp: 0, wallFortId: "",
      doorsSp: 10, doorsHp: 20, doorsMaxHp: 20, doorsFortId: "",
      hasPortcullis: false, portcullisDc: 25,
      hasMoat: false,
      hasWatchtowers: false,
      hasMurderHoles: false,
      hasScryingSanctum: false,
      hasInfirmary: false,
      traps: [],
      defenders: [createSiegeSquad({ name: "Гарнизон защитников", side: "defender", sp: 6, attackBase: 12, defenseBase: 12, willBase: 12 })],
      initialGuards: 10
    };
  }
  const sys = estate.system;
  const d = sys.derived ?? {};
  const builtForts = (sys.fortifications ?? []).filter(f => f.status === "built");
  const findFort = key => builtForts.find(f => f.key === key);

  const stoneWall = findFort("stoneWall");
  const palisade = findFort("palisade");
  const wallFort = stoneWall ?? palisade ?? null;
  const wallCfg = wallFort ? ESTATE_FORTIFICATIONS[wallFort.key] : null;

  const reinfDoors = findFort("reinforcedDoors");
  const doorsMaxHp = reinfDoors ? (reinfDoors.maxHp ?? 45) : 20;
  const doorsHp = reinfDoors ? (reinfDoors.hp ?? doorsMaxHp) : 20;

  const traps = (sys.traps ?? [])
    .filter(t => t.armed)
    .map(t => {
      const cfg = ESTATE_TRAPS[t.key];
      return { id: t.id, key: t.key, label: cfg?.label ?? t.key, damage: cfg?.damage ?? "", dc: cfg?.dc ?? 18, triggered: false };
    });

  const guardsCount = Math.max(0, Number(d.guardsCount) || 0);
  const squadCount = guardsCount > 0 ? Math.ceil(guardsCount / 10) : 0;
  const defenders = Array.from({ length: squadCount }, (_, i) => {
    const hp = Math.min(100, Math.max(0, (guardsCount - i * 10) * 10));
    return createSiegeSquad({
      name: squadCount > 1 ? `Гарнизон владения #${i + 1}` : "Гарнизон владения",
      side: "defender",
      hp,
      sp: 6,
      attackBase: 12,
      defenseBase: 12,
      willBase: 12
    });
  });

  return {
    estateUuid: estate.uuid,
    estateName: estate.name,
    rank: d.rank ?? 1,
    sr: d.sr ?? 0,
    wallSp: wallCfg?.sp ?? 0,
    wallHp: wallFort ? (wallFort.hp ?? wallCfg?.hp ?? 0) : 0,
    wallMaxHp: wallFort ? (wallFort.maxHp ?? wallCfg?.hp ?? 0) : 0,
    wallFortId: wallFort?.id ?? "",
    wallLabel: wallCfg?.label ?? "Нет стен",
    doorsSp: 10,
    doorsHp,
    doorsMaxHp,
    doorsFortId: reinfDoors?.id ?? "",
    hasPortcullis: !!findFort("portcullis"),
    portcullisDc: 25,
    hasMoat: !!findFort("moat"),
    hasWatchtowers: !!findFort("watchtowers"),
    hasMurderHoles: !!findFort("murderHoles"),
    hasScryingSanctum: !!d.hasScryingSanctum,
    hasInfirmary: !!d.hasInfirmary,
    traps,
    defenders,
    initialGuards: guardsCount
  };
}

/**
 * Генератор эскалации штурма по Рангу владения (I–V+).
 */
export function generateAssaultByRank(rank = 2, { hasMoat = false } = {}) {
  const r = Math.max(1, Math.min(6, Math.floor(Number(rank) || 1)));
  const moat = hasMoat ? 2 : 0;
  if (r <= 2) {
    return {
      tierLabel: "Ранг I–II: Неорганизованная толпа / разбойники",
      commander: { name: "Атаман разбойников", actorUuid: "", alive: true, inDuel: false },
      attackers: [
        createSiegeSquad({ name: "Шайка мародёров (факелы)", side: "attacker", hp: 100, sp: 3, attackBase: 11, defenseBase: 10, willBase: 10, moatStuckRounds: moat }),
        createSiegeSquad({ name: "Таранный расчёт бандитов", side: "attacker", hp: 100, sp: 4, attackBase: 11, defenseBase: 10, willBase: 11, engine: "ram", moatStuckRounds: moat })
      ]
    };
  }
  if (r === 3) {
    return {
      tierLabel: "Ранг III: Головорезы Синдиката / наёмники",
      commander: { name: "Капитан наёмников", actorUuid: "", alive: true, inDuel: false },
      attackers: [
        createSiegeSquad({ name: "Штурмовики с лестницами", side: "attacker", hp: 100, sp: 8, attackBase: 13, defenseBase: 12, willBase: 12, engine: "ladders", moatStuckRounds: moat }),
        createSiegeSquad({ name: "Арбалетчики за мантелетами", side: "attacker", hp: 100, sp: 6, attackBase: 13, defenseBase: 12, willBase: 12, engine: "mantlets", moatStuckRounds: 0 }),
        createSiegeSquad({ name: "Расчёт крытого тарана", side: "attacker", hp: 100, sp: 8, attackBase: 12, defenseBase: 11, willBase: 12, engine: "ram", moatStuckRounds: moat })
      ]
    };
  }
  return {
    tierLabel: `Ранг IV–V+: Полномасштабная военная осада`,
    commander: { name: "Имперский / осадный командующий", actorUuid: "", alive: true, inDuel: false },
    attackers: [
      createSiegeSquad({ name: "Осадная батарея (требушет)", side: "attacker", hp: 100, sp: 8, attackBase: 14, defenseBase: 12, willBase: 14, engine: "trebuchet", moatStuckRounds: 0 }),
      createSiegeSquad({ name: "Тяжёлая пехота с тараном", side: "attacker", hp: 100, sp: 12, attackBase: 14, defenseBase: 13, willBase: 14, engine: "ram", moatStuckRounds: moat }),
      createSiegeSquad({ name: "Штурмовая волна (лестницы)", side: "attacker", hp: 100, sp: 10, attackBase: 14, defenseBase: 13, willBase: 13, engine: "ladders", moatStuckRounds: moat }),
      createSiegeSquad({ name: "Стрелки под мантелетами", side: "attacker", hp: 100, sp: 8, attackBase: 14, defenseBase: 12, willBase: 13, engine: "mantlets", moatStuckRounds: 0 })
    ]
  };
}
