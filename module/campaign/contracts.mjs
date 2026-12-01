// Доска заказов и фракции кампании (PLAN 4.289):
//  - Единый журнал ведьмачьих контрактов и заданий (настройка мира `contracts`) со связкой к карте Континента,
//    бестиарию, окну «Расследования», встречному торгу и автоматической выплате крон отряду;
//  - Трекер репутации у королевств и фракций (настройка мира `factions`) со шкалой −3…+3,
//    автоматическим влиянием на цены лавок и летописью деяний партии.

import { SYSTEM_ID, esc, refuse } from "../util.mjs";
import { postCard } from "../combat/common.mjs";
import { partyActors } from "../apps/gm-screen.mjs";
import { createMysteryFromContract, spawnContractEncounter } from "../map/continent-bridge.mjs";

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

/** Найти модификаторы лавки по id фракции (для умной лавки Block #5). */
export function factionShopModifiers(factionId) {
  if (!factionId) return { faction: null, info: STANDING_LEVELS["0"], markupDelta: 0, buybackDelta: 0 };
  const fac = factions().find(f => f.id === factionId) ?? null;
  if (!fac) return { faction: null, info: STANDING_LEVELS["0"], markupDelta: 0, buybackDelta: 0 };
  const info = standingInfo(fac.standing);
  return { faction: fac, info, markupDelta: info.markupDelta, buybackDelta: info.buybackDelta };
}

/** Изменить репутацию у фракции и записать деяние в её летопись. */
export async function shiftFactionStanding(factionId, delta, reason = "") {
  if (!game.user.isGM) return refuse("Изменять репутацию фракций может только ведущий.");
  const list = factions();
  const fac = list.find(f => f.id === factionId);
  if (!fac) return null;
  const prev = clampStanding(fac.standing);
  const next = clampStanding(prev + Number(delta || 0));
  fac.standing = next;
  if (reason || next !== prev) {
    const dateLabel = game.vedmak?.calendar?.formatDate?.()?.dateLabel ?? "";
    fac.deeds ??= [];
    fac.deeds.unshift({
      id: foundry.utils.randomID(),
      text: reason || (delta > 0 ? "Заслуга перед фракцией" : "Ухудшение отношений"),
      delta: next - prev,
      date: dateLabel
    });
    fac.deeds = fac.deeds.slice(0, 30);
  }
  await saveFactions(list);
  return fac;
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
export async function postContractNotice(contract, { mapId = "continent", extraFlags = null } = {}) {
  if (!contract) return null;
  const skulls = Math.max(1, Math.min(5, Number(contract.skulls) || 3));
  const skullsText = "☠ ".repeat(skulls).trim();
  const fac = contract.factionId ? factions().find(f => f.id === contract.factionId) : null;
  const statusLabel = CONTRACT_STATUSES[contract.status]?.label ?? "";

  const msg = await postCard({
    template: "systems/vedmak/templates/chat/contract.hbs",
    data: {
      title: contract.title,
      statusLabel,
      skulls,
      skullsText,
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
        mapId,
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
    const fac = await shiftFactionStanding(c.factionId, Number(c.factionDelta), `Выполнен заказ «${c.title}»`);
    if (fac) {
      const st = standingInfo(fac.standing);
      factionLine = `Репутация «${fac.name}»: ${st.label} (${fac.standing > 0 ? "+" : ""}${fac.standing}).`;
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
  return spawnContractEncounter({
    monsterUuid: c.monsterUuid,
    monsterCount: c.monsterCount,
    gmOnly: !c.visible
  }, { startCombat });
}
