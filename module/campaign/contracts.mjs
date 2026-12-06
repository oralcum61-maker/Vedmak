// Доска заказов и фракции кампании (PLAN 4.289):
//  - Единый журнал ведьмачьих контрактов и заданий (настройка мира `contracts`) со связкой к карте Континента,
//    бестиарию, окну «Расследования», встречному торгу и автоматической выплате крон отряду;
//  - Трекер репутации у королевств и фракций (настройка мира `factions`) со шкалой −3…+3,
//    автоматическим влиянием на цены лавок и летописью деяний партии.

import { SYSTEM_ID, esc, refuse, partyActors } from "../util.mjs";
import { postCard } from "../core/cards.mjs";
import { rollD10 } from "../dice/check.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import {
  DIPLOMAT_STANDING_LEVELS, DIPLOMAT_SCALE_PRESETS, DIPLOMAT_RUMOR_SPEEDS,
  FACTION_GROUPS, FACTIONS_CATALOG, factionCatalogEntry,
  clampStanding100, standing3To100, standing100To3, diplomatStandingInfo, factionStanding100
} from "../config/factions-catalog.mjs";

export {
  DIPLOMAT_STANDING_LEVELS, DIPLOMAT_SCALE_PRESETS, DIPLOMAT_RUMOR_SPEEDS,
  FACTION_GROUPS, FACTIONS_CATALOG, factionCatalogEntry,
  clampStanding100, standing3To100, standing100To3, diplomatStandingInfo, factionStanding100
};

export const CONTRACT_STATUSES = {
  available: { label: "На доске",   icon: "fa-solid fa-scroll",        tone: "gold" },
  active:    { label: "В работе",   icon: "fa-solid fa-compass",       tone: "run"  },
  done:      { label: "Выполнен",   icon: "fa-solid fa-circle-check",  tone: "ok"   },
  failed:    { label: "Провален",   icon: "fa-solid fa-skull",         tone: "bad"  }
};

/** Шкала отношения фракций: −3 Вражда … +3 Союзники (влияет на наценку и выкуп в связанных лавках). */
export const STANDING_LEVELS = {
  "-3": { value: -3, label: "Вражда",         tone: "bad",  markupDelta:  25, buybackDelta: -20, socialHint: "−2 к соц. проверкам · наценка +25%" },
  "-2": { value: -2, label: "Неприязнь",      tone: "bad",  markupDelta:  15, buybackDelta: -10, socialHint: "−1 к соц. проверкам · наценка +15%" },
  "-1": { value: -1, label: "Недоверие",      tone: "warn", markupDelta:  10, buybackDelta:  -5, socialHint: "наценка +10%" },
  "0":  { value:  0, label: "Нейтралитет",    tone: "neu",  markupDelta:   0, buybackDelta:   0, socialHint: "обычные цены" },
  "1":  { value:  1, label: "Уважение",       tone: "good", markupDelta:  -5, buybackDelta:   5, socialHint: "скидка 5% · выкуп +5%" },
  "2":  { value:  2, label: "Покровительство",tone: "good", markupDelta: -10, buybackDelta:  10, socialHint: "+1 к соц. проверкам · скидка 10%" },
  "3":  { value:  3, label: "Союзники",       tone: "gold", markupDelta: -15, buybackDelta:  15, socialHint: "+2 к соц. проверкам · скидка 15%" }
};

export const DEFAULT_FACTION_CRESTS = {
  temeria:     "systems/vedmak/assets/heraldry/temeria.webp",
  redania:     "systems/vedmak/assets/heraldry/redania.webp",
  nilfgaard:   "systems/vedmak/assets/heraldry/nilfgaard.webp",
  novigrad:    "systems/vedmak/assets/heraldry/novigrad.webp",
  skellige:    "systems/vedmak/assets/heraldry/skellige.webp",
  toussaint:   "systems/vedmak/assets/heraldry/toussaint.webp",
  mahakam:     "systems/vedmak/assets/heraldry/mahakam.webp",
  scoiatael:   "systems/vedmak/assets/heraldry/scoiatael.webp",
  lodge:       "systems/vedmak/assets/heraldry/lodge.svg",
  eternalFire: "systems/vedmak/assets/heraldry/eternal-fire.svg"
};

export const DEFAULT_FACTIONS = [
  { id: "temeria",     name: "Королевство Темерия",        crest: DEFAULT_FACTION_CRESTS.temeria,     icon: "fa-solid fa-chess-rook",        color: "#2b4a78", standing: 0, visible: true, notes: "Вызима, Марибор, Синие Полоски и темерские партизаны.", gmNotes: "", deeds: [] },
  { id: "redania",     name: "Королевство Редания",        crest: DEFAULT_FACTION_CRESTS.redania,     icon: "fa-solid fa-crow",              color: "#8c2622", standing: 0, visible: true, notes: "Третогор, Оксенфурт, разведка и охотники за колдуньями.", gmNotes: "", deeds: [] },
  { id: "nilfgaard",   name: "Империя Нильфгаард",         crest: DEFAULT_FACTION_CRESTS.nilfgaard,   icon: "fa-solid fa-sun",               color: "#c9a44c", standing: 0, visible: true, notes: "Имперские легионы, наместники и торговые гильдии Юга.", gmNotes: "", deeds: [] },
  { id: "novigrad",    name: "Вольный город Новиград",     crest: DEFAULT_FACTION_CRESTS.novigrad,    icon: "fa-solid fa-fire",              color: "#b8432c", standing: 0, visible: true, notes: "Купеческие дома, преступная «Большая четвёрка» и стража храма.", gmNotes: "", deeds: [] },
  { id: "skellige",    name: "Кланы Скеллиге",             crest: DEFAULT_FACTION_CRESTS.skellige,    icon: "fa-solid fa-anchor",            color: "#3f6e8c", standing: 0, visible: true, notes: "Ярлы островов, друиды Гединейта и морские налётчики.", gmNotes: "", deeds: [] },
  { id: "toussaint",   name: "Княжество Туссент",          crest: DEFAULT_FACTION_CRESTS.toussaint,   icon: "fa-solid fa-wine-glass",        color: "#7e3358", standing: 0, visible: true, notes: "Боклер, странствующие рыцари и виноделы долины Сансретур.", gmNotes: "", deeds: [] },
  { id: "mahakam",     name: "Старостат Махакам",          crest: DEFAULT_FACTION_CRESTS.mahakam,     icon: "fa-solid fa-hammer",            color: "#6b5a45", standing: 0, visible: true, notes: "Кланы краснолюдов, гномьи кузни и Добровольческая рать.", gmNotes: "", deeds: [] },
  { id: "scoiatael",   name: "Скоя'таэли и Старший Народ", crest: DEFAULT_FACTION_CRESTS.scoiatael,   icon: "fa-solid fa-leaf",              color: "#3e6b48", standing: 0, visible: true, notes: "Лесные отряды «Белок», Доль Блатанна и дриады Брокилона.", gmNotes: "", deeds: [] },
  { id: "lodge",       name: "Чародеи и Капитул",          crest: DEFAULT_FACTION_CRESTS.lodge,       icon: "fa-solid fa-hat-wizard",        color: "#694891", standing: 0, visible: true, notes: "Академии Аретузы и Бан Арда, чародейки и тайные круги.", gmNotes: "", deeds: [] },
  { id: "eternalFire", name: "Церковь Вечного Огня",       crest: DEFAULT_FACTION_CRESTS.eternalFire, icon: "fa-solid fa-fire-flame-curved", color: "#c25d27", standing: 0, visible: true, notes: "Жрецы, инквизиция и орденские рыцари.", gmNotes: "", deeds: [] }
];

/** Путь к гербу фракции (подхватывает герб и для миров, сохранённых до добавления гербов). */
export function factionCrest(fac) {
  if (!fac) return "";
  return fac.crest || DEFAULT_FACTION_CRESTS[fac.id] || "";
}

const clampStanding = n => Math.max(-3, Math.min(3, Math.round(Number(n) || 0)));

export function standingInfo(n) {
  return STANDING_LEVELS[String(clampStanding(n))] ?? STANDING_LEVELS["0"];
}

/** Эффективная информация о ступени фракции с учётом тумблера «Книга дипломата». */
export function effectiveStandingInfo(fac) {
  if (ccEnabled("diplomatsLedger")) {
    const val = factionStanding100(fac);
    const info = diplomatStandingInfo(val);
    return { value: val, signed: `${val > 0 ? "+" : ""}${val}`, info, diplomat: true };
  }
  const val = clampStanding(fac?.standing ?? 0);
  const info = standingInfo(val);
  return { value: val, signed: `${val > 0 ? "+" : ""}${val}`, info: { ...info, refuse: false }, diplomat: false };
}

/** Обогатить запись фракции справочником 32 фракций (перки, враги, группа, история). */
export function enrichFaction(fac) {
  if (!fac) return null;
  const cat = factionCatalogEntry(fac.id);
  const st100 = factionStanding100(fac);
  return {
    ...fac,
    standing100: st100,
    group: fac.group || cat?.group || "kingdoms",
    rivals: Array.isArray(fac.rivals) && fac.rivals.length ? fac.rivals : (cat?.rivals ?? []),
    history: fac.history || cat?.history || fac.notes || "",
    allyPerk: fac.allyPerk || cat?.allyPerk || "",
    championPerk: fac.championPerk || cat?.championPerk || "",
    allyUnlocked: st100 >= 11,
    championUnlocked: st100 >= 51
  };
}

/** Является ли партия Поборником (+51) у Гавенкаров (для 100% выкупа контрабанды). */
export function isHavekarChampion() {
  if (!ccEnabled("diplomatsLedger")) return false;
  const f = factions().find(x => x.id === "havekar");
  return !!f && factionStanding100(f) >= 51;
}

/** Является ли партия Союзником (+11) у Махакамских кланов (для льготных ссуд банка). */
export function isMahakamAlly() {
  if (!ccEnabled("diplomatsLedger")) return false;
  const f = factions().find(x => x.id === "mahakam");
  return !!f && factionStanding100(f) >= 11;
}

/** Прочитать очередь слухов в пути (`diplomatRumors`). */
export function diplomatRumors() {
  try {
    return foundry.utils.deepClone(game.settings.get(SYSTEM_ID, "diplomatRumors")?.list ?? []);
  } catch {
    return [];
  }
}

export async function saveDiplomatRumors(list) {
  if (!game.user.isGM) return;
  await game.settings.set(SYSTEM_ID, "diplomatRumors", { list });
}

/** Добавить фракцию из каталога 32 фракций в активный список мира. */
export async function addCatalogFaction(catalogId) {
  if (!game.user.isGM) return refuse("Добавлять фракции может только ведущий.");
  const cat = factionCatalogEntry(catalogId);
  if (!cat) return null;
  const list = factions();
  const exists = list.find(f => f.id === cat.id);
  if (exists) return exists;
  const created = {
    id: cat.id,
    name: cat.name,
    crest: cat.crest || DEFAULT_FACTION_CRESTS[cat.id] || "",
    icon: cat.icon,
    color: cat.color,
    group: cat.group,
    rivals: [...(cat.rivals ?? [])],
    standing: 0,
    standing100: 0,
    visible: true,
    notes: cat.history,
    gmNotes: "",
    allyPerk: cat.allyPerk,
    championPerk: cat.championPerk,
    deeds: []
  };
  list.push(created);
  await saveFactions(list);
  return created;
}

/** Прочитать заказы мира. */
export function contracts() {
  try {
    return foundry.utils.deepClone(game.settings.get(SYSTEM_ID, "contracts")?.list ?? []);
  } catch {
    return [];
  }
}

export async function saveContracts(list) {
  if (!game.user.isGM) return;
  await game.settings.set(SYSTEM_ID, "contracts", { list });
}

/** Создать заготовку нового заказа. */
export function newContract(patch = {}) {
  return {
    id: foundry.utils.randomID(),
    title: "Новый заказ",
    status: "available",
    client: "",
    location: "",
    reward: "200 крон",
    skulls: 3,
    factionId: "",
    factionDelta: 1,
    monsterUuid: "",
    monsterCount: 1,
    hazardId: "",
    mapId: "continent",
    mapLng: null,
    mapLat: null,
    mysteryId: "",
    summary: "",
    gmNotes: "",
    visible: true,
    haggled: false,
    steps: [
      { id: foundry.utils.randomID(), text: "Выяснить подробности у заказчика", done: false },
      { id: foundry.utils.randomID(), text: "Выследить и устранить угрозу", done: false },
      { id: foundry.utils.randomID(), text: "Забрать награду", done: false }
    ],
    createdAt: game.time?.worldTime ?? 0,
    completedAt: null,
    ...patch
  };
}

/** Прочитать фракции мира (если пусто — возвращаются канонические фракции по умолчанию). */
export function factions() {
  try {
    const saved = game.settings.get(SYSTEM_ID, "factions");
    if (saved?.seeded || (Array.isArray(saved?.list) && saved.list.length)) {
      return foundry.utils.deepClone(saved.list ?? []);
    }
  } catch { /* fallback */ }
  return foundry.utils.deepClone(DEFAULT_FACTIONS);
}

export async function saveFactions(list) {
  if (!game.user.isGM) return;
  await game.settings.set(SYSTEM_ID, "factions", { seeded: true, list });
}

export function newFaction(patch = {}) {
  return {
    id: `fac_${foundry.utils.randomID(6)}`,
    name: "Новая фракция",
    icon: "fa-solid fa-shield-halved",
    color: "#8f7546",
    standing: 0,
    visible: true,
    notes: "",
    gmNotes: "",
    deeds: [],
    ...patch
  };
}

/** Найти модификаторы лавки по id фракции (для умной лавки Block #5 + Книга дипломата). */
export function factionShopModifiers(factionId) {
  if (!factionId) return { faction: null, info: STANDING_LEVELS["0"], markupDelta: 0, buybackDelta: 0, refuse: false };
  const fac = factions().find(f => f.id === factionId) ?? null;
  if (!fac) return { faction: null, info: STANDING_LEVELS["0"], markupDelta: 0, buybackDelta: 0, refuse: false };
  const eff = effectiveStandingInfo(fac);
  return {
    faction: fac,
    info: eff.info,
    markupDelta: eff.info.markupDelta ?? 0,
    buybackDelta: eff.info.buybackDelta ?? 0,
    refuse: Boolean(eff.info.refuse)
  };
}

/**
 * Изменить репутацию у фракции и записать деяние в её летопись.
 * При включённой «Книге дипломата» работает по шкале −100..+100 (не трогая старое поле `standing`),
 * поддерживает задержку слухов (Календарь) и Правило цепной реакции для враждебных фракций (`rivalsDelta`).
 */
export async function shiftFactionStanding(factionId, delta, reason = "", opts = {}) {
  if (!game.user.isGM) return refuse("Изменять репутацию фракций может только ведущий.");
  const list = factions();
  const fac = list.find(f => f.id === factionId);
  if (!fac) return null;

  const dipOn = ccEnabled("diplomatsLedger");
  const speed = opts.speed ?? "local";
  const visibility = opts.visibility ?? "public";
  const rivalsDelta = Array.isArray(opts.rivalsDelta) ? opts.rivalsDelta : [];

  // Отложенный слух (региональный 1d6 дней / глобальный 2d6 недель) — ставим в очередь Календаря!
  if (dipOn && (speed === "regional" || speed === "global") && !opts.immediate) {
    const cfg = DIPLOMAT_RUMOR_SPEEDS[speed];
    const roll = await new Roll(cfg.formula).evaluate();
    const count = Math.max(1, Number(roll.total) || 1);
    const now = game.time?.worldTime ?? 0;
    const deliverAt = now + count * cfg.unitSec;
    const rumors = diplomatRumors();
    const rumor = {
      id: foundry.utils.randomID(),
      factionId: fac.id,
      factionName: fac.name,
      delta: Math.round(Number(delta) || 0),
      reason: reason || (delta > 0 ? "Заслуга перед фракцией" : "Ухудшение отношений"),
      visibility,
      rivalsDelta: visibility === "public" ? rivalsDelta : [],
      speed,
      rollText: `${count} ${speed === "regional" ? "дн." : "нед."} (${cfg.formula})`,
      createdAt: now,
      deliverAt,
      deliverLabel: game.vedmak?.calendar?.formatDate?.(deliverAt)?.dateLabel ?? `+${count} ${speed === "regional" ? "дн." : "нед."}`,
      notified: false
    };
    rumors.unshift(rumor);
    await saveDiplomatRumors(rumors);
    ui.notifications.info(`Вести для «${fac.name}» в пути: прибудут через ${rumor.rollText}.`);
    return { queued: true, rumor };
  }

  const dateLabel = game.vedmak?.calendar?.formatDate?.()?.dateLabel ?? "";
  if (dipOn) {
    const prev = factionStanding100(fac);
    const next = clampStanding100(prev + Number(delta || 0));
    fac.standing100 = next;
    // Старое поле fac.standing (−3..+3) НЕ затирается: при выключении тумблера возвращается исходное!
    if (reason || next !== prev) {
      fac.deeds ??= [];
      const tag = visibility === "secret" ? " [тайно]" : "";
      fac.deeds.unshift({
        id: foundry.utils.randomID(),
        text: `${reason || (delta > 0 ? "Заслуга перед фракцией" : "Ухудшение отношений")}${tag}`,
        delta: next - prev,
        scale100: true,
        date: dateLabel
      });
      fac.deeds = fac.deeds.slice(0, 40);
    }
    // Цепная реакция (только при публичных действиях!)
    if (visibility === "public" && rivalsDelta.length) {
      for (const rv of rivalsDelta) {
        const rFac = list.find(x => x.id === rv.id);
        const rDelta = Math.round(Number(rv.delta) || 0);
        if (!rFac || !rDelta) continue;
        const rPrev = factionStanding100(rFac);
        const rNext = clampStanding100(rPrev + rDelta);
        rFac.standing100 = rNext;
        rFac.deeds ??= [];
        rFac.deeds.unshift({
          id: foundry.utils.randomID(),
          text: `Цепная реакция (${fac.name}): ${reason || "публичное деяние"}`,
          delta: rNext - rPrev,
          scale100: true,
          date: dateLabel
        });
        rFac.deeds = rFac.deeds.slice(0, 40);
      }
    }
  } else {
    const prev = clampStanding(fac.standing);
    const next = clampStanding(prev + Number(delta || 0));
    fac.standing = next;
    if (reason || next !== prev) {
      fac.deeds ??= [];
      fac.deeds.unshift({
        id: foundry.utils.randomID(),
        text: reason || (delta > 0 ? "Заслуга перед фракцией" : "Ухудшение отношений"),
        delta: next - prev,
        date: dateLabel
      });
      fac.deeds = fac.deeds.slice(0, 30);
    }
  }
  await saveFactions(list);
  return fac;
}

/** Применить отложенный слух из очереди Календаря. */
export async function applyDiplomatRumor(rumorId) {
  if (!game.user.isGM) return null;
  const list = diplomatRumors();
  const rumor = list.find(r => r.id === rumorId);
  if (!rumor) return null;
  await saveDiplomatRumors(list.filter(r => r.id !== rumorId));
  return shiftFactionStanding(rumor.factionId, rumor.delta, rumor.reason, {
    visibility: rumor.visibility,
    rivalsDelta: rumor.rivalsDelta,
    immediate: true
  });
}

/** Отменить отложенный слух (утечка остановлена до прибытия вестей). */
export async function cancelDiplomatRumor(rumorId) {
  if (!game.user.isGM) return false;
  const list = diplomatRumors();
  await saveDiplomatRumors(list.filter(r => r.id !== rumorId));
  return true;
}

/** Проверка «Узнал ли НИП?» (1d10 ≤ Репутация героя) для фракции. */
export async function rollNpcRecognition(factionId, actor) {
  const fac = factions().find(f => f.id === factionId);
  if (!fac || !actor) return null;
  const rawRep = typeof actor.system?.reputation === "object"
    ? actor.system.reputation?.value
    : actor.system?.reputation;
  const rep = Math.max(0, Math.floor(Number(rawRep ?? 0) || 0));
  const d = await rollD10();
  const rolled = d.rollValue;
  const recognized = rep > 0 && !d.fumble && rolled <= rep;
  const eff = effectiveStandingInfo(fac);
  const raceStatus = actor.system?.derived?.social?.label || "стандартный расовый статус";
  const verdict = recognized
    ? `<b>УЗНАЛ!</b> Молва опережает героя — действуют модификаторы «${esc(fac.name)}»: <b>${esc(eff.info.label)} (${eff.signed})</b> (${esc(eff.info.socialHint)}), перекрывая расовые предрассудки.`
    : `<b>Не узнал.</b> НИП относится к «${esc(actor.name)}» как к незнакомцу — действует обычный региональный статус расы: <b>${esc(raceStatus)}</b>.`;
  await postCard({
    template: "systems/vedmak/templates/chat/alchemy.hbs",
    data: {
      title: `Узнаваемость: ${actor.name}`,
      subtitle: `${fac.name} · 1d10 (${rolled}) ≤ Реп (${rep})`,
      lines: [verdict],
      buttons: []
    },
    actor
  });
  return { recognized, rolled, rep, faction: fac, info: eff.info };
}

/** Добавить или обновить заказ на Доске из очага угрозы карты Континента (vedmak-map). */
export async function upsertContractFromHazard(hazard) {
  if (!game.user.isGM) return refuse("Переносить заказы с карты может только ведущий.");
  if (!hazard) return null;
  const list = contracts();
  const existing = list.find(c => c.hazardId && c.hazardId === hazard.id);
  if (existing) {
    existing.title = hazard.name || existing.title;
    existing.client = hazard.client || existing.client;
    existing.reward = hazard.reward || existing.reward;
    existing.skulls = Math.max(1, Math.min(5, Number(hazard.skulls) || existing.skulls || 3));
    existing.monsterUuid = hazard.monsterUuid || existing.monsterUuid;
    existing.monsterCount = Number(hazard.monsterCount) || existing.monsterCount || 1;
    existing.mapId = hazard.mapId || existing.mapId || "continent";
    existing.mapLng = Number.isFinite(Number(hazard.lng)) ? Number(hazard.lng) : existing.mapLng;
    existing.mapLat = Number.isFinite(Number(hazard.lat)) ? Number(hazard.lat) : existing.mapLat;
    if (hazard.desc) existing.summary = hazard.desc;
    if (hazard.gmNotes) existing.gmNotes = hazard.gmNotes;
    await saveContracts(list);
    return existing;
  }
  const created = newContract({
    title: hazard.name || "Ведьмачий заказ",
    client: hazard.client || "Местный староста",
    reward: hazard.reward || "По уговору",
    skulls: Math.max(1, Math.min(5, Number(hazard.skulls) || 3)),
    monsterUuid: hazard.monsterUuid || "",
    monsterCount: Number(hazard.monsterCount) || 1,
    hazardId: hazard.id || "",
    mapId: hazard.mapId || "continent",
    mapLng: Number.isFinite(Number(hazard.lng)) ? Number(hazard.lng) : null,
    mapLat: Number.isFinite(Number(hazard.lat)) ? Number(hazard.lat) : null,
    summary: hazard.desc || "",
    gmNotes: hazard.gmNotes || "",
    visible: !hazard.gmOnly
  });
  list.unshift(created);
  await saveContracts(list);
  return created;
}

/** Обновить награду на Доске заказов после торга в чате (`haggleContract`). */
export async function updateContractReward(contractId, hazardId, newReward) {
  if (!game.user.isGM) return;
  const list = contracts();
  const c = list.find(x => (contractId && x.id === contractId) || (hazardId && x.hazardId === hazardId));
  if (!c) return;
  c.reward = String(newReward ?? c.reward);
  c.haggled = true;
  await saveContracts(list);
}

/** Распарсить сумму крон из строки награды («400 крон (+20%)» -> 400). */
export function parseCrownsAmount(str) {
  const m = String(str ?? "").replace(/\s+/g, "").match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

/** Опубликовать заказ с Доски (или с карты Континента) в чат на пергаменте с сургучной печатью и кнопкой торга. */
export async function postContractNotice(contract, { mapId = "", extraFlags = null } = {}) {
  if (!contract) return null;
  const resolvedMapId = mapId || contract.mapId || "continent";
  const skulls = Math.max(1, Math.min(5, Number(contract.skulls) || 3));
  const skullsText = "☠ ".repeat(skulls).trim();
  const skullList = Array.from({ length: skulls });
  const fac = contract.factionId ? factions().find(f => f.id === contract.factionId) : null;
  const statusLabel = CONTRACT_STATUSES[contract.status]?.label ?? "";

  const msg = await postCard({
    template: "systems/vedmak/templates/chat/contract.hbs",
    data: {
      title: contract.title,
      statusLabel,
      skulls,
      skullsText,
      skullList,
      location: contract.location || "",
      summary: contract.summary || "",
      client: contract.client || "Неизвестен",
      reward: contract.reward || "По уговору",
      haggled: !!contract.haggled,
      factionName: fac?.name ?? "",
      factionCrest: fac ? factionCrest(fac) : "",
      buttons: contract.haggled ? [] : [{ action: "haggleContract", label: "Торговаться за награду" }]
    },
    flags: {
      contract: {
        contractId: contract.id || "",
        hazardId: contract.hazardId || "",
        mapId: resolvedMapId,
        name: contract.title,
        client: contract.client || "Наниматель",
        reward: contract.reward || "По уговору",
        skulls,
        haggled: !!contract.haggled
      }
    }
  });
  if (msg && extraFlags && game.user.isGM) {
    for (const [scope, data] of Object.entries(extraFlags)) {
      for (const [k, v] of Object.entries(data ?? {})) await msg.setFlag(scope, k, v);
    }
  }
  return msg;
}

/**
 * Сдать заказ: пометить выполненным, автоматически выплатить кроны отряду (поровну или выбранному герою)
 * и сдвинуть репутацию связанной фракции.
 */
export async function completeContract(contractId, { recipientId = "__split__", payCrowns = null, recipients = null } = {}) {
  if (!game.user.isGM) return refuse("Закрывать заказы и выдавать награду может только ведущий.");
  const list = contracts();
  const c = list.find(x => x.id === contractId);
  if (!c) return null;

  const amount = payCrowns !== null ? Math.max(0, Math.floor(Number(payCrowns) || 0)) : parseCrownsAmount(c.reward);
  const party = Array.isArray(recipients) && recipients.length ? recipients : partyActors();
  const payouts = [];

  if (amount > 0) {
    if (recipientId === "__split__" && party.length) {
      const each = Math.floor(amount / party.length);
      let rem = amount - each * party.length;
      for (const a of party) {
        const share = each + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
        if (share <= 0) continue;
        await a.update({ "system.money.crowns": (a.system.money?.crowns ?? 0) + share });
        payouts.push(`${a.name}: +${share} кр.`);
      }
    } else if (recipientId && recipientId !== "__none__") {
      const target = game.actors.get(recipientId);
      if (target?.system?.money) {
        await target.update({ "system.money.crowns": (target.system.money.crowns ?? 0) + amount });
        payouts.push(`${target.name}: +${amount} кр.`);
      }
    }
  }

  let factionLine = "";
  if (c.factionId && Number(c.factionDelta)) {
    const rawDelta = Number(c.factionDelta);
    const effDelta = ccEnabled("diplomatsLedger") && Math.abs(rawDelta) <= 3 ? rawDelta * 5 : rawDelta;
    const fac = await shiftFactionStanding(c.factionId, effDelta, `Выполнен заказ «${c.title}»`, { immediate: true });
    if (fac && !fac.queued) {
      const st = effectiveStandingInfo(fac);
      factionLine = `Репутация «${fac.name}»: ${st.info.label} (${st.signed}).`;
    }
  }

  c.status = "done";
  c.completedAt = game.time?.worldTime ?? 0;
  for (const s of c.steps ?? []) s.done = true;
  await saveContracts(list);

  const lines = [
    c.client ? `Заказчик: ${c.client}.` : "",
    payouts.length ? `Выплата награды (${amount} кр.): ${payouts.join(", ")}.` : (amount ? `Награда: ${amount} кр.` : "Заказ закрыт без денежной выплаты."),
    factionLine
  ].filter(Boolean);

  await postCard({
    template: "systems/vedmak/templates/chat/alchemy.hbs",
    data: {
      title: `Заказ выполнен: ${c.title}`,
      subtitle: c.location || "Доска заказов",
      lines,
      buttons: []
    }
  });
  return c;
}

/** Создать тайну в «Расследованиях» прямо из заказа Доски. */
export async function openContractMystery(contractId) {
  const list = contracts();
  const c = list.find(x => x.id === contractId);
  if (!c) return null;
  if (c.mysteryId) {
    const app = game.vedmak?.investigation?.open?.();
    if (app) { app.selected = c.mysteryId; app.render(); }
    return app;
  }
  const { createMysteryFromContract } = await import("../map/continent-bridge.mjs");
  const m = await createMysteryFromContract({
    id: c.hazardId || c.id,
    name: c.title,
    skulls: c.skulls,
    client: c.client,
    desc: c.summary,
    gmNotes: c.gmNotes,
    gmOnly: !c.visible
  });
  if (m) {
    c.mysteryId = m.id;
    await saveContracts(list);
  }
  return m;
}

/** Выставить чудовищ заказа с Доски на активную сцену. */
export async function spawnContractMonsters(contractId, { startCombat = false } = {}) {
  const c = contracts().find(x => x.id === contractId);
  if (!c) return [];
  const { spawnContractEncounter } = await import("../map/continent-bridge.mjs");
  return spawnContractEncounter({
    monsterUuid: c.monsterUuid,
    monsterCount: c.monsterCount,
    gmOnly: !c.visible
  }, { startCombat });
}
