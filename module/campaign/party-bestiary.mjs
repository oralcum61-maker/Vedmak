// «Бестиарий отряда» (Codex, PLAN 4.363 — закрывает F6):
// Единое мировое хранилище изученных видов чудовищ (настройка мира `partyBestiary`).
// Знания, открытые проверкой «Монстрологии» на одном unlinked-токене, навсегда сохраняются для всего вида
// на всех сценах, отображаются в книге «Бестиарий отряда» у игроков и подсвечивают слабости в Combat HUD.

import { SYSTEM_ID, esc, cleanHtml, normName, compareRu, refuse } from "../util.mjs";
import { MONSTER_CLASSES, THREAT_COMPLEXITY, THREAT_DIFFICULTY } from "../data/actor/monster.mjs";
import { RESIST_KEYS } from "../config/combat.mjs";
import { asGM, registerGMHandler, setWorldSetting } from "../core/sockets.mjs";

export const BESTIARY_SETTING = "partyBestiary";

/** Классические ведьмачьи подсказки по маслам и знакам на основе класса чудовища. */
export const CLASS_TACTICS = {
  necrophage: { oil: "Масло против трупоедов",  signs: "Игни, Аард",       bombs: "Танцующая звезда" },
  vampire:    { oil: "Масло против вампиров",   signs: "Ирден, Игни",      bombs: "Лунная пыль, Чёртов гриб" },
  specter:    { oil: "Масло против призраков",  signs: "Ирден (обязат.!)", bombs: "Лунная пыль" },
  relict:     { oil: "Масло против реликтов",   signs: "Игни, Квен",       bombs: "Двимеритовая, Самум" },
  hybrid:     { oil: "Масло против гибридов",   signs: "Аард (сбить), Квен", bombs: "Картечь" },
  draconid:   { oil: "Масло против драконидов", signs: "Аард, Квен",       bombs: "Картечь, Северный ветер" },
  insectoid:  { oil: "Масло против инсектоидов",signs: "Игни, Аард",       bombs: "Северный ветер, Дракон" },
  cursed:     { oil: "Масло против проклятых",  signs: "Квен, Игни",       bombs: "Лунная пыль, Чёртов гриб" },
  elementa:   { oil: "Масло против духов стихий",signs: "Квен, Аард",      bombs: "Двимеритовая бомба" },
  ogroid:     { oil: "Масло против огров",      signs: "Аксий, Квен",      bombs: "Северный ветер" },
  beast:      { oil: "Масло против зверей",     signs: "Игни, Аксий",      bombs: "Танцующая звезда" },
  humanoid:   { oil: "Масло против повешенных", signs: "Аксий, Аард",      bombs: "Самум, Танцующая звезда" }
};

const METAL_LABEL = {
  silver: "Серебро",
  meteorite: "Метеоритная сталь"
};

/** Очистить имя токена от нумерации (#1, №2) и пресетов масштабирования ((Раненый), (Вожак)), чтобы все копии вида делили одну запись. */
export function cleanSpeciesName(raw) {
  return String(raw ?? "")
    .replace(/\s*(?:#|№)\s*\d+\b/g, "")
    .replace(/\s*\((?:массовка|раненый|вожак|элита|альфа|босс|матёрый)\)\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function speciesKeyFor(monsterOrName) {
  if (!monsterOrName) return "";
  if (typeof monsterOrName === "string") return normName(cleanSpeciesName(monsterOrName));
  const baseName = monsterOrName.baseActor?.name || monsterOrName.name || "";
  return normName(cleanSpeciesName(baseName));
}

export function readPartyBestiary() {
  try {
    const raw = game.settings.get(SYSTEM_ID, BESTIARY_SETTING);
    if (raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object") {
      return foundry.utils.deepClone(raw);
    }
  } catch {}
  return { v: 1, entries: {} };
}

export async function savePartyBestiary(store) {
  if (!game.user?.isGM) return;
  await setWorldSetting(BESTIARY_SETTING, { v: 1, entries: store.entries ?? {} });
}

/** Извлечь снимок данных чудовища для Бестиария отряда. */
export function extractMonsterCodexData(monster) {
  const sys = monster.system ?? {};
  const cls = sys.monsterClass || "necrophage";
  const tac = CLASS_TACTICS[cls] ?? {};
  const name = cleanSpeciesName(monster.baseActor?.name || monster.name || "Существо");
  const key = speciesKeyFor(name);
  const weakMetal = sys.weakness ? (METAL_LABEL[sys.weakness] ?? sys.weakness) : "";
  const suscepts = [
    ...(sys.susceptibilities ?? []).map(k => RESIST_KEYS[k] ?? k),
    ...(sys.info?.susceptText ? [sys.info.susceptText] : [])
  ].filter(Boolean);
  const resists = [
    ...(sys.resistances ?? []).map(k => RESIST_KEYS[k] ?? k),
    ...(sys.info?.resistText ? [sys.info.resistText] : [])
  ].filter(Boolean);
  const immunes = [
    ...(sys.immunities ?? []).map(k => RESIST_KEYS[k] ?? k),
    ...(sys.info?.immunityText ? [sys.info.immunityText] : [])
  ].filter(Boolean);
  const lootNames = [...new Set((sys.loot ?? []).map(l => String(l?.name ?? "").trim()).filter(Boolean))];
  const threatLbl = [
    THREAT_COMPLEXITY[sys.threat?.complexity] ?? "",
    THREAT_DIFFICULTY[sys.threat?.difficulty] ?? ""
  ].filter(Boolean).join(" · ");

  return {
    key,
    name,
    img: monster.img || "systems/vedmak/assets/fan/monsters/mons-wraith.webp",
    monsterClass: cls,
    classLabel: MONSTER_CLASSES[cls] ?? cls,
    threatLabel: threatLbl,
    habitat: sys.info?.habitat || "",
    senses: sys.info?.senses || "",
    weakMetal,
    susceptibilities: suscepts,
    resistances: resists,
    immunities: immunes,
    oilHint: tac.oil || "",
    signHint: tac.signs || "",
    bombHint: tac.bombs || "",
    lootNames,
    commonHtml: String(sys.commonKnowledge ?? "").trim() ? cleanHtml(String(sys.commonKnowledge).trim()) : "",
    witcherHtml: String(sys.witcherKnowledge ?? "").trim() ? cleanHtml(String(sys.witcherKnowledge).trim()) : "",
    commonDC: Number(sys.knowledge?.commonDC) || 14,
    witcherDC: Number(sys.knowledge?.witcherDC) || 14
  };
}

/** Открыть (или обновить) запись о виде чудовища в мировом Бестиарии отряда (только ведущий). */
export async function unlockBestiaryEntry(monster, kind = "common", {
  encounteredDelta = 0,
  slainDelta = 0,
  notify = false
} = {}) {
  if (!game.user?.isGM || !monster || monster.type !== "monster") return null;
  const snap = extractMonsterCodexData(monster);
  if (!snap.key) return null;

  const store = readPartyBestiary();
  const prev = store.entries[snap.key] ?? {
    ...snap,
    commonUnlocked: false,
    witcherUnlocked: false,
    partyNotes: "",
    encountered: 0,
    slain: 0,
    updatedAt: 0
  };

  const entry = {
    ...prev,
    ...snap,
    commonUnlocked: prev.commonUnlocked || kind === "common" || kind === "both",
    witcherUnlocked: prev.witcherUnlocked || kind === "witcher" || kind === "both",
    partyNotes: prev.partyNotes ?? "",
    encountered: Math.max(0, (Number(prev.encountered) || 0) + (Number(encounteredDelta) || 0)),
    slain: Math.max(0, (Number(prev.slain) || 0) + (Number(slainDelta) || 0)),
    updatedAt: Date.now()
  };

  // Если открыли ведьмачьи знания — народные поверья тоже видны (или по желанию ГМ)
  store.entries[snap.key] = entry;
  await savePartyBestiary(store);
  if (notify) {
    ui.notifications?.info?.(`Бестиарий отряда обновлён: «${entry.name}».`);
  }
  return entry;
}

/** Увеличить счётчик побеждённых особей (вызывается по итогам боя). */
export async function recordBestiarySlain(monsters = []) {
  const list = Array.isArray(monsters) ? monsters : (monsters ? [monsters] : []);
  if (!game.user?.isGM || !list.length) return;
  const store = readPartyBestiary();
  let changed = false;
  for (const m of list) {
    if (!m || m.type !== "monster" || m.system?.isHumanoid) continue;
    const key = speciesKeyFor(m);
    if (!key) continue;
    const prev = store.entries[key];
    if (prev) {
      prev.slain = (Number(prev.slain) || 0) + 1;
      prev.encountered = Math.max(prev.slain, (Number(prev.encountered) || 0) + 1);
      prev.updatedAt = Date.now();
      changed = true;
    }
  }
  if (changed) await savePartyBestiary(store);
}

export function getBestiaryEntry(monsterOrKey) {
  const key = speciesKeyFor(monsterOrKey);
  if (!key) return null;
  return readPartyBestiary().entries[key] ?? null;
}

export function listBestiaryEntries({ includeHiddenForGM = true } = {}) {
  const gm = Boolean(game.user?.isGM);
  const entries = Object.values(readPartyBestiary().entries ?? {});
  return entries
    .filter(e => (gm && includeHiddenForGM) || e.commonUnlocked || e.witcherUnlocked)
    .sort((a, b) => compareRu(a.name, b.name));
}

/**
 * Краткая тактическая подсказка для Combat HUD при наведении/выборе цели-чудовища.
 * Игроку показывается только если в Бестиарии отряда открыты «Ведьмачьи знания» этого вида!
 */
export function bestiaryHudHintFor(monster) {
  if (!monster || monster.type !== "monster" || monster.system?.isHumanoid) return null;
  if (!game.user?.isGM && String(monster.getFlag?.("vedmak", "hiddenName") || monster.token?.getFlag?.("vedmak", "hiddenName") || "").trim()) {
    return null;
  }
  const entry = getBestiaryEntry(monster);
  if (!entry || !entry.witcherUnlocked) return null;
  const chips = [];
  if (entry.weakMetal) chips.push(entry.weakMetal);
  if (entry.oilHint) chips.push(entry.oilHint);
  if (entry.susceptibilities?.length) chips.push(`Слабость: ${entry.susceptibilities.slice(0, 3).join(", ")}`);
  else if (entry.signHint) chips.push(`Знаки: ${entry.signHint}`);
  if (!chips.length) return null;
  return {
    key: entry.key,
    name: entry.name,
    summary: chips.join(" · "),
    tip: `Бестиарий отряда — ${entry.name}: ${chips.join(" | ")}. Нажмите, чтобы открыть статью.`
  };
}

/** Операции над Бестиарием (ведущий — всё; игроки — редактирование общих заметок отряда по открытой записи). */
export async function handlePartyBestiaryOp(data, userId) {
  const user = game.users.get(userId);
  if (!user) return { ok: false };
  const gm = Boolean(user.isGM);
  const store = readPartyBestiary();
  const key = String(data?.key ?? "");
  const op = String(data?.op ?? "");

  if (op === "setNote") {
    const entry = store.entries[key];
    if (!entry || (!gm && !entry.commonUnlocked && !entry.witcherUnlocked)) {
      return { ok: false, error: "Запись недоступна." };
    }
    entry.partyNotes = String(data.note ?? "").slice(0, 2000);
    entry.updatedAt = Date.now();
    await savePartyBestiary(store);
    return { ok: true };
  }
  if (!gm) return { ok: false, error: "Только для ведущего." };

  if (op === "toggle") {
    const entry = store.entries[key];
    if (!entry) return { ok: false };
    if (data.field === "commonUnlocked" || data.field === "witcherUnlocked") {
      entry[data.field] = Boolean(data.value);
      entry.updatedAt = Date.now();
      await savePartyBestiary(store);
    }
    return { ok: true };
  }
  if (op === "delete") {
    delete store.entries[key];
    await savePartyBestiary(store);
    return { ok: true };
  }
  return { ok: false };
}

export async function partyBestiaryOp(data) {
  registerPartyBestiary();
  return asGM("partyBestiaryOp", data);
}

let registered = false;
export function registerPartyBestiary() {
  if (registered) return;
  registered = true;
  registerGMHandler("partyBestiaryOp", handlePartyBestiaryOp, {
    auth: "active",
    serialKey: () => "partyBestiary"
  });
}
