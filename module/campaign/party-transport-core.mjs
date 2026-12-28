// Лёгкое ядро чтения транспорта отряда и расчёта сводки/груза/пайков (без диалогов починки и списания).

import { normName, partyActors, worldSetting } from "../util.mjs";
import { resolveActor } from "../core/sockets.mjs";
import { MOUNTS } from "../config/combat.mjs";
import { isAway } from "../config/containers.mjs";
import { STORAGE_KIND_IMGS } from "../data/actor/loot.mjs";

export const TRANSPORT_SETTING_KEY = "partyTransport";

/** 6 архетипов транспорта Континента: скорость (км/д), груз (кг), прочность, ПБ обшивки и укрытие на привале. */
export const TRANSPORT_PRESETS = {
  tabour: {
    key: "tabour",
    label: "Походный табор / Вьючные кони",
    shortLabel: "Походный табор",
    kmDay: 24,
    capacity: 160,
    hpMax: 20,
    sp: 5,
    shelter: 1,
    water: false,
    sea: false,
    needsFodder: true,
    defaultHorses: 2,
    mountKey: "horse",
    icon: "fa-solid fa-campground",
    img: "systems/vedmak/assets/fan/gear/g-tent.webp",
    desc: "Вьючные кони, брезентовые навесы и костровой скарб. Легко идёт по лесным просекам и горным тропам."
  },
  cart: {
    key: "cart",
    label: "Дорожная телега",
    shortLabel: "Дорожная телега",
    kmDay: 20,
    capacity: 400,
    hpMax: 40,
    sp: 8,
    shelter: 1,
    water: false,
    sea: false,
    needsFodder: true,
    defaultHorses: 1,
    mountKey: "cart",
    icon: "fa-solid fa-horse",
    img: "systems/vedmak/assets/fan/gear/g-cart.webp",
    desc: "Крепкая дорожная телега с натяжным пологом. Надёжно везёт добычу, бочонки и дорожные сундуки."
  },
  wagon: {
    key: "wagon",
    label: "Крытый фургон (типа Родольфа)",
    shortLabel: "Крытый фургон",
    kmDay: 22,
    capacity: 650,
    hpMax: 60,
    sp: 10,
    shelter: 2,
    water: false,
    sea: false,
    needsFodder: true,
    defaultHorses: 2,
    mountKey: "cart",
    icon: "fa-solid fa-caravan",
    img: "systems/vedmak/assets/fan/gear/g-cart.webp",
    desc: "Купеческий фургон с промасленным верхом и дугами. Хорошо защищает от ливня, ветра и стужи на привале."
  },
  carriage: {
    key: "carriage",
    label: "Карета / Бричка",
    shortLabel: "Карета / Бричка",
    kmDay: 34,
    capacity: 260,
    hpMax: 50,
    sp: 10,
    shelter: 2,
    water: false,
    sea: false,
    needsFodder: true,
    defaultHorses: 2,
    mountKey: "carriage",
    icon: "fa-solid fa-horse-head",
    img: "systems/vedmak/assets/fan/gear/g-carriage.webp",
    desc: "Рессорная карета или лёгкая бричка: быстро идёт по трактам и надёжно укрывает путников в пути."
  },
  barge: {
    key: "barge",
    label: "Речная баржа / Ладья",
    shortLabel: "Речная баржа",
    kmDay: 48,
    capacity: 1200,
    hpMax: 80,
    sp: 12,
    shelter: 1,
    water: true,
    sea: false,
    needsFodder: false,
    defaultHorses: 0,
    mountKey: "sailboat",
    icon: "fa-solid fa-sailboat",
    img: "systems/vedmak/assets/fan/gear/g-ship.webp",
    desc: "Плоскодонная баржа или речная ладья для Понтара и Яруги. Берёт огромный груз и минует разбойничьи дороги."
  },
  drakkar: {
    key: "drakkar",
    label: "Драккар Скеллиге / Корабль",
    shortLabel: "Драккар / Корабль",
    kmDay: 110,
    capacity: 2500,
    hpMax: 120,
    sp: 15,
    shelter: 2,
    water: true,
    sea: true,
    needsFodder: false,
    defaultHorses: 0,
    mountKey: "ship",
    icon: "fa-solid fa-ship",
    img: "systems/vedmak/assets/fan/gear/g-ship.webp",
    desc: "Скеллигский драккар или морское судно: быстро покоряет открытое море, проливы и дальние берега."
  }
};

/** 6 улучшений транспорта: устанавливаются ведущим или покупаются за кроны. */
export const TRANSPORT_UPGRADES = {
  hiddenCache: {
    key: "hiddenCache",
    label: "Потайное дно",
    cost: 250,
    icon: "fa-solid fa-eye-slash",
    effect: "Контрабанда и тайный груз скрыты от обысков стражи",
    shortEffect: "Скрывает контрабанду"
  },
  alchBench: {
    key: "alchBench",
    label: "Походная алхимическая стойка",
    cost: 320,
    icon: "fa-solid fa-flask",
    effect: "Варка эликсиров и масел на привале без штрафа",
    shortEffect: "Варка на привале без штрафа"
  },
  sleepBerths: {
    key: "sleepBerths",
    label: "Спальные полки / Шатёр",
    cost: 200,
    icon: "fa-solid fa-bed",
    effect: "+2 ПЗ за отдых на привале, +1 к укрытию и снятие штрафа дождя/снега",
    shortEffect: "+2 ПЗ, защита от дождя/снега"
  },
  reinforcedHull: {
    key: "reinforcedHull",
    label: "Оковка железом",
    cost: 400,
    icon: "fa-solid fa-shield-halved",
    effect: "+25 макс. прочности и +3 ПБ обшивки",
    shortEffect: "+25 прочности, +3 ПБ"
  },
  extraHarness: {
    key: "extraHarness",
    label: "Двойная упряжка / Парус",
    cost: 350,
    icon: "fa-solid fa-wind",
    effect: "+20% к скорости суточного перехода",
    shortEffect: "+20% к скорости"
  },
  toolRack: {
    key: "toolRack",
    label: "Кузнечный ларь",
    cost: 280,
    icon: "fa-solid fa-hammer",
    effect: "Починка снаряжения и транспорта в дороге (−2 СЛ, +2 надёжн./ПБ на привале)",
    shortEffect: "Починка в дороге"
  }
};

export const VALID_TRANSPORT_UPGRADES = new Set(Object.keys(TRANSPORT_UPGRADES));

const RATION_EXACT_RE = /сухой\s+паек|паек|провиз|рацион|сухар|дорожн\w*\s+припас/i;
const DRINK_ONLY_RE = /вино|пиво|спирт|водк|коньяк|настойк|медовух|лагер|стаут|шардоне|каберне|шираз|сок|молок|перцовк|эликсир|бокал|кувшин|бутыл|фляг|чай|отвар|сидр|(?:^|[^а-яё])эль(?=$|[^а-яё])/i;
const FOOD_FALLBACK_RE = /хлеб|мяс|сыр|рыб|яблок|картош|картофел|куриц|ветчин|колбас|пирог|орех|сухофрукт|еда|пищ|ягод|гриб|круп|овощ|окорок|солонин/i;
const FODDER_RE = /фураж|овес|сено|ячмен|корм\s+для|конск\w*\s+корм/i;

/** Приоритет предмета как походного пайка (0 — пайки, 1 — еда, 2 — прочая снедь, −1 — не еда). */
export function transportRationPriority(item) {
  if (!item || item.type !== "gear") return -1;
  if ((Number(item.system?.quantity) || 0) <= 0) return -1;
  const nm = normName(item.name);
  if (FODDER_RE.test(nm)) return -1;
  if (RATION_EXACT_RE.test(nm)) return 0;
  if (DRINK_ONLY_RE.test(nm)) return -1;
  if (item.system?.category === "food") return 1;
  if (FOOD_FALLBACK_RE.test(nm)) return 2;
  return -1;
}

/** Является ли предмет фуражом для упряжных/вьючных животных. */
export function isFodderItem(item) {
  if (!item || item.type !== "gear") return false;
  if ((Number(item.system?.quantity) || 0) <= 0) return false;
  return FODDER_RE.test(normName(item.name));
}

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

/** Нормализовать объект транспорта для безопасного хранения и чтения. Секретов ГМ здесь нет. */
export function normalizeTransport(raw) {
  if (!raw || typeof raw !== "object") return null;
  const presetKey = TRANSPORT_PRESETS[raw.preset] ? raw.preset : "wagon";
  const preset = TRANSPORT_PRESETS[presetKey];
  const upgrades = [...new Set(
    (Array.isArray(raw.upgrades) ? raw.upgrades : []).filter(k => VALID_TRANSPORT_UPGRADES.has(k))
  )];
  const hasReinforced = upgrades.includes("reinforcedHull");
  const baseHpMax = clampInt(raw.baseHpMax ?? raw.hpMax, 1, 500, preset.hpMax);
  const effHpMax = baseHpMax + (hasReinforced ? 25 : 0);
  const hp = clampInt(raw.hp, 0, effHpMax, effHpMax);
  const baseSp = clampInt(raw.baseSp ?? raw.sp, 0, 50, preset.sp);
  const capacity = clampInt(raw.capacity, 20, 20000, preset.capacity);
  const kmDay = clampInt(raw.kmDay, 4, 300, preset.kmDay);
  const shelter = clampInt(raw.shelter, 0, 5, preset.shelter);
  const horses = clampInt(raw.horses, 0, 30, preset.defaultHorses);
  const fodderDays = clampInt(raw.fodderDays, 0, 365, preset.needsFodder ? 4 : 0);

  return {
    active: raw.active !== false,
    preset: presetKey,
    name: String(raw.name || preset.shortLabel).trim().slice(0, 80) || preset.shortLabel,
    img: String(raw.img || preset.img || STORAGE_KIND_IMGS.cart).trim(),
    baseHpMax, hp, baseSp, capacity, kmDay, shelter, upgrades,
    cargoActorUuid: String(raw.cargoActorUuid || "").trim(),
    horses, fodderDays,
    crew: String(raw.crew || "").trim().slice(0, 120),
    notes: String(raw.notes || "").trim().slice(0, 1200)
  };
}

/** Прочитать текущий транспорт отряда из мировой настройки `partyTransport` (безопасно, с фолбэком `null`). */
export function getPartyTransport({ includeInactive = false } = {}) {
  const raw = worldSetting(TRANSPORT_SETTING_KEY, null);
  if (!raw || typeof raw !== "object" || !raw.preset) return null;
  const clean = normalizeTransport(foundry.utils.deepClone(raw));
  if (!clean) return null;
  if (!includeInactive && clean.active === false) return null;
  return clean;
}

/** Разрешить привязанный актёр-багажник (`type: "loot"`). */
export function resolveTransportCargoActor(transport) {
  if (!transport?.cargoActorUuid) return null;
  const actor = resolveActor(transport.cargoActorUuid);
  return actor?.type === "loot" ? actor : null;
}

/** Посчитать общий вес предметов в багажнике (кг). */
export function computeCargoWeight(cargoActor) {
  if (!cargoActor) return 0;
  const derived = Number(cargoActor.system?.load?.weight);
  if (Number.isFinite(derived)) return Math.round(derived * 10) / 10;
  let total = 0;
  for (const item of cargoActor.items ?? []) {
    const q = Number.isFinite(Number(item.system?.quantity)) ? Number(item.system.quantity) : 1;
    total += (Number(item.system?.weight) || 0) * Math.max(0, q);
  }
  return Math.round(total * 10) / 10;
}

function countActorFood(actor, { includeStored = false } = {}) {
  if (!actor) return 0;
  let total = 0;
  for (const item of actor.itemTypes?.gear ?? []) {
    if (!includeStored && isAway(item, actor)) continue;
    if (transportRationPriority(item) >= 0) total += Math.max(0, Math.floor(Number(item.system?.quantity) || 0));
  }
  return total;
}

function countActorFodder(actor) {
  if (!actor) return 0;
  let total = 0;
  for (const item of actor.itemTypes?.gear ?? []) {
    if (isFodderItem(item)) total += Math.max(0, Math.floor(Number(item.system?.quantity) || 0));
  }
  return total;
}

/** Подсчитать суммарный запас провианта у героев отряда И в привязанном багажнике транспорта. */
export function countAllRations({ actors = null, transport = undefined } = {}) {
  const heroes = Array.isArray(actors) ? actors.filter(Boolean) : partyActors();
  const tr = transport === undefined ? getPartyTransport() : transport;
  const cargo = resolveTransportCargoActor(tr);
  let partyUnits = 0;
  for (const h of heroes) partyUnits += countActorFood(h, { includeStored: false });
  const cargoUnits = cargo ? countActorFood(cargo, { includeStored: true }) : 0;
  const totalUnits = partyUnits + cargoUnits;
  const partySize = heroes.length;
  const daysAvailable = partySize > 0 ? Math.floor(totalUnits / partySize) : totalUnits;
  return { partyUnits, cargoUnits, totalUnits, partySize, daysAvailable, hasCargo: Boolean(cargo), cargoName: cargo?.name || "" };
}

/** Вычислить полную сводку транспорта отряда. */
export function computeTransportSummary(transport = getPartyTransport()) {
  const tr = normalizeTransport(transport);
  if (!tr || tr.active === false) return null;
  const preset = TRANSPORT_PRESETS[tr.preset] ?? TRANSPORT_PRESETS.wagon;
  const upgradeSet = new Set(tr.upgrades);
  const hasHiddenCache = upgradeSet.has("hiddenCache");
  const hasAlchBench = upgradeSet.has("alchBench");
  const hasSleepBerths = upgradeSet.has("sleepBerths");
  const hasReinforcedHull = upgradeSet.has("reinforcedHull");
  const hasExtraHarness = upgradeSet.has("extraHarness");
  const hasToolRack = upgradeSet.has("toolRack");

  const cargoActor = resolveTransportCargoActor(tr);
  const cargoWeight = computeCargoWeight(cargoActor);
  const capacity = Math.max(1, tr.capacity);
  const overloaded = cargoWeight > capacity;
  const loadPct = Math.min(100, Math.round((cargoWeight / capacity) * 100));

  const hpMax = tr.baseHpMax + (hasReinforcedHull ? 25 : 0);
  const hp = Math.max(0, Math.min(hpMax, tr.hp));
  const hpPct = hpMax > 0 ? Math.max(0, Math.min(100, Math.round((hp / hpMax) * 100))) : 0;
  const broken = hp <= 0;
  const hpTone = broken ? "bad" : (hpPct <= 35 ? "bad" : hpPct <= 65 ? "warn" : "ok");
  const sp = tr.baseSp + (hasReinforcedHull ? 3 : 0);

  let km = tr.kmDay;
  const speedNotes = [];
  if (hasExtraHarness) { km *= 1.2; speedNotes.push("+20% упряжка/парус"); }
  if (overloaded) { km *= 0.75; speedNotes.push("×0.75 перегруз"); }
  if (broken) { km *= 0.5; speedNotes.push("×0.5 повреждён"); }
  const kmDay = Math.max(4, Math.round(km));

  const shelterBonus = tr.shelter + (hasSleepBerths ? 1 : 0);
  const sleepHpBonus = hasSleepBerths ? 2 : 0;
  const negatesRainSnow = hasSleepBerths;
  const shelterParts = [`Укрытие +${shelterBonus} (−${shelterBonus} к СЛ погоды)`];
  if (shelterBonus >= 2) shelterParts.push("смягчает штраф дозора");
  if (hasSleepBerths) shelterParts.push("+2 ПЗ/дн., защита от дождя и снега");
  if (hasAlchBench) shelterParts.push("варка зелий без штрафа");
  if (hasToolRack) shelterParts.push("починка снаряжения в дороге");

  const needsFodder = !preset.water;
  const fodderCargo = cargoActor ? countActorFodder(cargoActor) : 0;
  const fodderReserve = needsFodder ? tr.fodderDays : 0;
  const fodderDays = needsFodder ? (fodderReserve + fodderCargo) : 0;
  const fodderLow = needsFodder && tr.horses > 0 && fodderDays <= 1;

  const canOpenCargo = Boolean(cargoActor && (game.user?.isGM || cargoActor.testUserPermission?.(game.user, "OBSERVER")));
  const upgradeList = Object.values(TRANSPORT_UPGRADES).map(u => ({ ...u, installed: upgradeSet.has(u.key) }));
  const mountInfo = MOUNTS[preset.mountKey] ?? null;

  return {
    transport: tr, presetKey: preset.key, presetLabel: preset.label, presetShort: preset.shortLabel, presetDesc: preset.desc,
    name: tr.name, img: tr.img, icon: preset.icon, water: Boolean(preset.water), sea: Boolean(preset.sea),
    terrainTag: preset.sea ? "Морской" : (preset.water ? "Водный" : "Сухопутный"),
    hp, hpMax, baseHpMax: tr.baseHpMax, hpPct, hpTone, broken, sp, baseSp: tr.baseSp,
    capacity, cargoWeight, loadPct, overloaded, cargoActor, cargoActorUuid: tr.cargoActorUuid, cargoActorName: cargoActor?.name || "",
    canOpenCargo, baseKmDay: tr.kmDay, kmDay, speedNotes, speedNotesText: speedNotes.join(" · "),
    baseShelter: tr.shelter, shelterBonus, sleepHpBonus, negatesRainSnow, shelterSummary: shelterParts.join(" · "),
    upgrades: tr.upgrades, upgradeList, installedUpgrades: upgradeList.filter(u => u.installed),
    hasHiddenCache, hasAlchBench, hasSleepBerths, hasReinforcedHull, hasExtraHarness, hasToolRack,
    horses: tr.horses, needsFodder, fodderReserve, fodderCargo, fodderDays, fodderLow,
    crew: tr.crew, notes: tr.notes, mountInfo
  };
}
