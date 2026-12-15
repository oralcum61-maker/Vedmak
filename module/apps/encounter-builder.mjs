// Конструктор столкновений (ведущий): подбор существ из бестиария, оценка угрозы против партии,
// выставление жетонов сеткой на сцену, запуск боя с броском инициативы и шёпот-сводка с уязвимостями.

import { MONSTER_CLASSES, THREAT_COMPLEXITY, THREAT_DIFFICULTY, MATERIAL_WEAKNESS } from "../data/actor/monster.mjs";
import { BOOK_METEORITE_CLASSES, BOOK_SILVER_CLASSES } from "../config/combat.mjs";
import { setWorldSetting } from "../core/sockets.mjs";
import { compareRu, esc, normName, once, plural, refuse, worldSetting } from "../util.mjs";
import { spawnPlacementFor } from "../core/levels.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export function readEncounterPresets() {
  try {
    const raw = game.settings.get("vedmak", "encounterPresets");
    const list = Array.isArray(raw?.list) ? raw.list : (Array.isArray(raw) ? raw : []);
    return foundry.utils.deepClone(list).filter(p => p && typeof p === "object" && p.id && p.name && Array.isArray(p.items));
  } catch {
    return [];
  }
}

async function saveEncounterPresets(list) {
  try {
    return await setWorldSetting("encounterPresets", { list });
  } catch (err) {
    console.warn("vedmak | encounterPresets save failed:", err);
    ui.notifications?.warn?.("Не удалось сохранить пресеты столкновений.");
    return null;
  }
}

function actorToCatalogEntry(actor, { fromWorld = !actor?.pack } = {}) {
  const sys = actor?.system ?? {};
  const isMonster = actor?.type === "monster";
  const cls = isMonster ? (sys.monsterClass ?? "humanoid") : "humanoid";
  const complexity = isMonster ? (sys.threat?.complexity ?? "simple") : "medium";
  const difficulty = isMonster ? (sys.threat?.difficulty ?? "easy") : "uncommon";
  const hp = Number(sys.hp?.max ?? sys.hp?.value ?? 0) || 0;
  const bounty = isMonster ? (Number(sys.bounty ?? 0) || 0) : 0;
  const armor = isMonster ? (Number(sys.armor ?? 0) || 0) : 0;
  const classLabel = isMonster ? (MONSTER_CLASSES[cls] ?? cls) : (sys.profession?.name || "НИП");
  const folderName = actor?.folder?.name ?? "";
  return {
    uuid: actor.uuid,
    name: actor.name,
    img: actor.img || "systems/vedmak/assets/fan/monsters/mons-wraith.webp",
    fromWorld: !!fromWorld,
    actorType: actor.type,
    folderName,
    monsterClass: cls,
    classLabel,
    complexity,
    complexityLabel: THREAT_COMPLEXITY[complexity] ?? complexity,
    difficulty,
    difficultyLabel: THREAT_DIFFICULTY[difficulty] ?? difficulty,
    hp,
    bounty,
    armor,
    search: normName(`${actor.name} ${classLabel} ${folderName}`)
  };
}

const COMPLEXITY_WEIGHT = { simple: 1.0, medium: 2.2, complex: 4.0 };
const DIFFICULTY_MULT = { easy: 0.85, uncommon: 1.0, hard: 1.4 };

/** Пресеты масштабирования врагов при выставлении на сцену (PLAN 4.363). */
export const ENCOUNTER_SCALES = {
  normal:  { label: "Обычный",   short: "",          hpMult: 1.0,  startHpPct: 1.0, armorDelta: 0, statDelta: 0, threatMult: 1.0 },
  minion:  { label: "Массовка",  short: "Массовка",  hpMult: 0.5,  startHpPct: 1.0, armorDelta: -1, statDelta: -2, threatMult: 0.6 },
  wounded: { label: "Раненый",   short: "Раненый",   hpMult: 1.0,  startHpPct: 0.6, armorDelta: 0, statDelta: -1, threatMult: 0.8 },
  elite:   { label: "Матёрый",   short: "Матёрый",   hpMult: 1.3,  startHpPct: 1.0, armorDelta: 2, statDelta: 2, threatMult: 1.35 },
  boss:    { label: "Вожак",     short: "Вожак",     hpMult: 1.75, startHpPct: 1.0, armorDelta: 3, statDelta: 3, threatMult: 1.85 }
};

/** Биомы Континента для фильтрации каталога (совместимы с vedmak-map и continent-bridge.mjs). */
export const ENCOUNTER_BIOMES = {
  north_wild: {
    label: "Северные тракты и леса",
    classes: ["necrophage", "beast", "relict", "cursed", "insectoid", "humanoid"],
    hints: /волк|некер|гул|альгул|эндриаг|полуден|призрак|леш|оборотен|грифон|разбой|бандит|баргест|утоп/i
  },
  frontline: {
    label: "Линия фронта",
    classes: ["humanoid", "necrophage", "specter", "beast"],
    hints: /солдат|дезертир|разбой|бандит|наём|гул|альгул|гнилец|призрак|трупоед|волк|ворон/i
  },
  brokilon: {
    label: "Брокилон и древние пущи",
    classes: ["relict", "beast", "hybrid", "insectoid"],
    hints: /леш|древ|волк|медве|эндриаг|арахноморф|спригган|археспор|сильван|бес|чорт|вепрь/i
  },
  mountains: {
    label: "Горы, перевалы и пещеры",
    classes: ["draconid", "ogroid", "hybrid", "elementa", "beast"],
    hints: /тролл|гарпи|виверн|грифон|василиск|циклоп|велик|голем|гаргул|дракон|медве|некер|мантикор|эрини/i
  },
  swamp: {
    label: "Болота, топи и заводи",
    classes: ["necrophage", "insectoid", "relict", "specter"],
    hints: /утоп|водн|болот|туман|баб|кикимор|гнилец|гул|альгул|призрак|полуноч|бес|яга|пиявк/i
  },
  sea_skellige: {
    label: "Море, побережье и Скеллиге",
    classes: ["hybrid", "necrophage", "specter", "beast"],
    hints: /сирен|эхидн|утоп|водн|кракен|призрак|моряк|пират|медве|берсерк|гарпи|эрини/i
  },
  south_empire: {
    label: "Нильфгаард и Туссент",
    classes: ["vampire", "insectoid", "relict", "cursed", "hybrid", "humanoid"],
    hints: /вампир|брукс|альп|гаркаин|фледер|катакан|экимм|сколопендр|археспор|шарлей|вихт|баргест|грифон|рыцар|солдат/i
  },
  desert_east: {
    label: "Корат, Зеррикания и Офир",
    classes: ["draconid", "insectoid", "elementa", "hybrid", "specter"],
    hints: /мантикор|скорпион|виверн|василиск|ифрит|джинн|песчан|арахн|сколопендр|баргест|призрак|дракон|кокатрикс/i
  },
  steppe: {
    label: "Степи и предгорья Хакланда",
    classes: ["beast", "hybrid", "necrophage", "draconid"],
    hints: /волк|варг|грифон|мантикор|гул|альгул|полуден|баргест|разбой|налёт|виверн/i
  },
  taiga: {
    label: "Северная тайга и кряжи",
    classes: ["beast", "ogroid", "relict", "cursed", "specter"],
    hints: /волк|медве|леш|вендиг|оборотен|тролл|велик|ледян|бес|чорт|призрак|некер/i
  }
};

const BIOME_ALIASES = {
  forest: "north_wild",
  coast: "sea_skellige",
  skellige: "sea_skellige",
  toussaint: "south_empire",
  nilfgaard: "south_empire",
  desert: "desert_east",
  jungle: "desert_east",
  korath: "desert_east",
  zerrikania: "desert_east",
  ofir: "desert_east"
};

/** Привести ключ или название биома (из vedmak-map или continent-bridge) к ключу ENCOUNTER_BIOMES. */
export function resolveEncounterBiome(biome) {
  const k = String(biome ?? "").trim().toLowerCase();
  if (!k) return "";
  if (ENCOUNTER_BIOMES[k]) return k;
  if (BIOME_ALIASES[k]) return BIOME_ALIASES[k];
  if (/болот|топ|велен/.test(k)) return "swamp";
  if (/скеллиг|мор|побереж|остров/.test(k)) return "sea_skellige";
  if (/гор|перевал|махакам|пещер/.test(k)) return "mountains";
  if (/брокилон|пущ/.test(k)) return "brokilon";
  if (/фронт|войн/.test(k)) return "frontline";
  if (/пустын|корат|зеррикан|офир/.test(k)) return "desert_east";
  if (/туссент|нильфгаард|юг/.test(k)) return "south_empire";
  if (/степ|хакланд/.test(k)) return "steppe";
  if (/тайг|ковир/.test(k)) return "taiga";
  if (/лес|тракт|дорог/.test(k)) return "north_wild";
  return "";
}

const SUSCEPT_LABELS = {
  fire: "Огонь", silver: "Серебро", meteorite: "Метеоритная сталь", dimeritium: "Двимерит",
  poison: "Яды", bleeding: "Кровотечение", cold: "Холод", frost: "Мороз",
  slashing: "Режущий", piercing: "Колющий", bludgeoning: "Дробящий", elemental: "Стихийный",
  specterOil: "Масло против духов", necrophageOil: "Масло против трупоедов",
  vampireOil: "Масло против вампиров", cursedOil: "Масло против проклятых",
  beastOil: "Масло против зверей", hybridOil: "Масло против гибридов",
  insectoidOil: "Масло против инсектоидов", ogroidOil: "Масло против огров",
  relictOil: "Масло против реликтов", draconidOil: "Масло против драконидов",
  elementaOil: "Масло против духов стихий", hangedMansVenom: "Яд повешенного",
  moondust: "Лунная пыль", yrden: "Ирден", igni: "Игни", aard: "Аард", axii: "Аксий",
  grapeshot: "Картечь", samum: "Самум", northernWind: "Северный ветер",
  dancingStar: "Танцующая звезда", devilsPuffball: "Чёртов гриб", dragonsDream: "Сон дракона"
};

/** Живые персонажи партии (управляемые игроками). */
export function livePartyActors() {
  const chars = game?.actors?.filter(a => a.type === "character" && a.hasPlayerOwner) ?? [];
  const alive = chars.filter(a => (a.system?.hp?.value ?? 1) > 0 && !a.statuses?.has("dead"));
  return alive.length ? alive : chars;
}

/**
 * Чистая оценка угрозы столкновения для ведущего.
 * @param {Array<object>} entries — записи состава ({ count, complexity, difficulty, bounty, hp } или с вложенным threat/system)
 * @param {number} [partyCount] — число живых персонажей партии
 */
export function evaluateEncounter(entries = [], partyCount = null) {
  const list = Array.isArray(entries) ? entries : [];
  const party = livePartyActors();
  const resolvedParty = Number.isFinite(Number(partyCount)) && Number(partyCount) > 0
    ? Math.floor(Number(partyCount))
    : Math.max(1, party.length || 4);

  // Реальная боевая мощь партии (средние ПЗ, ПБ туловища и лучший боевой навык)
  let partyAvgHp = 35;
  let partyAvgSp = 8;
  let partyAvgCombat = 12;
  if (party.length) {
    partyAvgHp = Math.round(party.reduce((s, a) => s + (Number(a.system?.hp?.max) || 35), 0) / party.length);
    partyAvgSp = Math.round(party.reduce((s, a) => s + (Number(a.system?.derived?.armor?.torso?.sp) || 0), 0) / party.length);
    partyAvgCombat = Math.round(party.reduce((s, a) => {
      const sk = a.system?.skills ?? {};
      const best = Math.max(sk.swordsmanship?.base ?? 0, sk.melee?.base ?? 0, sk.brawling?.base ?? 0, sk.archery?.base ?? 0, sk.crossbow?.base ?? 0, sk.spellCasting?.base ?? 0, 10);
      return s + best;
    }, 0) / party.length);
  }
  const powerFactor = Math.max(0.75, Math.min(1.65,
    (partyAvgHp / 35) * 0.4 + ((partyAvgSp + 10) / 18) * 0.25 + (partyAvgCombat / 12) * 0.35
  ));

  const counts = { simple: 0, medium: 0, complex: 0 };
  let totalEnemies = 0;
  let totalBounty = 0;
  let totalHp = 0;
  let score = 0;

  for (const raw of list) {
    if (!raw) continue;
    const count = Math.max(0, Math.floor(Number(raw.count ?? 1) || 0));
    if (!count) continue;
    const threat = raw.threat ?? raw.system?.threat ?? {};
    const complexity = raw.complexity ?? threat.complexity ?? "simple";
    const difficulty = raw.difficulty ?? threat.difficulty ?? "easy";
    const scaleKey = ENCOUNTER_SCALES[raw.scale] ? raw.scale : "normal";
    const sc = ENCOUNTER_SCALES[scaleKey];
    const bounty = Math.max(0, Number(raw.bounty ?? raw.system?.bounty ?? 0) || 0);
    const baseHp = Math.max(0, Number(raw.hp ?? raw.system?.hp?.max ?? raw.system?.hp?.value ?? 0) || 0);
    const effHp = Math.max(1, Math.round(baseHp * sc.hpMult * sc.startHpPct));

    totalEnemies += count;
    totalBounty += bounty * count;
    totalHp += effHp * count;
    if (complexity in counts) counts[complexity] += count;
    else counts.simple += count;

    const baseW = COMPLEXITY_WEIGHT[complexity] ?? 1.0;
    const diffM = DIFFICULTY_MULT[difficulty] ?? 1.0;
    score += count * baseW * diffM * sc.threatMult;
  }

  // Перевес в действиях (когда врагов заметно больше героев) повышает опасность
  if (totalEnemies > resolvedParty * 1.5) score *= 1.15;
  score = Math.round(score * 100) / 100;
  const ratio = Math.round((score / (resolvedParty * powerFactor)) * 100) / 100;

  let verdict = "Нет противников";
  let level = "empty";
  if (totalEnemies > 0) {
    if (ratio < 1.0) { verdict = "Лёгкая стычка"; level = "easy"; }
    else if (ratio < 2.0) { verdict = "Равный бой"; level = "fair"; }
    else if (ratio < 3.5) { verdict = "Опасная схватка"; level = "hard"; }
    else { verdict = "Смертельная угроза"; level = "deadly"; }
  }

  return {
    totalEnemies,
    totalBounty: Math.round(totalBounty),
    totalHp: Math.round(totalHp),
    partyCount: resolvedParty,
    partyAvgHp,
    partyAvgSp,
    partyAvgCombat,
    powerFactor: Math.round(powerFactor * 100) / 100,
    counts,
    score,
    ratio,
    verdict,
    level
  };
}

/** Найти или создать папку актёров «Столкновения». */
async function ensureEncounterFolder(folderName = "Столкновения") {
  const existing = game.folders.find(f => f.type === "Actor" && f.name === folderName);
  if (existing) return existing;
  return Folder.create({ name: folderName, type: "Actor", color: "#5a2f2b" });
}

/**
 * Импортировать актёра бестиария в папку «Столкновения» или переиспользовать уже существующего
 * актёра мира (по compendiumSource или имени в папке/мире), чтобы не плодить дубли.
 */
async function resolveOrImportActor(uuid, folder) {
  const bySource = game.actors.find(a => a._stats?.compendiumSource === uuid);
  if (bySource) return bySource;

  const src = await fromUuid(uuid);
  if (!src) return null;

  // Уже в мире (не в компендиуме)
  if (!src.pack && game.actors.has(src.id)) return src;

  const targetName = normName(src.name);
  const inFolder = game.actors.find(a => a.folder?.id === folder.id && normName(a.name) === targetName);
  if (inFolder) return inFolder;

  const sameWorld = game.actors.find(a => a.type === src.type && normName(a.name) === targetName);
  if (sameWorld) return sameWorld;

  if (src.pack) {
    const pack = game.packs.get(src.pack);
    if (pack) {
      return game.actors.importFromCompendium(pack, src.id, { folder: folder.id });
    }
  }
  const data = src.toObject();
  delete data._id;
  data.folder = folder.id;
  return Actor.create(data);
}

/** Привязать координату к сетке сцены. */
function snapCoord(value, grid) {
  return Math.round(value / grid) * grid;
}

/**
 * Выставить существ столкновения на активную сцену аккуратной сеткой рядом с центром обзора.
 * При `opts.startCombat = true` добавляет созданные жетоны (и видимых персонажей сцены) в бой и бросает инициативу.
 * @param {Array<{uuid: string, count?: number}>} entries
 * @param {object} [opts] — { scene, center, folderName, startCombat, hidden }
 * @returns {Promise<TokenDocument[]>} созданные жетоны
 */
export async function spawnEncounter(entries, opts = {}) {
  if (!game.user?.isGM) {
    refuse("Выставлять противников на сцену может только ведущий.");
    return [];
  }
  const list = (Array.isArray(entries) ? entries : [])
    .map(e => ({
      uuid: e?.uuid,
      count: Math.max(0, Math.floor(Number(e?.count ?? 1) || 0)),
      scale: ENCOUNTER_SCALES[e?.scale] ? e.scale : "normal"
    }))
    .filter(e => e.uuid && e.count > 0);
  if (!list.length) {
    refuse("Добавьте хотя бы одно существо в состав столкновения.");
    return [];
  }

  const scene = opts.scene ?? canvas?.scene ?? game.scenes.active;
  if (!scene) {
    refuse("Нет активной сцены для размещения жетонов.");
    return [];
  }

  const folder = await ensureEncounterFolder(opts.folderName ?? "Столкновения");
  const numberCopies = opts.numberCopies !== false;
  const actorsPlan = [];
  const existingCounts = new Map();
  if (numberCopies) {
    for (const t of scene.tokens ?? []) {
      const base = normName(String(t.name ?? "").replace(/\s*(?:#|№)\s*\d+\s*$/, "").replace(/\s*\([^)]+\)\s*$/, ""));
      if (base) existingCounts.set(base, (existingCounts.get(base) ?? 0) + 1);
    }
  }
  const plannedTotals = new Map();
  const resolvedEntries = [];
  for (const entry of list) {
    const actor = await resolveOrImportActor(entry.uuid, folder);
    if (!actor) continue;
    const key = normName(actor.name);
    plannedTotals.set(key, (plannedTotals.get(key) ?? 0) + entry.count);
    resolvedEntries.push({ actor, count: entry.count, scale: entry.scale, key });
  }
  const runIndices = new Map();
  for (const { actor, count, scale, key } of resolvedEntries) {
    const totalSame = (existingCounts.get(key) ?? 0) + (plannedTotals.get(key) ?? 0);
    for (let i = 0; i < count; i++) {
      const idx = (existingCounts.get(key) ?? 0) + (runIndices.get(key) ?? 0) + 1;
      runIndices.set(key, (runIndices.get(key) ?? 0) + 1);
      actorsPlan.push({ actor, scale, num: numberCopies && totalSame > 1 ? idx : 0 });
    }
  }
  if (!actorsPlan.length) {
    refuse("Не удалось загрузить выбранных существ.");
    return [];
  }

  const grid = Number(scene.grid?.size || canvas?.grid?.size) || 100;
  const pivot = opts.center ?? (
    canvas?.ready && canvas.scene?.id === scene.id && Number.isFinite(canvas.stage?.pivot?.x)
      ? { x: canvas.stage.pivot.x, y: canvas.stage.pivot.y }
      : {
          x: (scene.dimensions?.sceneX ?? 0) + (scene.dimensions?.sceneWidth ?? scene.width ?? 1000) / 2,
          y: (scene.dimensions?.sceneY ?? 0) + (scene.dimensions?.sceneHeight ?? scene.height ?? 1000) / 2
        }
  );

  const total = actorsPlan.length;
  const cols = Math.max(1, Math.ceil(Math.sqrt(total)));
  const rows = Math.ceil(total / cols);

  // Шаг ячейки — с учётом самого крупного жетона в наборе
  const maxSpan = Math.max(1, ...actorsPlan.map(p => Math.max(Number(p.actor.prototypeToken?.width) || 1, Number(p.actor.prototypeToken?.height) || 1)));
  const step = Math.ceil(maxSpan) * grid;
  const originX = snapCoord(pivot.x - ((cols - 1) * step) / 2, grid);
  const originY = snapCoord(pivot.y - ((rows - 1) * step) / 2, grid);

  const placement = opts.levelId && scene.levels?.has(opts.levelId)
    ? { level: opts.levelId, elevation: scene.levels.get(opts.levelId).elevation.base }
    : spawnPlacementFor(null, scene);
  const tokenDataList = [];
  for (let i = 0; i < actorsPlan.length; i++) {
    const { actor, scale, num } = actorsPlan[i];
    const sc = ENCOUNTER_SCALES[scale] ?? ENCOUNTER_SCALES.normal;
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = Math.max(0, snapCoord(originX + col * step, grid));
    const y = Math.max(0, snapCoord(originY + row * step, grid));
    const baseName = actor.prototypeToken?.name || actor.name;
    const suffix = [sc.short ? `(${sc.short})` : "", num > 0 ? `#${num}` : ""].filter(Boolean).join(" ");
    const tokName = suffix ? `${baseName} ${suffix}` : baseName;
    const td = await actor.getTokenDocument({ x, y, name: tokName, hidden: !!opts.hidden, ...placement });
    const raw = td.toObject();
    if (scale !== "normal" && actor.type === "monster") {
      raw.actorLink = false;
      const baseMax = Math.max(1, Number(actor.system?.hp?.max ?? actor.system?.hp?.value ?? 20));
      const curBonusHp = Number(actor.system?.bonus?.hp ?? 0);
      const targetMax = Math.max(1, Math.round(baseMax * sc.hpMult));
      const nextBonusHp = curBonusHp + (targetMax - baseMax);
      const startHp = Math.max(1, Math.round(targetMax * sc.startHpPct));
      const nextArmor = Math.max(0, Number(actor.system?.armor ?? 0) + sc.armorDelta);
      const deltaSys = {
        bonus: { hp: nextBonusHp },
        hp: { value: startHp },
        armor: nextArmor
      };
      if (sc.statDelta) {
        deltaSys.stats = {
          ref: { base: Math.max(1, Number(actor.system?.stats?.ref?.base ?? 5) + sc.statDelta) },
          dex: { base: Math.max(1, Number(actor.system?.stats?.dex?.base ?? 5) + sc.statDelta) }
        };
      }
      raw.delta = foundry.utils.mergeObject(raw.delta ?? {}, {
        name: tokName,
        system: deltaSys,
        flags: { vedmak: { scalePreset: scale } }
      });
    }
    tokenDataList.push(raw);
  }

  const created = await scene.createEmbeddedDocuments("Token", tokenDataList);

  if (opts.startCombat && created.length) {
    let combat = game.combats.find(c => c.scene?.id === scene.id) ?? game.combat;
    if (!combat) combat = await Combat.create({ scene: scene.id, active: true });
    if (combat && !combat.active) await combat.activate();

    const existingTokenIds = new Set(combat.combatants.map(c => c.tokenId));
    const spawnLvl = placement.level ?? null;
    const sameLvlOnly = !!opts.sameLevelOnly && !!spawnLvl && (scene.levels?.size ?? 0) > 1;
    const visibleHeroes = scene.tokens.filter(t => !t.hidden && t.actor?.type === "character" && t.actor.hasPlayerOwner
      && (!sameLvlOnly || (t._source?.level ?? t.level) === spawnLvl));
    const toAdd = [...created, ...visibleHeroes]
      .filter(t => t && !existingTokenIds.has(t.id))
      .map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId, hidden: !!t.hidden }));

    if (toAdd.length) await combat.createEmbeddedDocuments("Combatant", toAdd);

    const missing = combat.combatants.filter(c => c.initiative === null && !c.isDefeated).map(c => c.id);
    if (missing.length) await combat.rollInitiative(missing);
  }

  return created;
}

/** Текстовая подсказка по уязвимостям чудовища для сводки ведущему. */
function weaknessHints(actor) {
  const sys = actor?.system;
  if (!sys || actor.type !== "monster") return [];
  const out = [];

  // Уязвимость к металлу
  let metal = sys.weakness;
  if (metal === undefined) {
    const mw = sys.materialWeakness;
    if (mw === "silver" || mw === "meteorite") metal = mw;
    else if (mw !== "none" && sys.monsterClass !== "humanoid") {
      if (worldSetting("booksMonsters", false)) {
        if (BOOK_SILVER_CLASSES.includes(sys.monsterClass)) metal = "silver";
        else if (BOOK_METEORITE_CLASSES.includes(sys.monsterClass)) metal = "meteorite";
      } else if (sys.monsterClass !== "beast") {
        metal = "silver";
      }
    }
  }
  if (metal && MATERIAL_WEAKNESS[metal]) out.push(`металл: ${MATERIAL_WEAKNESS[metal].toLowerCase()}`);

  const suscepts = (sys.susceptibilities ?? []).map(k => SUSCEPT_LABELS[k] ?? k);
  if (suscepts.length) out.push(`восприимчивость: ${suscepts.join(", ")}`);
  if (sys.info?.susceptText) out.push(sys.info.susceptText);

  const weakAb = (sys.abilities ?? []).filter(a => a.kind === "weakness" && a.name).map(a => a.name);
  if (weakAb.length) out.push(`слабости: ${weakAb.join(", ")}`);
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Приложение конструктора столкновений                                      */
/* -------------------------------------------------------------------------- */

export class EncounterBuilder extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-encounter-builder",
    classes: ["vedmak", "vedmak-encounter"],
    window: { title: "Конструктор столкновений", icon: "fa-solid fa-skull-crossbones", resizable: true },
    position: { width: 1060, height: 700 },
    actions: {
      openDoc: EncounterBuilder.#onOpenDoc,
      setSource: EncounterBuilder.#onSetSource,
      addCreature: EncounterBuilder.#onAddCreature,
      incCreature: EncounterBuilder.#onIncCreature,
      decCreature: EncounterBuilder.#onDecCreature,
      removeCreature: EncounterBuilder.#onRemoveCreature,
      savePreset: EncounterBuilder.#onSavePreset,
      loadPreset: EncounterBuilder.#onLoadPreset,
      deletePreset: EncounterBuilder.#onDeletePreset,
      spawnOnly: EncounterBuilder.#onSpawnOnly,
      spawnCombat: EncounterBuilder.#onSpawnCombat,
      postSummary: EncounterBuilder.#onPostSummary,
      clearEncounter: EncounterBuilder.#onClear
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/encounter-builder.hbs",
      scrollable: [".eb-catalog-list", ".eb-roster-list"]
    }
  };

  static #indexCache = null;
  static #idbPromise = null;
  static #idbHooksBound = false;

  static #openIdb() {
    if (typeof globalThis.indexedDB?.open !== "function") return Promise.resolve(null);
    if (EncounterBuilder.#idbPromise) return EncounterBuilder.#idbPromise;
    const prefix = "vedmak-eb-cache-";
    const ver = String(game?.system?.version || "4.12.0");
    const dbName = `${prefix}${ver}`;
    EncounterBuilder.#idbPromise = new Promise(resolve => {
      try {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("tabs")) db.createObjectStore("tabs");
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            try { db.close(); } catch {}
            EncounterBuilder.#idbPromise = null;
          };
          db.onclose = () => { EncounterBuilder.#idbPromise = null; };
          if (typeof indexedDB.databases === "function") {
            indexedDB.databases().then(dbs => {
              for (const d of dbs) {
                if (d?.name?.startsWith(prefix) && d.name !== dbName) {
                  try { indexedDB.deleteDatabase(d.name); } catch {}
                }
              }
            }).catch(() => {});
          }
          resolve(db);
        };
        req.onerror = () => {
          EncounterBuilder.#idbPromise = null;
          resolve(null);
        };
      } catch {
        EncounterBuilder.#idbPromise = null;
        resolve(null);
      }
    });
    return EncounterBuilder.#idbPromise;
  }

  /** Загрузка и кэширование индекса бестиария (RAM + IndexedDB для мгновенного открытия по Radmin VPN). */
  static async loadBestiary() {
    if (!EncounterBuilder.#idbHooksBound && typeof Hooks?.on === "function") {
      EncounterBuilder.#idbHooksBound = true;
      const onBestiary = doc => { if (doc?.pack === "vedmak.bestiary") EncounterBuilder.clearCache(); };
      for (const ev of ["createActor", "updateActor", "deleteActor"]) Hooks.on(ev, onBestiary);
    }
    if (!EncounterBuilder.#indexCache) {
      EncounterBuilder.#indexCache = (async () => {
        const pack = game.packs.get("vedmak.bestiary");
        if (!pack) return [];
        const ver = String(game?.system?.version || "4.12.0");
        const key = `${game?.world?.id || "w"}:bestiary`;
        const db = await EncounterBuilder.#openIdb();
        if (db) {
          const disk = await new Promise(resolve => {
            try {
              const r = db.transaction("tabs", "readonly").objectStore("tabs").get(key);
              r.onsuccess = () => resolve(r.result || null);
              r.onerror = () => resolve(null);
            } catch { resolve(null); }
          });
          const liveSize = pack.index?.size ?? 0;
          if (disk && disk.v === ver && Array.isArray(disk.entries) && disk.entries.length > 0
              && (liveSize === 0 || liveSize === disk.count)) {
            return disk.entries;
          }
        }
        const index = await pack.getIndex({
          fields: ["img", "type", "system.monsterClass", "system.threat", "system.hp", "system.bounty", "system.armor"]
        });
        const entries = [...index].map(e => {
          const sys = e.system ?? {};
          const cls = sys.monsterClass ?? "humanoid";
          const complexity = sys.threat?.complexity ?? "simple";
          const difficulty = sys.threat?.difficulty ?? "easy";
          const hp = Number(sys.hp?.max ?? sys.hp?.value ?? 0) || 0;
          const bounty = Number(sys.bounty ?? 0) || 0;
          const armor = Number(sys.armor ?? 0) || 0;
          return {
            uuid: e.uuid,
            name: e.name,
            img: e.img || "systems/vedmak/assets/fan/monsters/mons-wraith.webp",
            monsterClass: cls,
            classLabel: MONSTER_CLASSES[cls] ?? cls,
            complexity,
            complexityLabel: THREAT_COMPLEXITY[complexity] ?? complexity,
            difficulty,
            difficultyLabel: THREAT_DIFFICULTY[difficulty] ?? difficulty,
            hp,
            bounty,
            armor,
            search: normName(`${e.name} ${MONSTER_CLASSES[cls] ?? ""}`)
          };
        }).sort((a, b) => compareRu(a.name, b.name));
        if (db) {
          try { db.transaction("tabs", "readwrite").objectStore("tabs").put({ v: ver, count: entries.length, entries }, key); } catch {}
        }
        return entries;
      })().catch(err => {
        EncounterBuilder.#indexCache = null;
        throw err;
      });
    }
    return EncounterBuilder.#indexCache;
  }

  /** Индекс актёров мира (все чудовища + неигровые персонажи-НИП). */
  static loadWorldActors() {
    return (game.actors?.contents ?? [])
      .filter(a => a.type === "monster" || (a.type === "character" && !a.hasPlayerOwner))
      .map(a => actorToCatalogEntry(a, { fromWorld: true }))
      .sort((a, b) => compareRu(a.name, b.name));
  }

  /** Сбросить кэш индекса бестиария. */
  static clearCache() {
    EncounterBuilder.#indexCache = null;
    EncounterBuilder.#openIdb().then(db => {
      if (!db) return;
      try { db.transaction("tabs", "readwrite").objectStore("tabs").clear(); } catch {}
    }).catch(() => {});
  }

  /** Текущий состав: Map<uuid, entry & { count }> */
  roster = new Map();
  /** Источник левой колонки: "bestiary" | "world". */
  source = "bestiary";
  /** Выбранный пресет столкновений в списке. */
  selectedPresetId = "";
  /** Фильтры левой колонки (переживают перерисовку). */
  filters = { query: "", monsterClass: "", complexity: "", difficulty: "", biome: "" };

  /** Открыть (или поднять) окно конструктора, опционально применив фильтр биома/поиска. */
  static open(opts = {}) {
    if (!game.user?.isGM) return refuse("Конструктор столкновений — только для ведущего.");
    const app = foundry.applications.instances.get("vedmak-encounter-builder") ?? new EncounterBuilder();
    if (opts && typeof opts === "object") {
      if (opts.biome !== undefined) {
        const bKey = resolveEncounterBiome(opts.biome);
        app.filters.biome = bKey;
        if (bKey) {
          if (opts.monsterClass === undefined) app.filters.monsterClass = "";
          if (opts.query === undefined) app.filters.query = "";
          ui.notifications?.info?.(`Конструктор столкновений: фильтр биома «${ENCOUNTER_BIOMES[bKey].label}».`);
        }
      }
      if (opts.query !== undefined) app.filters.query = String(opts.query ?? "");
      if (opts.monsterClass !== undefined) app.filters.monsterClass = String(opts.monsterClass ?? "");
      if (opts.complexity !== undefined) app.filters.complexity = String(opts.complexity ?? "");
      if (opts.difficulty !== undefined) app.filters.difficulty = String(opts.difficulty ?? "");
    }
    app.render({ force: true });
    return app;
  }
  /** Ручной размер партии (null — считать по живым героям мира). */
  partyOverride = null;

  /** Список записей состава для evaluateEncounter и spawnEncounter. */
  get entries() { return [...this.roster.values()]; }

  /** Добавить существо по uuid (удобно и для UI, и для API/тестов; поддерживает и бестиарий, и актёров мира). */
  async addByUuid(uuid, delta = 1, { syncDom = true } = {}) {
    let item = this.roster.get(uuid)
      ?? EncounterBuilder.loadWorldActors().find(x => x.uuid === uuid)
      ?? (await EncounterBuilder.loadBestiary()).find(x => x.uuid === uuid);
    if (!item && uuid) {
      const doc = await fromUuid(uuid).catch(() => null);
      if (doc?.documentName === "Actor") item = actorToCatalogEntry(doc, { fromWorld: !doc.pack });
    }
    if (!item) return null;
    const prev = this.roster.get(uuid);
    const nextCount = (prev?.count ?? 0) + delta;
    if (nextCount <= 0) this.roster.delete(uuid);
    else this.roster.set(uuid, { ...item, count: nextCount, scale: prev?.scale ?? "normal" });
    if (syncDom) this.#syncRosterDom();
    return this.roster.get(uuid) ?? null;
  }

  async _prepareContext() {
    const bestiaryAll = await EncounterBuilder.loadBestiary();
    const worldAll = EncounterBuilder.loadWorldActors();
    const isWorldSource = this.source === "world";
    const catalog = isWorldSource ? worldAll : bestiaryAll;
    const partyAuto = livePartyActors().length;
    const partyCount = this.partyOverride ?? Math.max(1, partyAuto || 4);
    const evalRes = evaluateEncounter(this.entries, partyCount);
    const presetsRaw = readEncounterPresets();
    if (this.selectedPresetId && !presetsRaw.some(p => p.id === this.selectedPresetId)) {
      this.selectedPresetId = "";
    }
    const presets = presetsRaw.map(p => ({
      id: p.id,
      name: p.name,
      totalCount: p.items.reduce((s, x) => s + Math.max(0, Number(x?.count) || 0), 0),
      selected: p.id === this.selectedPresetId
    }));

    return {
      bestiary: catalog,
      totalCatalog: catalog.length,
      bestiaryCount: bestiaryAll.length,
      worldCount: worldAll.length,
      isWorldSource,
      presets,
      selectedPresetId: this.selectedPresetId,
      filters: this.filters,
      classes: Object.entries(MONSTER_CLASSES).map(([key, label]) => ({ key, label, selected: key === this.filters.monsterClass })),
      complexities: Object.entries(THREAT_COMPLEXITY).map(([key, label]) => ({ key, label, selected: key === this.filters.complexity })),
      difficulties: Object.entries(THREAT_DIFFICULTY).map(([key, label]) => ({ key, label, selected: key === this.filters.difficulty })),
      biomes: Object.entries(ENCOUNTER_BIOMES).map(([key, b]) => ({ key, label: b.label, selected: key === this.filters.biome })),
      scales: Object.entries(ENCOUNTER_SCALES).map(([key, s]) => ({ key, label: s.label })),
      roster: this.entries.map(r => ({
        ...r,
        scale: r.scale ?? "normal",
        subtotalBounty: r.bounty * r.count,
        scaleOptions: Object.entries(ENCOUNTER_SCALES).map(([key, s]) => ({ key, label: s.label, selected: key === (r.scale ?? "normal") }))
      })),
      summary: evalRes,
      partyAuto,
      partyCount,
      hasRoster: this.roster.size > 0
    };
  }

  _onClose(options) {
    if (this._searchRaf) { cancelAnimationFrame(this._searchRaf); this._searchRaf = 0; }
    super._onClose?.(options);
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (!root) return;

    this._catRows = [...root.querySelectorAll(".eb-cat-row")];
    this._catCountEl = root.querySelector(".eb-cat-count");
    this._catEmptyEl = root.querySelector(".eb-cat-empty");

    const searchInput = root.querySelector('input[name="ebSearch"]');
    const classSel = root.querySelector('select[name="ebClass"]');
    const compSel = root.querySelector('select[name="ebComplexity"]');
    const diffSel = root.querySelector('select[name="ebDifficulty"]');
    const biomeSel = root.querySelector('select[name="ebBiome"]');
    const partyInput = root.querySelector('input[name="ebPartyCount"]');

    const applyFilter = () => {
      this.filters.query = searchInput?.value ?? "";
      this.filters.monsterClass = classSel?.value ?? "";
      this.filters.complexity = compSel?.value ?? "";
      this.filters.difficulty = diffSel?.value ?? "";
      this.filters.biome = biomeSel?.value ?? "";
      this.#filterCatalogDom();
    };

    // Аудит R3 (PERF-5): кадр поиска хранится на окне и отменяется при закрытии
    let searchRaf = 0;
    searchInput?.addEventListener("input", () => {
      this.filters.query = searchInput.value;
      if (searchRaf) cancelAnimationFrame(searchRaf);
      searchRaf = this._searchRaf = requestAnimationFrame(() => {
        searchRaf = this._searchRaf = 0;
        if (!this.rendered) return;
        this.#filterCatalogDom();
      });
    });
    classSel?.addEventListener("change", applyFilter);
    compSel?.addEventListener("change", applyFilter);
    diffSel?.addEventListener("change", applyFilter);
    biomeSel?.addEventListener("change", applyFilter);

    partyInput?.addEventListener("input", () => {
      const n = Math.floor(Number(partyInput.value));
      this.partyOverride = Number.isFinite(n) && n > 0 ? Math.min(20, n) : null;
      this.#syncSummaryDom();
    });

    const presetSel = root.querySelector('select[name="ebPreset"]');
    presetSel?.addEventListener("change", () => {
      this.selectedPresetId = presetSel.value || "";
      const noSel = !this.selectedPresetId;
      const loadBtn = root.querySelector('[data-action="loadPreset"]');
      const delBtn = root.querySelector('[data-action="deletePreset"]');
      if (loadBtn) loadBtn.disabled = noSel;
      if (delBtn) delBtn.disabled = noSel;
    });

    root.querySelector(".eb-roster-list")?.addEventListener("change", ev => {
      const sel = ev.target.closest('select[name="ebScale"]');
      if (!sel) return;
      const uuid = sel.dataset.uuid;
      const entry = this.roster.get(uuid);
      if (!entry) return;
      entry.scale = ENCOUNTER_SCALES[sel.value] ? sel.value : "normal";
      this.#syncSummaryDom();
    });

    const hasFilter = !!(normName(this.filters.query) || this.filters.monsterClass || this.filters.complexity || this.filters.difficulty || this.filters.biome);
    if (hasFilter || !this._catRows.length) this.#filterCatalogDom();
    this.#syncSummaryDom();
  }

  /** Мгновенная клиентская фильтрация левой колонки без перерисовки окна. */
  #filterCatalogDom() {
    const root = this.element;
    if (!root) return;
    const q = normName(this.filters.query);
    const cls = this.filters.monsterClass;
    const comp = this.filters.complexity;
    const diff = this.filters.difficulty;
    const biomeCfg = this.filters.biome ? ENCOUNTER_BIOMES[this.filters.biome] ?? null : null;
    let shown = 0;
    const rows = this._catRows ?? root.querySelectorAll(".eb-cat-row");
    for (const row of rows) {
      const d = row.dataset;
      const biomeOk = !biomeCfg
        || biomeCfg.classes.includes(d.class)
        || biomeCfg.hints.test(d.name ?? "");
      const ok = (!q || (d.search ?? "").includes(q))
        && (!cls || d.class === cls)
        && (!comp || d.complexity === comp)
        && (!diff || d.difficulty === diff)
        && biomeOk;
      const hide = !ok;
      if (row.hidden !== hide) row.hidden = hide;
      if (ok) shown++;
    }
    const cnt = this._catCountEl ?? root.querySelector(".eb-cat-count");
    if (cnt) cnt.textContent = `Показано ${shown} из ${rows.length}`;
    const empty = this._catEmptyEl ?? root.querySelector(".eb-cat-empty");
    if (empty) {
      const hideEmpty = shown > 0;
      if (empty.hidden !== hideEmpty) empty.hidden = hideEmpty;
    }
  }

  /** Обновить правую колонку состава в DOM без сброса левой колонки. */
  #syncRosterDom() {
    const root = this.element;
    if (!root) return;
    const listEl = root.querySelector(".eb-roster-list");
    if (!listEl) return;

    if (!this.roster.size) {
      listEl.innerHTML = `<div class="eb-empty">Выберите существ слева кнопкой <b>+</b>, чтобы собрать столкновение.</div>`;
    } else {
      listEl.innerHTML = this.entries.map(r => `
        <div class="eb-roster-row" data-uuid="${esc(r.uuid)}">
          <img class="eb-icon" src="${esc(r.img)}" alt="" loading="lazy" decoding="async">
          <div class="eb-row-main">
            <a class="eb-name" data-action="openDoc" data-uuid="${esc(r.uuid)}">${esc(r.name)}</a>
            <div class="eb-meta">
              ${r.fromWorld ? `<span class="eb-pill eb-world">Мир</span>` : ""}
              <span class="eb-pill">${esc(r.classLabel)}</span>
              <span class="eb-pill eb-t-${esc(r.complexity)}">${esc(r.complexityLabel)} · ${esc(r.difficultyLabel)}</span>
              <span class="eb-pill">ПЗ ${r.hp}</span>
              ${r.bounty ? `<span class="eb-pill eb-gold">${r.bounty * r.count} кр.</span>` : ""}
            </div>
          </div>
          <div class="eb-stepper">
            <select name="ebScale" data-uuid="${esc(r.uuid)}" aria-label="Вариант силы">
              ${Object.entries(ENCOUNTER_SCALES).map(([k, s]) => `<option value="${k}"${k === (r.scale ?? "normal") ? " selected" : ""}>${esc(s.label)}</option>`).join("")}
            </select>
            <button type="button" class="eb-step-btn" data-action="decCreature" data-uuid="${esc(r.uuid)}" aria-label="Уменьшить"><i class="fa-solid fa-minus" aria-hidden="true"></i></button>
            <span class="eb-qty">${r.count}</span>
            <button type="button" class="eb-step-btn" data-action="incCreature" data-uuid="${esc(r.uuid)}" aria-label="Увеличить"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>
            <button type="button" class="eb-step-btn eb-del" data-action="removeCreature" data-uuid="${esc(r.uuid)}" aria-label="Удалить"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
          </div>
        </div>
      `).join("");
    }
    this.#syncSummaryDom();
  }

  /** Обновить блок оценки угрозы и состояние кнопок действий. */
  #syncSummaryDom() {
    const root = this.element;
    if (!root) return;
    const partyCount = this.partyOverride ?? Math.max(1, livePartyActors().length || 4);
    const ev = evaluateEncounter(this.entries, partyCount);

    const setText = (sel, txt) => { const el = root.querySelector(sel); if (el) el.textContent = txt; };
    setText(".eb-stat-enemies", String(ev.totalEnemies));
    setText(".eb-stat-bounty", `${ev.totalBounty.toLocaleString("ru-RU")} кр.`);
    setText(".eb-stat-hp", String(ev.totalHp));
    setText(".eb-bd-simple", String(ev.counts.simple));
    setText(".eb-bd-medium", String(ev.counts.medium));
    setText(".eb-bd-complex", String(ev.counts.complex));

    const badge = root.querySelector(".eb-verdict");
    if (badge) {
      badge.textContent = ev.verdict;
      badge.dataset.level = ev.level;
    }

    const disabled = ev.totalEnemies === 0;
    for (const btn of root.querySelectorAll(".eb-actions button")) btn.disabled = disabled;
    const saveBtn = root.querySelector('[data-action="savePreset"]');
    if (saveBtn) saveBtn.disabled = disabled;
  }

  static #onSetSource(_event, target) {
    const next = target.dataset.source === "world" ? "world" : "bestiary";
    if (this.source === next) return;
    this.source = next;
    this.render();
  }

  static async #onSavePreset() {
    if (!game.user?.isGM) return refuse("Пресеты столкновений доступны только ведущему.");
    if (!this.roster.size) return refuse("Сначала добавьте существ в состав столкновения.");
    const first = this.entries[0]?.name ?? "Столкновение";
    const suggested = this.entries.length > 1 ? `${first} и др.` : first;
    const nameRaw = await DialogV2.prompt({
      window: { title: "Сохранить пресет столкновения", icon: "fa-solid fa-bookmark" },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group">
          <label>Название пресета</label>
          <input type="text" name="presetName" value="${esc(suggested)}" placeholder="Например: Засада на тракте" autofocus>
        </div>
      </div>`,
      ok: { label: "Сохранить", callback: (_e, btn) => String(btn.form.elements.presetName?.value ?? "").trim() },
      rejectClose: false
    });
    if (!nameRaw) return;
    const items = this.entries.map(r => ({ uuid: r.uuid, name: r.name, count: r.count, scale: r.scale ?? "normal" }));
    const list = readEncounterPresets();
    const existing = list.find(p => normName(p.name) === normName(nameRaw));
    let id;
    if (existing) {
      existing.name = nameRaw;
      existing.items = items;
      existing.updatedAt = Date.now();
      id = existing.id;
    } else {
      id = foundry.utils.randomID();
      list.push({ id, name: nameRaw, items, updatedAt: Date.now() });
    }
    list.sort((a, b) => compareRu(a.name, b.name));
    await saveEncounterPresets(list);
    this.selectedPresetId = id;
    ui.notifications.info(`Пресет столкновения «${nameRaw}» сохранён.`);
    this.render();
  }

  static async #onLoadPreset() {
    const sel = this.element?.querySelector('select[name="ebPreset"]');
    const id = sel?.value || this.selectedPresetId;
    if (!id) return;
    const preset = readEncounterPresets().find(p => p.id === id);
    if (!preset) return ui.notifications.warn("Выбранный пресет не найден.");
    this.selectedPresetId = preset.id;
    this.roster.clear();
    const bestiary = await EncounterBuilder.loadBestiary();
    const worldActors = EncounterBuilder.loadWorldActors();
    let missing = 0;
    for (const it of preset.items ?? []) {
      const count = Math.max(1, Math.floor(Number(it?.count) || 1));
      let added = it?.uuid ? await this.addByUuid(it.uuid, count, { syncDom: false }) : null;
      if (!added && it?.name) {
        const key = normName(it.name);
        const fb = worldActors.find(x => normName(x.name) === key) ?? bestiary.find(x => normName(x.name) === key);
        if (fb) added = await this.addByUuid(fb.uuid, count, { syncDom: false });
      }
      if (!added) missing++;
      else if (it?.scale && ENCOUNTER_SCALES[it.scale]) added.scale = it.scale;
    }
    this.#syncRosterDom();
    if (missing) {
      ui.notifications.warn(`Пресет «${preset.name}» загружен, но не найдено записей: ${missing}.`);
    } else {
      ui.notifications.info(`Пресет «${preset.name}» загружен.`);
    }
  }

  static async #onDeletePreset() {
    if (!game.user?.isGM) return refuse("Удалять пресеты может только ведущий.");
    const sel = this.element?.querySelector('select[name="ebPreset"]');
    const id = sel?.value || this.selectedPresetId;
    if (!id) return;
    const list = readEncounterPresets();
    const target = list.find(p => p.id === id);
    if (!target) return;
    const ok = await DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Удалить пресет" },
      content: `<p>Удалить сохранённый пресет столкновения «${esc(target.name)}»?</p>`
    });
    if (!ok) return;
    const next = list.filter(p => p.id !== id);
    await saveEncounterPresets(next);
    this.selectedPresetId = "";
    ui.notifications.info(`Пресет «${target.name}» удалён.`);
    this.render();
  }

  static async #onOpenDoc(event, target) {
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    (await fromUuid(uuid))?.sheet.render(true);
  }

  static async #onAddCreature(event, target) {
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    await this.addByUuid(uuid, 1);
  }

  static async #onIncCreature(event, target) {
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    await this.addByUuid(uuid, 1);
  }

  static async #onDecCreature(event, target) {
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    await this.addByUuid(uuid, -1);
  }

  static #onRemoveCreature(event, target) {
    const uuid = target.dataset.uuid ?? target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    this.roster.delete(uuid);
    this.#syncRosterDom();
  }

  static #onClear() {
    this.roster.clear();
    this.#syncRosterDom();
  }

  static async #onSpawnOnly() {
    const hidden = !!this.element?.querySelector('input[name="spawnHidden"]')?.checked;
    const numberCopies = this.element?.querySelector('input[name="numberCopies"]')?.checked !== false;
    await once(this, "spawn", async () => {
      const created = await spawnEncounter(this.entries, { startCombat: false, hidden, numberCopies });
      if (created.length) {
        ui.notifications.info(`На сцену выставлено ${created.length} ${plural(created.length, "жетон", "жетона", "жетонов")}${hidden ? " (скрыто)" : ""}.`);
      }
    });
  }

  static async #onSpawnCombat() {
    const hidden = !!this.element?.querySelector('input[name="spawnHidden"]')?.checked;
    const sameLevelOnly = this.element?.querySelector('input[name="sameLevelOnly"]')?.checked !== false;
    const numberCopies = this.element?.querySelector('input[name="numberCopies"]')?.checked !== false;
    await once(this, "spawn", async () => {
      const created = await spawnEncounter(this.entries, { startCombat: true, hidden, sameLevelOnly, numberCopies });
      if (created.length) {
        ui.notifications.info(`В бой добавлено ${created.length} ${plural(created.length, "противник", "противника", "противников")}, инициатива брошена.`);
      }
    });
  }

  /** Шёпот ведущему в чат: состав, вердикт, награда и подсказки по уязвимостям. */
  static async #onPostSummary() {
    if (!game.user.isGM) return refuse("Сводка столкновения — только для ведущего.");
    if (!this.roster.size) return refuse("Состав столкновения пуст.");

    await once(this, "summary", async () => {
      const partyCount = this.partyOverride ?? Math.max(1, livePartyActors().length || 4);
      const ev = evaluateEncounter(this.entries, partyCount);
      const rowsHtml = [];
      for (const entry of this.entries) {
        const doc = await fromUuid(entry.uuid);
        const hints = weaknessHints(doc);
        rowsHtml.push(`<li>
          <b>${esc(entry.name)}</b> ×${entry.count}
          <small>(${esc(entry.classLabel)} · ${esc(entry.complexityLabel)}/${esc(entry.difficultyLabel)} · ПЗ ${entry.hp}${entry.bounty ? ` · ${entry.bounty * entry.count} кр.` : ""})</small>
          ${hints.length ? `<div class="eb-chat-weak">Уязвимости: ${esc(hints.join("; "))}</div>` : ""}
        </li>`);
      }

      const content = `<div class="vedmak-card eb-chat-card">
        <header class="card-head">
          <span class="card-glyph"><i class="fa-solid fa-skull-crossbones"></i></span>
          <div class="card-ident">
            <span class="card-name">Сводка столкновения</span>
            <span class="card-sub">${esc(ev.verdict)} · врагов ${ev.totalEnemies} против ${ev.partyCount}</span>
          </div>
        </header>
        <div class="card-body">
          <ul class="eb-chat-list">${rowsHtml.join("")}</ul>
          <p class="eb-chat-foot">Сложности: Простые ${ev.counts.simple} · Средние ${ev.counts.medium} · Сложные ${ev.counts.complex}${ev.totalBounty ? ` · Награда: <b>${ev.totalBounty.toLocaleString("ru-RU")} кр.</b>` : ""}</p>
        </div>
      </div>`;

      await ChatMessage.create({
        content,
        whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
        speaker: { alias: "Конструктор столкновений" }
      });
      ui.notifications.info("Сводка столкновения отправлена в чат ведущему.");
    });
  }
}

/** Открыть (или поднять) окно конструктора столкновений. Только для ведущего. */
export function openEncounterBuilder(opts = {}) {
  return EncounterBuilder.open(opts);
}
