// Лёгкое чтение состояния скакуна и носимого транспорта (без диалогов/бросков/сокетов).

import { MOUNTS } from "../config/combat.mjs";
import { isAway } from "../config/containers.mjs";

const SYS = "vedmak";

export const MOUNT_PRESETS = {
  horse:    { name: "Лошадь",           hp: 30,  hpMax: 30,  armor: 0,  calm: true },
  warhorse: { name: "Боевой конь",      hp: 40,  hpMax: 40,  armor: 5,  calm: true },
  mule:     { name: "Мул",              hp: 25,  hpMax: 25,  armor: 0,  calm: true },
  ox:       { name: "Вол",              hp: 35,  hpMax: 35,  armor: 0,  calm: true },
  cart:     { name: "Повозка",          hp: 50,  hpMax: 50,  armor: 5,  calm: true },
  carriage: { name: "Карета",           hp: 60,  hpMax: 60,  armor: 5,  calm: true },
  sailboat: { name: "Парусная лодка",   hp: 40,  hpMax: 40,  armor: 5,  calm: true },
  ship:     { name: "Парусный корабль", hp: 100, hpMax: 100, armor: 10, calm: true },
  cutter:   { name: "Куттер",           hp: 120, hpMax: 120, armor: 10, calm: true }
};

/** Снаряжение категории «Упряжь и транспорт», которое НЕ является самим скакуном/транспортом (сёдла, сумы, броня, обвес). */
const MOUNT_TACK_RE = /(седл|шоры|сума(?![а-яё])|сумы(?![а-яё])|переметн|перемётн|доспех|обшивк|(?:шипованн\S+|стальн\S+)\s+кол[её]с|кол[её]са\s+с\s+зуб|койк|отделен|хранилищ|желоб|жёлоб|мастерск|камуфляж|затворк|дополнительн\S*\s+мест)/i;

/** Подобрать ключ справочника MOUNTS по названию скакуна или транспорта. */
export function inferMountKey(name) {
  const s = String(name ?? "").trim();
  if (!s) return "horse";
  if (/боево\S*\s+кон|дестриэ|рыцарск\S*\s+кон/i.test(s)) return "warhorse";
  if (/мул|ос[её]л|ишак/i.test(s)) return "mule";
  if (/(?<![а-яё])вол(?![а-яё])|(?<![а-яё])бык(?![а-яё])/i.test(s)) return "ox";
  if (/карет/i.test(s)) return "carriage";
  if (/повозк|фургон|теле[гж]|гэдвх|хижина\s+на\s+кол[её]с/i.test(s)) return "cart";
  if (/куттер/i.test(s)) return "cutter";
  if (/корабл|драккар|галер|судн/i.test(s)) return "ship";
  if (/лодк|баркас|парусн/i.test(s)) return "sailboat";
  return "horse";
}

/** Найти носимый (не убранный в хранилище) предмет-скакун/транспорт актёра, отсекая сёдла, сумы и улучшения. */
export function findMountGearItem(actor) {
  const items = (actor?.items ?? []).filter(i =>
    i.type === "gear"
    && i.system?.category === "mount"
    && (Number(i.system?.quantity ?? 1) > 0)
    && !isAway(i, actor)
    && !MOUNT_TACK_RE.test(String(i.name ?? ""))
  );
  if (!items.length) return null;
  items.sort((a, b) => {
    const eq = Number(!!b.system?.equipped) - Number(!!a.system?.equipped);
    if (eq) return eq;
    const vehA = MOUNTS[inferMountKey(a.name)]?.vehicle ? 1 : 0;
    const vehB = MOUNTS[inferMountKey(b.name)]?.vehicle ? 1 : 0;
    if (vehA !== vehB) return vehA - vehB;
    return (a.sort ?? 0) - (b.sort ?? 0);
  });
  return items[0] ?? null;
}

/** ПБ конских доспехов среди носимого снаряжения «Упряжь и транспорт» (для живых скакунов). */
function mountBardingArmor(actor, key) {
  if (!actor || MOUNTS[key]?.vehicle) return 0;
  let best = 0;
  for (const i of actor.items ?? []) {
    if (i.type !== "gear" || i.system?.category !== "mount" || isAway(i, actor)) continue;
    if (!/доспех/i.test(String(i.name ?? ""))) continue;
    const desc = String(i.system?.description ?? "").replace(/<[^>]+>/g, " ");
    const m = desc.match(/(?:ПБ|Прочность)\s*[:=]?\s*(\d+)/i);
    if (m) best = Math.max(best, Number(m[1]) || 0);
    else if (/кольчуж/i.test(i.name)) best = Math.max(best, 15);
    else if (/кожан/i.test(i.name)) best = Math.max(best, 10);
  }
  return best;
}

/**
 * Прочитать состояние скакуна актёра из `flags.vedmak.mount` с автоподхватом носимого предмета-скакуна
 * (`gear` категории `mount`, не убранного в хранилище), если явный флаг ещё не задан.
 */
export function getMountState(actor, mountKey = null) {
  const savedRaw = actor?.getFlag?.(SYS, "mount");
  const hasSaved = Boolean(savedRaw && typeof savedRaw === "object" && Object.keys(savedRaw).length > 0);
  const saved = hasSaved ? savedRaw : {};
  const gearItem = findMountGearItem(actor);

  const resolvedKey = (hasSaved && saved.key && MOUNTS[saved.key])
    ? saved.key
    : (hasSaved && saved.name)
      ? inferMountKey(saved.name)
      : (mountKey && MOUNTS[mountKey])
        ? mountKey
        : gearItem
          ? inferMountKey(gearItem.name)
          : "horse";

  const base = MOUNT_PRESETS[resolvedKey] ?? MOUNT_PRESETS.horse;
  let defaultName = base.name;
  let defaultHpMax = base.hpMax;
  let defaultArmor = base.armor;
  if (!hasSaved && gearItem) {
    defaultName = String(gearItem.name ?? "").trim() || base.name;
    const desc = String(gearItem.system?.description ?? "").replace(/<[^>]+>/g, " ");
    const hpMatch = desc.match(/ПЗ\s*[:=]?\s*(\d+)/i);
    if (hpMatch && Number(hpMatch[1]) > 0) defaultHpMax = Number(hpMatch[1]);
    defaultArmor = Math.max(defaultArmor, mountBardingArmor(actor, resolvedKey));
  }

  const hpMax = Math.max(1, Number(saved.hpMax ?? defaultHpMax) || defaultHpMax);
  const rawHp = saved.hp !== undefined ? Number(saved.hp) : hpMax;
  const hp = Math.max(0, Math.min(hpMax, Number.isFinite(rawHp) ? rawHp : hpMax));
  const rawArmor = saved.armor !== undefined ? Number(saved.armor) : defaultArmor;
  const armor = Math.max(0, Number.isFinite(rawArmor) ? rawArmor : defaultArmor);
  const active = hasSaved
    ? (saved.active !== undefined ? !!saved.active : true)
    : Boolean(gearItem);

  return {
    active,
    key: resolvedKey,
    itemId: gearItem?.id ?? null,
    name: String(saved.name ?? defaultName).trim() || defaultName,
    hp,
    hpMax,
    armor,
    calm: saved.calm !== undefined ? !!saved.calm : true
  };
}
