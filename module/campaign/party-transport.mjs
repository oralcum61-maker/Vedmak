// Передвижной лагерь и транспорт отряда (PLAN 4.368, Столп 3):
// Повозка / Фургон / Карета / Баржа / Драккар / Походный табор с привязкой к актёру-багажнику (type: "loot"),
// прочностью и ПБ обшивки, перегрузом, улучшениями, фуражом, общим списанием пайков и смягчением непогоды на привале.

import { compareRu, esc, normName, partyActors, plural, refuse, worldSetting } from "../util.mjs";
import { resolveActor, setWorldSetting } from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { playSound } from "../fx/sounds.mjs";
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

const VALID_UPGRADES = new Set(Object.keys(TRANSPORT_UPGRADES));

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
    (Array.isArray(raw.upgrades) ? raw.upgrades : []).filter(k => VALID_UPGRADES.has(k))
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
    baseHpMax,
    hp,
    baseSp,
    capacity,
    kmDay,
    shelter,
    upgrades,
    cargoActorUuid: String(raw.cargoActorUuid || "").trim(),
    horses,
    fodderDays,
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

/** Сохранить транспорт отряда в мировую настройку (только ведущий). `null` распускает/очищает транспорт. */
export async function savePartyTransport(data) {
  if (!game.user?.isGM) return refuse("Изменять транспорт отряда может только ведущий.");
  if (data === null) {
    await setWorldSetting(TRANSPORT_SETTING_KEY, null);
    return null;
  }
  const clean = normalizeTransport(data);
  await setWorldSetting(TRANSPORT_SETTING_KEY, clean);
  return clean;
}

/** Создать новый транспорт отряда по выбранному архетипу и сохранить в настройках мира. */
export async function createPartyTransport(presetKey = "wagon", overrides = {}) {
  if (!game.user?.isGM) return refuse("Создавать транспорт отряда может только ведущий.");
  const preset = TRANSPORT_PRESETS[presetKey] ?? TRANSPORT_PRESETS.wagon;
  const next = normalizeTransport({
    active: true,
    preset: preset.key,
    name: overrides.name || preset.shortLabel,
    img: overrides.img || preset.img,
    baseHpMax: preset.hpMax,
    hp: preset.hpMax,
    baseSp: preset.sp,
    capacity: preset.capacity,
    kmDay: preset.kmDay,
    shelter: preset.shelter,
    upgrades: Array.isArray(overrides.upgrades) ? overrides.upgrades : [],
    cargoActorUuid: overrides.cargoActorUuid || "",
    horses: overrides.horses ?? preset.defaultHorses,
    fodderDays: overrides.fodderDays ?? (preset.needsFodder ? 4 : 0),
    crew: overrides.crew || "",
    notes: overrides.notes || ""
  });
  return savePartyTransport(next);
}

/** Сменить архетип существующего транспорта (сохраняя багажник, заметки и установленные улучшения). */
export async function switchTransportPreset(presetKey, { syncCargoCapacity = true } = {}) {
  if (!game.user?.isGM) return refuse("Менять тип транспорта может только ведущий.");
  const preset = TRANSPORT_PRESETS[presetKey];
  if (!preset) return null;
  const cur = getPartyTransport({ includeInactive: true });
  if (!cur) return createPartyTransport(presetKey);
  const oldPreset = TRANSPORT_PRESETS[cur.preset] ?? TRANSPORT_PRESETS.wagon;
  const keepCustomName = cur.name && cur.name !== oldPreset.shortLabel && cur.name !== oldPreset.label;
  const hasReinforced = cur.upgrades.includes("reinforcedHull");
  const nextHpMax = preset.hpMax + (hasReinforced ? 25 : 0);
  const oldHpMax = cur.baseHpMax + (hasReinforced ? 25 : 0);
  const hpRatio = oldHpMax > 0 ? Math.max(0, Math.min(1, cur.hp / oldHpMax)) : 1;

  const updated = await savePartyTransport({
    ...cur,
    active: true,
    preset: preset.key,
    name: keepCustomName ? cur.name : preset.shortLabel,
    img: preset.img,
    baseHpMax: preset.hpMax,
    hp: Math.max(1, Math.round(nextHpMax * hpRatio)),
    baseSp: preset.sp,
    capacity: preset.capacity,
    kmDay: preset.kmDay,
    shelter: preset.shelter,
    horses: preset.needsFodder ? Math.max(1, cur.horses || preset.defaultHorses) : 0,
    fodderDays: preset.needsFodder ? (cur.fodderDays || 4) : 0
  });

  if (syncCargoCapacity && updated?.cargoActorUuid) {
    const cargo = resolveTransportCargoActor(updated);
    if (cargo && cargo.system?.kind === "cart") {
      await cargo.update({ "system.capacity": updated.capacity }).catch(() => {});
    }
  }
  playSound("ui-click");
  return updated;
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

/** Посчитать единицы пайков и фуража в одном актёре. */
function countActorFood(actor, { includeStored = false } = {}) {
  if (!actor) return 0;
  let total = 0;
  for (const item of actor.itemTypes?.gear ?? []) {
    if (!includeStored && isAway(item, actor)) continue;
    if (transportRationPriority(item) >= 0) {
      total += Math.max(0, Math.floor(Number(item.system?.quantity) || 0));
    }
  }
  return total;
}

function countActorFodder(actor) {
  if (!actor) return 0;
  let total = 0;
  for (const item of actor.itemTypes?.gear ?? []) {
    if (isFodderItem(item)) {
      total += Math.max(0, Math.floor(Number(item.system?.quantity) || 0));
    }
  }
  return total;
}

/**
 * Подсчитать суммарный запас провианта у героев отряда И в привязанном багажнике транспорта.
 * Используется в Походном журнале, Привале 2.0 и окне Транспорта отряда.
 */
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
  return {
    partyUnits,
    cargoUnits,
    totalUnits,
    partySize,
    daysAvailable,
    hasCargo: Boolean(cargo),
    cargoName: cargo?.name || ""
  };
}

/**
 * Вычислить полную сводку транспорта отряда: вес груза, перегруз (×0.75 скорости),
 * эффективную скорость (км/д), прочность, ПБ, укрытие на привале, фураж и установленные улучшения.
 */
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

  // Эффективная скорость (км/д): базовая × 1.2 (упряжка/парус) × 0.75 (перегруз) × 0.5 (сломан)
  let km = tr.kmDay;
  const speedNotes = [];
  if (hasExtraHarness) {
    km *= 1.2;
    speedNotes.push("+20% упряжка/парус");
  }
  if (overloaded) {
    km *= 0.75;
    speedNotes.push("×0.75 перегруз");
  }
  if (broken) {
    km *= 0.5;
    speedNotes.push("×0.5 повреждён");
  }
  const kmDay = Math.max(4, Math.round(km));

  // Укрытие на привале
  const shelterBonus = tr.shelter + (hasSleepBerths ? 1 : 0);
  const sleepHpBonus = hasSleepBerths ? 2 : 0;
  const negatesRainSnow = hasSleepBerths;
  const shelterParts = [`Укрытие +${shelterBonus} (−${shelterBonus} к СЛ погоды)`];
  if (shelterBonus >= 2) shelterParts.push("смягчает штраф дозора");
  if (hasSleepBerths) shelterParts.push("+2 ПЗ/дн., защита от дождя и снега");
  if (hasAlchBench) shelterParts.push("варка зелий без штрафа");
  if (hasToolRack) shelterParts.push("починка снаряжения в дороге");

  // Фураж (для наземного транспорта с упряжными/вьючными)
  const needsFodder = !preset.water;
  const fodderCargo = cargoActor ? countActorFodder(cargoActor) : 0;
  const fodderReserve = needsFodder ? tr.fodderDays : 0;
  const fodderDays = needsFodder ? (fodderReserve + fodderCargo) : 0;
  const fodderLow = needsFodder && tr.horses > 0 && fodderDays <= 1;

  const canOpenCargo = Boolean(
    cargoActor && (game.user?.isGM || cargoActor.testUserPermission?.(game.user, "OBSERVER"))
  );

  const upgradeList = Object.values(TRANSPORT_UPGRADES).map(u => ({
    ...u,
    installed: upgradeSet.has(u.key)
  }));

  const mountInfo = MOUNTS[preset.mountKey] ?? null;

  return {
    transport: tr,
    presetKey: preset.key,
    presetLabel: preset.label,
    presetShort: preset.shortLabel,
    presetDesc: preset.desc,
    name: tr.name,
    img: tr.img,
    icon: preset.icon,
    water: Boolean(preset.water),
    sea: Boolean(preset.sea),
    terrainTag: preset.sea ? "Морской" : (preset.water ? "Водный" : "Сухопутный"),
    hp,
    hpMax,
    baseHpMax: tr.baseHpMax,
    hpPct,
    hpTone,
    broken,
    sp,
    baseSp: tr.baseSp,
    capacity,
    cargoWeight,
    loadPct,
    overloaded,
    cargoActor,
    cargoActorUuid: tr.cargoActorUuid,
    cargoActorName: cargoActor?.name || "",
    canOpenCargo,
    baseKmDay: tr.kmDay,
    kmDay,
    speedNotes,
    speedNotesText: speedNotes.join(" · "),
    baseShelter: tr.shelter,
    shelterBonus,
    sleepHpBonus,
    negatesRainSnow,
    shelterSummary: shelterParts.join(" · "),
    upgrades: tr.upgrades,
    upgradeList,
    installedUpgrades: upgradeList.filter(u => u.installed),
    hasHiddenCache,
    hasAlchBench,
    hasSleepBerths,
    hasReinforcedHull,
    hasExtraHarness,
    hasToolRack,
    horses: tr.horses,
    needsFodder,
    fodderReserve,
    fodderCargo,
    fodderDays,
    fodderLow,
    crew: tr.crew,
    notes: tr.notes,
    mountInfo
  };
}

/** Создать актёр-багажник (`type: "loot"`, `kind: "cart"`) и привязать к транспорту отряда. */
export async function createTransportCargoActor(transport = getPartyTransport()) {
  if (!game.user?.isGM) return refuse("Создавать багажник транспорта может только ведущий.");
  const tr = normalizeTransport(transport);
  if (!tr) return refuse("Сначала выберите транспорт отряда.");
  const summary = computeTransportSummary(tr);
  const ownerLevel = CONST.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  const actor = await Actor.create({
    name: `${tr.name} — Багажник`,
    type: "loot",
    img: tr.img || STORAGE_KIND_IMGS.cart,
    ownership: { default: ownerLevel },
    system: {
      kind: "cart",
      capacity: summary.capacity,
      description: `<p>Багажник транспорта отряда «${esc(tr.name)}». Съестные припасы и фураж, сложенные сюда, автоматически учитываются в Походном журнале и на Привале у костра.</p>`
    }
  });
  if (!actor) return null;
  await savePartyTransport({ ...tr, cargoActorUuid: actor.uuid });
  playSound("ui-click");
  ui.notifications?.info?.(`Создан багажник «${actor.name}» (${summary.capacity} кг) и привязан к транспорту.`);
  return actor;
}

/** Списать нужное число единиц по предикату из одного актёра (batched update/delete). */
async function deductItemsFromActor(actor, need, matcherFn, sortFn, { includeStored = false } = {}) {
  if (!actor || need <= 0) return { spent: [], left: need };
  if (!game.user?.isGM && !actor.isOwner) return { spent: [], left: need };
  const candidates = (actor.itemTypes?.gear ?? [])
    .filter(item => includeStored || !isAway(item, actor))
    .map(item => ({ item, score: matcherFn(item) }))
    .filter(e => e.score >= 0)
    .sort(sortFn);

  let left = need;
  const spent = [];
  const updates = [];
  const deletes = [];

  for (const { item } of candidates) {
    if (left <= 0) break;
    const qty = Math.max(0, Math.floor(Number(item.system?.quantity) || 0));
    if (!qty) continue;
    const take = Math.min(qty, left);
    left -= take;
    spent.push({ name: item.name, count: take });
    if (qty - take <= 0) deletes.push(item.id);
    else updates.push({ _id: item.id, "system.quantity": qty - take });
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (deletes.length) await actor.deleteEmbeddedDocuments("Item", deletes);
  return { spent, left };
}

/**
 * Списать походный провиант у героев И из привязанного багажника транспорта + опционально фураж.
 * Сначала списывается еда из сумок героя; нехватку автоматически покрывает общий багажник транспорта!
 */
export async function consumeTransportSupplies({
  days = 1,
  includeFodder = true,
  actorIds = null,
  actors = null,
  toChat = false,
  placeName = ""
} = {}) {
  const nDays = Math.max(1, Math.round(Number(days) || 1));
  const isGM = Boolean(game.user?.isGM);

  let heroes;
  if (Array.isArray(actors) && actors.length) {
    heroes = actors.filter(a => a?.type === "character" && (isGM || a.isOwner));
  } else if (Array.isArray(actorIds) && actorIds.length) {
    heroes = actorIds
      .map(id => game.actors?.get(id) ?? resolveActor(id))
      .filter(a => a?.type === "character" && (isGM || a.isOwner));
  } else {
    heroes = partyActors().filter(a => isGM || a.isOwner);
  }

  const tr = getPartyTransport();
  const summary = tr ? computeTransportSummary(tr) : null;
  const cargoActor = summary?.cargoActor ?? null;
  const canUseCargo = Boolean(cargoActor && (isGM || cargoActor.isOwner));

  const rationSort = (a, b) =>
    (a.score - b.score)
    || (Number(!!a.item.system?.stored) - Number(!!b.item.system?.stored))
    || compareRu(a.item.name, b.item.name);

  const results = [];
  const cargoSpentAll = [];

  for (const hero of heroes) {
    const heroRes = await deductItemsFromActor(hero, nDays, transportRationPriority, rationSort, { includeStored: false });
    let missing = heroRes.left;
    const fromCargo = [];

    if (missing > 0 && canUseCargo) {
      const cargoRes = await deductItemsFromActor(cargoActor, missing, transportRationPriority, rationSort, { includeStored: true });
      missing = cargoRes.left;
      fromCargo.push(...cargoRes.spent);
      cargoSpentAll.push(...cargoRes.spent);
    }

    results.push({
      actorUuid: hero.uuid,
      name: hero.name,
      spent: heroRes.spent,
      fromCargo,
      missing,
      ok: missing === 0
    });
  }

  // Списание фуража для упряжных / вьючных животных
  let fodderSpent = 0;
  let fodderDeferredToGm = 0;
  let fodderMissing = 0;
  let fodderLeft = summary?.fodderDays ?? 0;

  if (includeFodder && summary?.needsFodder && tr.horses > 0) {
    let needFodder = nDays;
    if (canUseCargo) {
      const fRes = await deductItemsFromActor(
        cargoActor,
        needFodder,
        item => (isFodderItem(item) ? 0 : -1),
        (a, b) => compareRu(a.item.name, b.item.name),
        { includeStored: true }
      );
      fodderSpent += needFodder - fRes.left;
      needFodder = fRes.left;
    } else if (!isGM && (summary?.fodderCargo ?? 0) > 0) {
      const coverCargo = Math.min(summary.fodderCargo, needFodder);
      fodderDeferredToGm += coverCargo;
      needFodder -= coverCargo;
    }
    if (needFodder > 0 && tr.fodderDays > 0) {
      const takeReserve = Math.min(tr.fodderDays, needFodder);
      if (isGM) {
        fodderSpent += takeReserve;
        needFodder -= takeReserve;
        await savePartyTransport({ ...tr, fodderDays: Math.max(0, tr.fodderDays - takeReserve) });
      } else {
        fodderDeferredToGm += takeReserve;
        needFodder -= takeReserve;
      }
    }
    fodderMissing = needFodder;
    const nextSummary = computeTransportSummary(getPartyTransport());
    fodderLeft = nextSummary?.fodderDays ?? 0;
  }

  const hungry = results.filter(r => r.missing > 0);
  const cargoUnitsSpent = cargoSpentAll.reduce((s, x) => s + x.count, 0);

  if (toChat) {
    const lines = results.map(r => {
      const ownStr = r.spent.map(s => `${s.name} ×${s.count}`).join(", ");
      const cgStr = r.fromCargo.map(s => `${s.name} ×${s.count}`).join(", ");
      const parts = [];
      if (ownStr) parts.push(ownStr);
      if (cgStr) parts.push(`из багажника: ${cgStr}`);
      const joined = parts.join("; ");
      if (r.ok) return `${r.name}: списано ${joined}.`;
      const missStr = `${r.missing} ${plural(r.missing, "день", "дня", "дней")}`;
      if (joined) return `${r.name}: списано ${joined}, не хватило на ${missStr} (голод!).`;
      return `${r.name}: нет пайков (не хватило на ${missStr} — голод!).`;
    });
    if (includeFodder && summary?.needsFodder && tr.horses > 0) {
      if (fodderMissing > 0) {
        lines.push(`Фураж (${tr.name}): списано ${fodderSpent} дн., не хватило ${fodderMissing} дн. — животные голодают!`);
      } else if (fodderDeferredToGm > 0) {
        lines.push(`Фураж (${tr.name}): в запасе ${fodderLeft} дн. (списание резерва ${fodderDeferredToGm} дн. подтверждает ведущий).`);
      } else {
        lines.push(`Фураж (${tr.name}): списано ${fodderSpent} дн. (осталось на ${fodderLeft} дн.).`);
      }
    }
    const subtitle = `${nDays} ${plural(nDays, "день", "дня", "дней")}${placeName ? ` · ${placeName}` : ""}`;
    await postCard({
      template: "systems/vedmak/templates/chat/alchemy.hbs",
      data: {
        title: tr ? `Припасы отряда · ${tr.name}` : "Походный провиант",
        subtitle,
        lines,
        buttons: []
      }
    });
  }

  return {
    days: nDays,
    results,
    cargoSpent: cargoSpentAll,
    cargoUnitsSpent,
    hungry,
    fodderSpent,
    fodderDeferredToGm,
    fodderMissing,
    fodderLeft,
    ok: hungry.length === 0 && fodderMissing === 0
  };
}

/** Переключить улучшение транспорта (установить бесплатно, купить за кроны или снять). */
export async function toggleTransportUpgrade(upgradeKey, { payCrowns = false, payerUuid = "" } = {}) {
  if (!game.user?.isGM) return refuse("Устанавливать улучшения транспорта может только ведущий.");
  const upg = TRANSPORT_UPGRADES[upgradeKey];
  if (!upg) return null;
  const tr = getPartyTransport({ includeInactive: true });
  if (!tr) return refuse("Сначала выберите транспорт отряда.");

  const has = tr.upgrades.includes(upgradeKey);
  if (has) {
    const nextUpgrades = tr.upgrades.filter(k => k !== upgradeKey);
    const nextMax = tr.baseHpMax + (nextUpgrades.includes("reinforcedHull") ? 25 : 0);
    const saved = await savePartyTransport({
      ...tr,
      upgrades: nextUpgrades,
      hp: Math.min(tr.hp, nextMax)
    });
    playSound("ui-click");
    ui.notifications?.info?.(`Улучшение «${upg.label}» снято.`);
    return saved;
  }

  if (payCrowns && upg.cost > 0) {
    const payer = payerUuid ? resolveActor(payerUuid) : null;
    if (!payer) return refuse("Выберите плательщика (героя или багажник) для покупки улучшения.");
    const have = Math.max(0, Math.floor(Number(payer.system?.money?.crowns ?? 0)));
    if (have < upg.cost) {
      return refuse(`У «${payer.name}» недостаточно крон (${have} из ${upg.cost} кр.).`);
    }
    await payer.update({ "system.money.crowns": have - upg.cost });
    playSound("ui-coin");
    await postCard(
      payer.type === "character" ? payer : null,
      `Улучшение транспорта: ${upg.label}`,
      `<p>На <b>${esc(tr.name)}</b> установлено улучшение <b>${esc(upg.label)}</b> (${esc(upg.effect)}).</p><p class="hint">Оплачено из кошелька «${esc(payer.name)}»: −${upg.cost} кр.</p>`,
      { subtitle: tr.name, icon: upg.icon, speaker: { alias: tr.name } }
    );
  } else {
    playSound("craft-forge");
  }

  const nextUpgrades = [...tr.upgrades, upgradeKey];
  const bonusHp = upgradeKey === "reinforcedHull" ? 25 : 0;
  const nextMax = tr.baseHpMax + (nextUpgrades.includes("reinforcedHull") ? 25 : 0);
  const saved = await savePartyTransport({
    ...tr,
    upgrades: nextUpgrades,
    hp: Math.min(nextMax, tr.hp + bonusHp)
  });
  ui.notifications?.info?.(`Установлено улучшение «${upg.label}» на «${tr.name}».`);
  return saved;
}

/** Изменить прочность транспорта на `delta` (или с учётом ПБ обшивки при уроне). */
export async function adjustTransportHp(delta, { useSp = false } = {}) {
  if (!game.user?.isGM) return refuse("Менять прочность транспорта может только ведущий.");
  const tr = getPartyTransport({ includeInactive: true });
  if (!tr) return null;
  const summary = computeTransportSummary(tr);
  let change = Math.round(Number(delta) || 0);
  if (useSp && change < 0) {
    const rawDmg = Math.abs(change);
    const pierced = Math.max(0, rawDmg - summary.sp);
    if (pierced <= 0) {
      ui.notifications?.info?.(`Обшивка «${tr.name}» (ПБ ${summary.sp}) выдержала удар на ${rawDmg}!`);
      return tr;
    }
    change = -pierced;
  }
  const nextHp = Math.max(0, Math.min(summary.hpMax, summary.hp + change));
  const saved = await savePartyTransport({ ...tr, hp: nextHp });
  playSound(change < 0 ? "damage-bashing" : "craft-forge");
  return saved;
}

/** Починка транспорта проверкой Ремесла (СЛ 14; с Кузнечным ларём — СЛ 12). */
export async function repairTransportWithSkill(actorOrUuid) {
  if (!game.user?.isGM) return refuse("Ремонтировать транспорт отряда может только ведущий.");
  const tr = getPartyTransport({ includeInactive: true });
  if (!tr) return refuse("Нет активного транспорта.");
  const summary = computeTransportSummary(tr);
  if (summary.hp >= summary.hpMax) {
    ui.notifications?.info?.(`«${tr.name}» не нуждается в ремонте (${summary.hp}/${summary.hpMax}).`);
    return null;
  }
  const actor = typeof actorOrUuid === "string" ? resolveActor(actorOrUuid) : actorOrUuid;
  if (!actor) return refuse("Выберите мастера для проверки Ремесла.");
  const dc = summary.hasToolRack ? 12 : 14;
  const res = await actor.rollSkill("crafting", {
    dc,
    skipDialog: false,
    subtitle: `Починка «${tr.name}»${summary.hasToolRack ? " (Кузнечный ларь: СЛ 12)" : ""}`
  });
  if (!res) return null;
  if (!res.success) {
    ui.notifications?.warn?.(`${actor.name} не справился с починкой «${tr.name}» (${res.total} против СЛ ${dc}).`);
    return { ok: false, roll: res, restored: 0 };
  }
  const margin = Math.max(0, (Number(res.total) || dc) - dc);
  const restored = Math.min(summary.hpMax - summary.hp, 5 + margin + (summary.hasToolRack ? 3 : 0));
  const nextHp = Math.min(summary.hpMax, summary.hp + restored);
  await savePartyTransport({ ...tr, hp: nextHp });
  playSound("craft-forge");
  await postCard(
    actor,
    `Починка транспорта: ${tr.name}`,
    `<p><b>${esc(actor.name)}</b> латает корпус (${res.total} против СЛ ${dc}): прочность <b>${summary.hp} → ${nextHp}/${summary.hpMax}</b> (+${restored}).</p>`,
    { subtitle: summary.hasToolRack ? "С Кузнечным ларём" : "Полевой ремонт", icon: "fa-solid fa-hammer" }
  );
  return { ok: true, roll: res, restored, hp: nextHp, hpMax: summary.hpMax };
}

/** Полная починка транспорта за кроны (2 кр. за 1 ед. прочности) или бесплатно силами ведущего. */
export async function repairTransportForCrowns({ payerUuid = "", crownsPerHp = 2, free = false } = {}) {
  if (!game.user?.isGM) return refuse("Ремонтировать транспорт отряда может только ведущий.");
  const tr = getPartyTransport({ includeInactive: true });
  if (!tr) return refuse("Нет активного транспорта.");
  const summary = computeTransportSummary(tr);
  const missing = Math.max(0, summary.hpMax - summary.hp);
  if (missing <= 0) {
    ui.notifications?.info?.(`«${tr.name}» уже в полном порядке.`);
    return null;
  }
  const cost = free ? 0 : Math.max(1, Math.round(missing * crownsPerHp));
  let payerName = "Ведущий";
  if (cost > 0) {
    const payer = payerUuid ? resolveActor(payerUuid) : null;
    if (!payer) return refuse("Выберите, кто оплачивает починку.");
    const have = Math.max(0, Math.floor(Number(payer.system?.money?.crowns ?? 0)));
    if (have < cost) {
      return refuse(`У «${payer.name}» не хватило крон на ремонт (${have} из ${cost} кр.).`);
    }
    await payer.update({ "system.money.crowns": have - cost });
    payerName = payer.name;
    playSound("ui-coin");
  }
  await savePartyTransport({ ...tr, hp: summary.hpMax });
  playSound("craft-forge");
  await postCard(
    null,
    `Ремонт завершён: ${tr.name}`,
    `<p>Прочность восстановлена: <b>${summary.hp} → ${summary.hpMax}/${summary.hpMax}</b> (+${missing}).${cost > 0 ? ` Оплачено («${esc(payerName)}»): <b>${cost} кр.</b>` : " Без оплаты."}</p>`,
    { subtitle: "Мастерская / обозники", icon: "fa-solid fa-wrench", speaker: { alias: tr.name } }
  );
  return { ok: true, restored: missing, cost, hp: summary.hpMax };
}
