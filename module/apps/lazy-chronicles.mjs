// Ленивые загрузчики, тонкие сокет/чат-диспетчеры и автоматический прогрев по настройкам для
// Хроник Континента (Фракции/Заказы, Розыск, Болезни, Банк, Владения, Осады, Пульс Календаря),
// Пути охотника, Хранилищ/Лавок и Привала.

import { registerGMHandler, resolveActor, userOwnsAny } from "../core/sockets.mjs";
import { registerChatAction, registerLazyChatAction } from "../core/chat-actions.mjs";
import { registerPipeline } from "../core/pipeline.mjs";
import { partyActors, worldSetting } from "../util.mjs";
import { ccEnabled, actorContrabandItems, actorHasHiddenPocket } from "../config/campaign-chronicles.mjs";
import { aggregateDiseaseFlags } from "../config/diseases-flags.mjs";
import {
  clampStanding100, standing3To100, diplomatStandingInfo, factionStanding100
} from "../config/factions-core.mjs";
import {
  WANTED_REGIONS, REALM_TO_WANTED_REGION, wantedRegionForRealm, wantedRegionLabel
} from "../map/continent-geo.mjs";
import {
  ensureRareCss, lazyOpenHandle, lazySettingsMenu, openContractBoardLazy
} from "./lazy-ui.mjs";

const SYS = "vedmak";

/* -------------------------------------------------------------------------- */
/*  1. Фракции и заказы (campaign/contracts.mjs + config/factions-catalog.mjs)*/
/* -------------------------------------------------------------------------- */

const STANDING_LEVELS_SYNC = {
  "-3": { value: -3, label: "Вражда",          tone: "bad",  markupDelta:  25, buybackDelta: -20, socialHint: "−2 к соц. проверкам · наценка +25%" },
  "-2": { value: -2, label: "Неприязнь",       tone: "bad",  markupDelta:  15, buybackDelta: -10, socialHint: "−1 к соц. проверкам · наценка +15%" },
  "-1": { value: -1, label: "Недоверие",       tone: "warn", markupDelta:  10, buybackDelta:  -5, socialHint: "наценка +10%" },
  "0":  { value:  0, label: "Нейтралитет",     tone: "neu",  markupDelta:   0, buybackDelta:   0, socialHint: "обычные цены" },
  "1":  { value:  1, label: "Уважение",        tone: "good", markupDelta:  -5, buybackDelta:   5, socialHint: "скидка 5% · выкуп +5%" },
  "2":  { value:  2, label: "Покровительство", tone: "good", markupDelta: -10, buybackDelta:  10, socialHint: "+1 к соц. проверкам · скидка 10%" },
  "3":  { value:  3, label: "Союзники",        tone: "gold", markupDelta: -15, buybackDelta:  15, socialHint: "+2 к соц. проверкам · скидка 15%" }
};

const DEFAULT_FACTIONS_SYNC = [
  { id: "temeria",     name: "Королевство Темерия",        crest: "systems/vedmak/assets/heraldry/temeria.webp",      icon: "fa-solid fa-chess-rook",        color: "#2b4a78", standing: 0, visible: true, notes: "Вызима, Марибор, Синие Полоски и темерские партизаны.", gmNotes: "", deeds: [] },
  { id: "redania",     name: "Королевство Редания",        crest: "systems/vedmak/assets/heraldry/redania.webp",      icon: "fa-solid fa-crow",              color: "#8c2622", standing: 0, visible: true, notes: "Третогор, Оксенфурт, разведка и охотники за колдуньями.", gmNotes: "", deeds: [] },
  { id: "nilfgaard",   name: "Империя Нильфгаард",         crest: "systems/vedmak/assets/heraldry/nilfgaard.webp",    icon: "fa-solid fa-sun",               color: "#c9a44c", standing: 0, visible: true, notes: "Имперские легионы, наместники и торговые гильдии Юга.", gmNotes: "", deeds: [] },
  { id: "novigrad",    name: "Вольный город Новиград",     crest: "systems/vedmak/assets/heraldry/novigrad.webp",     icon: "fa-solid fa-fire",              color: "#b8432c", standing: 0, visible: true, notes: "Купеческие дома, преступная «Большая четвёрка» и стража храма.", gmNotes: "", deeds: [] },
  { id: "skellige",    name: "Кланы Скеллиге",             crest: "systems/vedmak/assets/heraldry/skellige.webp",     icon: "fa-solid fa-anchor",            color: "#3f6e8c", standing: 0, visible: true, notes: "Ярлы островов, друиды Гединейта и морские налётчики.", gmNotes: "", deeds: [] },
  { id: "toussaint",   name: "Княжество Туссент",          crest: "systems/vedmak/assets/heraldry/toussaint.webp",    icon: "fa-solid fa-wine-glass",        color: "#7e3358", standing: 0, visible: true, notes: "Боклер, странствующие рыцари и виноделы долины Сансретур.", gmNotes: "", deeds: [] },
  { id: "mahakam",     name: "Старостат Махакам",          crest: "systems/vedmak/assets/heraldry/mahakam.webp",      icon: "fa-solid fa-hammer",            color: "#6b5a45", standing: 0, visible: true, notes: "Кланы краснолюдов, гномьи кузни и Добровольческая рать.", gmNotes: "", deeds: [] },
  { id: "scoiatael",   name: "Скоя'таэли и Старший Народ", crest: "systems/vedmak/assets/heraldry/scoiatael.webp",    icon: "fa-solid fa-leaf",              color: "#3e6b48", standing: 0, visible: true, notes: "Лесные отряды «Белок», Доль Блатанна и дриады Брокилона.", gmNotes: "", deeds: [] },
  { id: "lodge",       name: "Чародеи и Капитул",          crest: "systems/vedmak/assets/heraldry/lodge.svg",         icon: "fa-solid fa-hat-wizard",        color: "#694891", standing: 0, visible: true, notes: "Академии Аретузы и Бан Арда, чародейки и тайные круги.", gmNotes: "", deeds: [] },
  { id: "eternalFire", name: "Церковь Вечного Огня",       crest: "systems/vedmak/assets/heraldry/eternal-fire.svg",  icon: "fa-solid fa-fire-flame-curved", color: "#c25d27", standing: 0, visible: true, notes: "Жрецы, инквизиция и орденские рыцари.", gmNotes: "", deeds: [] }
];

const clampStandingSync = n => Math.max(-3, Math.min(3, Math.round(Number(n) || 0)));

function resolveFactionActorSync(actorOrId) {
  if (!actorOrId) return null;
  if (typeof actorOrId === "object") return actorOrId.type === "character" ? actorOrId : null;
  const raw = String(actorOrId).trim();
  if (!raw) return null;
  const doc = raw.includes(".") ? resolveActor(raw) : (game.actors?.get(raw) ?? resolveActor(raw));
  return doc?.type === "character" ? doc : null;
}

function actorFactionRecordSync(actor, factionId) {
  const a = resolveFactionActorSync(actor);
  const raw = (a && factionId) ? a.system?.factionStandings?.[factionId] : null;
  const standing = clampStandingSync(raw?.standing ?? 0);
  const has100 = raw && raw.standing100 !== undefined && raw.standing100 !== null && Number.isFinite(Number(raw.standing100));
  const standing100 = has100 ? clampStanding100(raw.standing100) : standing3To100(standing);
  return {
    standing,
    standing100,
    hasStanding100: Boolean(has100),
    deeds: Array.isArray(raw?.deeds) ? foundry.utils.deepClone(raw.deeds) : []
  };
}

let contractsMod = null;
let contractsPromise = null;
const loadContracts = () => (contractsPromise ??= import("../campaign/contracts.mjs").then(m => {
  contractsMod = m;
  Object.assign(contractsLazyApi, m, { open: openContractBoardLazy });
  return m;
}));

function factionsSync() {
  if (contractsMod) return contractsMod.factions();
  try {
    const saved = game.settings.get(SYS, "factions");
    if (saved?.seeded || (Array.isArray(saved?.list) && saved.list.length)) {
      return foundry.utils.deepClone(saved.list ?? []);
    }
  } catch { /* fallback */ }
  return foundry.utils.deepClone(DEFAULT_FACTIONS_SYNC);
}

function factionForActorSync(fac, actor = null) {
  if (contractsMod) return contractsMod.factionForActor(fac, actor);
  if (!fac) return null;
  const a = resolveFactionActorSync(actor);
  if (!a) return { ...fac, standing: 0, standing100: 0, deeds: [] };
  const rec = actorFactionRecordSync(a, fac.id);
  const out = { ...fac, standing: rec.standing, deeds: rec.deeds };
  if (rec.hasStanding100) out.standing100 = rec.standing100;
  else delete out.standing100;
  return out;
}

function standingInfoSync(val) {
  if (contractsMod) return contractsMod.standingInfo(val);
  return STANDING_LEVELS_SYNC[String(clampStandingSync(val))] ?? STANDING_LEVELS_SYNC["0"];
}

function effectiveStandingInfoSync(fac, actor = null) {
  if (contractsMod) return contractsMod.effectiveStandingInfo(fac, actor);
  const src = (fac && actor) ? factionForActorSync(fac, actor) : fac;
  if (ccEnabled("diplomatsLedger")) {
    const val = factionStanding100(src);
    const info = diplomatStandingInfo(val);
    return { value: val, signed: `${val > 0 ? "+" : ""}${val}`, info, diplomat: true };
  }
  const val = clampStandingSync(src?.standing ?? 0);
  const info = standingInfoSync(val);
  return { value: val, signed: `${val > 0 ? "+" : ""}${val}`, info: { ...info, refuse: false }, diplomat: false };
}

export const contractsLazyApi = {
  open: openContractBoardLazy,
  contracts: () => (contractsMod ? contractsMod.contracts() : (() => {
    try { return foundry.utils.deepClone(game.settings.get(SYS, "contracts")?.list ?? []); } catch { return []; }
  })()),
  factions: factionsSync,
  standingInfo: standingInfoSync,
  effectiveStandingInfo: effectiveStandingInfoSync,
  factionForActor: factionForActorSync,
  actorFactionStanding: (actor, factionId) => (contractsMod ? contractsMod.actorFactionStanding(actor, factionId) : actorFactionRecordSync(actor, factionId).standing),
  actorFactionStanding100: (actor, factionId) => (contractsMod ? contractsMod.actorFactionStanding100(actor, factionId) : actorFactionRecordSync(actor, factionId).standing100),
  diplomatRumors: () => (contractsMod ? contractsMod.diplomatRumors() : (() => {
    try { return foundry.utils.deepClone(game.settings.get(SYS, "diplomatRumors")?.list ?? []); } catch { return []; }
  })()),
  saveContracts: (...args) => loadContracts().then(m => m.saveContracts(...args)),
  saveFactions: (...args) => loadContracts().then(m => m.saveFactions(...args)),
  saveDiplomatRumors: (...args) => loadContracts().then(m => m.saveDiplomatRumors(...args)),
  addCatalogFaction: (...args) => loadContracts().then(m => m.addCatalogFaction(...args)),
  removeFaction: (...args) => loadContracts().then(m => m.removeFaction(...args)),
  ensureCatalogFactions: (...args) => loadContracts().then(m => m.ensureCatalogFactions(...args)),
  shiftFactionStanding: (...args) => loadContracts().then(m => m.shiftFactionStanding(...args)),
  setFactionStanding: (...args) => loadContracts().then(m => m.setFactionStanding(...args)),
  applyDiplomatRumor: (...args) => loadContracts().then(m => m.applyDiplomatRumor(...args)),
  cancelDiplomatRumor: (...args) => loadContracts().then(m => m.cancelDiplomatRumor(...args)),
  rollNpcRecognition: (...args) => loadContracts().then(m => m.rollNpcRecognition(...args)),
  upsertContractFromHazard: (...args) => loadContracts().then(m => m.upsertContractFromHazard(...args)),
  updateContractReward: (...args) => loadContracts().then(m => m.updateContractReward(...args)),
  postContractNotice: (...args) => loadContracts().then(m => m.postContractNotice(...args)),
  completeContract: (...args) => loadContracts().then(m => m.completeContract(...args)),
  openContractMystery: (...args) => loadContracts().then(m => m.openContractMystery(...args)),
  spawnContractMonsters: (...args) => loadContracts().then(m => m.spawnContractMonsters(...args))
};

/* -------------------------------------------------------------------------- */
/*  2. Дурная слава и розыск (campaign/wanted.mjs)                            */
/* -------------------------------------------------------------------------- */

let wantedMod = null;
let wantedPromise = null;
const loadWanted = () => (wantedPromise ??= import("../campaign/wanted.mjs").then(m => {
  wantedMod = m;
  Object.assign(wantedLazyApi, m, { open: openWantedLazy });
  return m;
}));

const openWantedLazy = (regionOrOpts = null) => {
  if (regionOrOpts && typeof regionOrOpts === "object") return openContractBoardLazy({ tab: "wanted", ...regionOrOpts });
  return openContractBoardLazy({ tab: "wanted", region: regionOrOpts || undefined });
};

const HEAT_LEVELS_SYNC = [
  { level: 0, label: "Чист перед законом", tone: "ok", forces: "—", markupMult: 1, refuseNormalShop: false, bribeHint: "Нет розыска и торговых штрафов.", searchHint: "", effect: "Свободное передвижение, обычные цены и отношение властей." },
  { level: 1, label: "Подозрительный", tone: "warn", forces: "Местная стража", markupMult: 2, refuseNormalShop: false, bribeHint: "Стражники насторожены; в обычных лавках региона цены удвоены (×2).", searchHint: "страж", effect: "Цены в обычных лавках ×2; стража присматривается к отряду." },
  { level: 2, label: "На примете", tone: "warn", forces: "Охотники за головами", markupMult: 2, refuseNormalShop: true, bribeHint: "Подкуп / переговоры с охотниками: Убеждение СЛ 16 или Запугивание СЛ 18.", searchHint: "разбой", effect: "Обычные торговцы отказывают в обслуживании; на след выходят охотники за головами." },
  { level: 3, label: "В розыске", tone: "bad", forces: "Местное ополчение", markupMult: 2, refuseNormalShop: true, bribeHint: "Объявления о розыске в крупных городах; активные патрули ополчения.", searchHint: "солдат", effect: "Листовки в городах, ополчение ведёт активный розыск, торговля только через чёрный рынок." },
  { level: 4, label: "Изгой", tone: "bad", forces: "Охотники за колдуньями / магами", markupMult: 2, refuseNormalShop: true, bribeHint: "Фанатики: ИММУНИТЕТ к подкупу, носят двимеритовые кандалы, отслеживают магический след.", searchHint: "охотник", effect: "Охотники за колдуньями (неподкупны, двимеритовые кандалы); магический след выдаёт отряд." },
  { level: 5, label: "Легенда", tone: "bad", forces: "Элитное вмешательство", markupMult: 2, refuseNormalShop: true, bribeHint: "Приказ на уничтожение (нильфгаардская разведка / отряд ликвидаторов); бой неизбежен!", searchHint: "рыцар", effect: "Элитные ликвидаторы с приказом уничтожить на месте; переговоры невозможны." }
];

function clampHeatSync(v) {
  const n = Math.round((Number(v) || 0) * 2) / 2;
  return Math.max(0, Math.min(5, n));
}

function detectWantedRegionSync() {
  try {
    const pos = game.vedmakMap?.getPartyPosition?.();
    const mapped = wantedRegionForRealm(pos?.realm ?? pos?.realmId);
    if (mapped) return mapped;
  } catch { /* ignore */ }
  try {
    const r = String(game.settings.get(SYS, "region") ?? "north").toLowerCase();
    const map = {
      north: "novigrad", redania: "redania", temeria: "temeria", nilfgaard: "nilfgaard",
      skellige: "skellige", mahakam: "mahakam", toussaint: "toussaint",
      dolblathanna: "dol_blathanna", dol_blathanna: "dol_blathanna"
    };
    if (map[r]) return map[r];
  } catch { /* ignore */ }
  return "novigrad";
}

function normalizeWantedRegionSync(regionKey) {
  if (!regionKey) return detectWantedRegionSync();
  const k = String(regionKey).trim().toLowerCase();
  return REALM_TO_WANTED_REGION[k] ?? wantedRegionForRealm(regionKey) ?? k;
}

function resolveWantedActorSync(actorOrId) {
  if (!actorOrId) return null;
  if (typeof actorOrId === "object") return actorOrId.type === "character" ? actorOrId : null;
  const raw = String(actorOrId).trim();
  if (!raw) return null;
  const doc = raw.includes(".") ? resolveActor(raw) : (game.actors?.get(raw) ?? resolveActor(raw));
  return doc?.type === "character" ? doc : null;
}

/** Всегда синхронное чтение личной Дурной славы персонажа (без Zalgo до загрузки wanted.mjs). */
function regionWantedSync(regionKey = null, actor = null) {
  if (wantedMod) return wantedMod.regionWanted(regionKey, actor);
  if (regionKey && typeof regionKey === "object" && regionKey.documentName === "Actor") {
    const a = regionKey;
    regionKey = typeof actor === "string" ? actor : null;
    actor = a;
  }
  const key = normalizeWantedRegionSync(regionKey);
  const a = resolveWantedActorSync(actor);
  const rec = a ? (a.system?.wanted?.[key] ?? { heat: 0, evidence: [], history: [] }) : { heat: 0, evidence: [], history: [] };
  const heat = clampHeatSync(rec.heat);
  const info = HEAT_LEVELS_SYNC[Math.max(0, Math.min(5, Math.floor(heat)))] ?? HEAT_LEVELS_SYNC[0];
  return {
    region: key,
    label: wantedRegionLabel(key),
    actorId: a?.id ?? "",
    actorUuid: a?.uuid ?? "",
    actorName: a?.name ?? "",
    heat,
    level: info.level,
    info,
    evidence: Array.isArray(rec.evidence) ? foundry.utils.deepClone(rec.evidence) : [],
    history: Array.isArray(rec.history) ? foundry.utils.deepClone(rec.history) : []
  };
}

/** Всегда синхронная сводка по Дурной славе в регионе (для героя или всей партии). */
function currentRegionHeatSync(regionKey = null, actor = null) {
  if (wantedMod) return wantedMod.currentRegionHeat(regionKey, actor);
  if (regionKey && typeof regionKey === "object" && regionKey.documentName === "Actor") {
    const a = regionKey;
    regionKey = typeof actor === "string" ? actor : null;
    actor = a;
  }
  const key = normalizeWantedRegionSync(regionKey);
  const label = wantedRegionLabel(key);
  if (!ccEnabled("wantedHeat")) {
    return { enabled: false, region: key, label, heat: 0, level: 0, info: HEAT_LEVELS_SYNC[0], wantedHeroes: [] };
  }
  const single = resolveWantedActorSync(actor);
  if (single) {
    const rw = regionWantedSync(key, single);
    const wantedHeroes = rw.heat > 0 ? [{ id: single.id, uuid: single.uuid, name: single.name, heat: rw.heat, level: rw.level, info: rw.info }] : [];
    return { enabled: true, region: rw.region, label: rw.label, heat: rw.heat, level: rw.level, info: rw.info, wantedHeroes };
  }
  const wantedHeroes = [];
  let maxHeat = 0;
  for (const h of partyActors()) {
    const rw = regionWantedSync(key, h);
    if (rw.heat > 0) {
      wantedHeroes.push({ id: h.id, uuid: h.uuid, name: h.name, heat: rw.heat, level: rw.level, info: rw.info });
      if (rw.heat > maxHeat) maxHeat = rw.heat;
    }
  }
  wantedHeroes.sort((a, b) => b.heat - a.heat);
  const info = HEAT_LEVELS_SYNC[Math.max(0, Math.min(5, Math.floor(maxHeat)))] ?? HEAT_LEVELS_SYNC[0];
  return { enabled: true, region: key, label, heat: maxHeat, level: info.level, info, wantedHeroes };
}

/** Всегда синхронное сканирование контрабанды персонажа / партии (без Zalgo до загрузки wanted.mjs). */
function scanPartyContrabandSync(actor = null) {
  if (wantedMod) return wantedMod.scanPartyContraband(actor);
  const single = resolveWantedActorSync(actor);
  const targets = single ? [single] : partyActors();
  const carriers = [];
  let totalItems = 0;
  let allHavePocket = true;
  for (const a of targets) {
    const items = actorContrabandItems(a);
    if (!items.length) continue;
    const hasPocket = actorHasHiddenPocket(a);
    if (!hasPocket) allHavePocket = false;
    totalItems += items.length;
    carriers.push({
      actorId: a.id,
      actorName: a.name,
      hasPocket,
      items: items.map(i => ({ id: i.id, name: i.name, qty: i.system?.quantity ?? 1 }))
    });
  }
  const allEstates = ccEnabled("propertyHoldings")
    ? (game.actors?.filter(a => a.type === "estate") ?? [])
    : [];
  const estates = single
    ? allEstates.filter(e => {
        const owners = Array.isArray(e.system?.owners) ? e.system.owners.filter(Boolean) : [];
        return !owners.length || owners.includes(single.uuid);
      })
    : allEstates;
  const hasHiddenCache = estates.some(e => !!e.system?.derived?.hasHiddenCache);
  const hasSmugglersDen = estates.some(e => !!e.system?.derived?.hasSmugglersDen);
  const exposed = totalItems > 0 && !hasHiddenCache && !allHavePocket;
  return {
    carriers,
    totalItems,
    hasHiddenCache,
    hasSmugglersDen,
    exposed,
    auditBonus: exposed ? 3 : 0,
    carrierSearchBonus: totalItems > 0 ? 1 : 0
  };
}

export const wantedLazyApi = {
  open: openWantedLazy,
  WANTED_REGIONS,
  REALM_TO_WANTED_REGION,
  wantedRegionForRealm,
  detectCurrentWantedRegion: detectWantedRegionSync,
  regionWanted: regionWantedSync,
  currentRegionHeat: currentRegionHeatSync,
  setHeat: (...args) => loadWanted().then(m => m.setHeat(...args)),
  adjustHeat: (...args) => loadWanted().then(m => m.adjustHeat(...args)),
  addEvidence: (...args) => loadWanted().then(m => m.addEvidence(...args)),
  toggleEvidence: (...args) => loadWanted().then(m => m.toggleEvidence(...args)),
  deleteEvidence: (...args) => loadWanted().then(m => m.deleteEvidence(...args)),
  scanPartyContraband: scanPartyContrabandSync,
  runSecurityAudit: (...args) => loadWanted().then(m => m.runSecurityAudit(...args)),
  dispatchEnforcers: (...args) => loadWanted().then(m => m.dispatchEnforcers(...args)),
  heatActionGhost: (...args) => loadWanted().then(m => m.heatActionGhost(...args)),
  heatActionBribeWitness: (...args) => loadWanted().then(m => m.heatActionBribeWitness(...args)),
  heatActionFixer: (...args) => loadWanted().then(m => m.heatActionFixer(...args)),
  heatActionScapegoat: (...args) => loadWanted().then(m => m.heatActionScapegoat(...args)),
  handleContrabandSaleRisk: (...args) => loadWanted().then(m => m.handleContrabandSaleRisk(...args))
};

/* -------------------------------------------------------------------------- */
/*  3. Журнал медика: 21 болезнь (campaign/diseases.mjs + config/diseases.mjs)*/
/* -------------------------------------------------------------------------- */

let diseasesMod = null;
let diseasesPromise = null;
const loadDiseases = () => (diseasesPromise ??= import("../campaign/diseases.mjs").then(m => {
  diseasesMod = m;
  Object.assign(diseasesLazyApi, m, { open: openMedicsLedgerLazy });
  return m;
}));

export function openMedicsLedgerLazy(actor = null, opts = {}) {
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), loadDiseases()]).then(([, m]) => m.MedicsLedgerApp.open(actor, opts)));
}

function partyHasInfirmarySync() {
  if (!ccEnabled("propertyHoldings")) return false;
  return (game.actors?.filter(a => a.type === "estate") ?? []).some(e => !!e.system?.derived?.hasInfirmary);
}

/** Синхронное чтение болезней актёра для effects-context.mjs (не тянет config/diseases.mjs в ядро). */
export function actorDiseasesSync(actor) {
  if (!ccEnabled("medicsLedger") || !actor?.effects) return [];
  if (diseasesMod) return diseasesMod.actorDiseases(actor);
  const hasAny = [...actor.effects].some(ef => ef.flags?.vedmak?.disease?.key);
  if (hasAny) loadDiseases().then(() => { if (actor.sheet?.rendered) actor.sheet.render(); });
  return [];
}

export const diseasesLazyApi = {
  MedicsLedgerApp: lazySettingsMenu(() => loadDiseases().then(m => m.MedicsLedgerApp)),
  open: openMedicsLedgerLazy,
  aggregateDiseaseFlags,
  actorDiseases: actorDiseasesSync,
  partyHasInfirmary: partyHasInfirmarySync,
  rollMedicSkill: (...args) => loadDiseases().then(m => m.rollMedicSkill(...args)),
  infectActor: (...args) => loadDiseases().then(m => m.infectActor(...args)),
  diagnoseDisease: (...args) => loadDiseases().then(m => m.diagnoseDisease(...args)),
  treatDisease: (...args) => loadDiseases().then(m => m.treatDisease(...args)),
  applyDiseaseTick: (...args) => loadDiseases().then(m => m.applyDiseaseTick(...args)),
  removeDisease: (...args) => loadDiseases().then(m => m.removeDisease(...args))
};

/* -------------------------------------------------------------------------- */
/*  4. Континентальный банк (campaign/banking.mjs + apps/bank-app.mjs)        */
/* -------------------------------------------------------------------------- */

let bankingMod = null;
let bankingPromise = null;
const loadBanking = () => (bankingPromise ??= import("../campaign/banking.mjs").then(m => {
  bankingMod = m;
  Object.assign(bankLazyApi, m, { BankApp: LazyBankApp, open: openBankLazy });
  return m;
}));

let bankAppPromise = null;
const loadBankApp = () => (bankAppPromise ??= import("./bank-app.mjs"));

export const LazyBankApp = lazySettingsMenu(() => loadBankApp().then(m => m.BankApp));

export function openBankLazy(opts = {}) {
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), loadBankApp()]).then(([, m]) => m.BankApp.open(opts)));
}

export const bankLazyApi = {
  BankApp: LazyBankApp,
  open: openBankLazy,
  bankInterestMode: () => (bankingMod ? bankingMod.bankInterestMode() : (() => {
    try { return String(game.settings.get(SYS, "bankInterestMode") || "moderate"); } catch { return "moderate"; }
  })()),
  bankLedger: () => (bankingMod ? bankingMod.bankLedger() : (() => {
    try {
      const raw = game.settings.get(SYS, "bankLedger");
      return { accounts: foundry.utils.deepClone(raw?.accounts ?? []), issuedChecks: foundry.utils.deepClone(raw?.issuedChecks ?? {}) };
    } catch { return { accounts: [], issuedChecks: {} }; }
  })()),
  saveBankLedger: (...args) => loadBanking().then(m => m.saveBankLedger(...args)),
  openBankAccount: (...args) => loadBanking().then(m => m.openBankAccount(...args)),
  depositToBank: (...args) => loadBanking().then(m => m.depositToBank(...args)),
  withdrawFromBank: (...args) => loadBanking().then(m => m.withdrawFromBank(...args)),
  writeBankCheck: (...args) => loadBanking().then(m => m.writeBankCheck(...args)),
  cashBankCheck: (...args) => loadBanking().then(m => m.cashBankCheck(...args)),
  addBankCoOwner: (...args) => loadBanking().then(m => m.addBankCoOwner(...args)),
  takeBankLoan: (...args) => loadBanking().then(m => m.takeBankLoan(...args)),
  repayBankLoan: (...args) => loadBanking().then(m => m.repayBankLoan(...args)),
  addBankInvestment: (...args) => loadBanking().then(m => m.addBankInvestment(...args)),
  applyInvestmentDividend: (...args) => loadBanking().then(m => m.applyInvestmentDividend(...args)),
  payEstateFromBank: (...args) => loadBanking().then(m => m.payEstateFromBank(...args)),
  accrueMonthlyBankInterest: (...args) => loadBanking().then(m => m.accrueMonthlyBankInterest(...args))
};

/* -------------------------------------------------------------------------- */
/*  5. Владения (campaign/estate.mjs) и Осады (army/siege-rules.mjs)          */
/* -------------------------------------------------------------------------- */

let estatePromise = null;
const loadEstate = () => (estatePromise ??= import("../campaign/estate.mjs"));

export const estateLazyApi = {
  bankLedger: () => bankLazyApi.bankLedger(),
  payMonthlyUpkeep: (...args) => loadEstate().then(m => m.payMonthlyUpkeep(...args)),
  chargeEstateCost: (...args) => loadEstate().then(m => m.chargeEstateCost(...args)),
  rollEstateHarvest: (...args) => loadEstate().then(m => m.rollEstateHarvest(...args)),
  rollEstateEvent: (...args) => loadEstate().then(m => m.rollEstateEvent(...args)),
  rollCursedMirror: (...args) => loadEstate().then(m => m.rollCursedMirror(...args)),
  openEstateDirectory: (...args) => loadEstate().then(m => m.openEstateDirectory(...args))
};

let siegeRulesPromise = null;
export const siegeRulesTarget = {};
const loadSiegeRules = () => (siegeRulesPromise ??= import("../army/siege-rules.mjs").then(m => {
  Object.assign(siegeRulesTarget, m);
  return m;
}));

/* -------------------------------------------------------------------------- */
/*  6. Путь охотника (campaign/hunting.mjs)                                   */
/* -------------------------------------------------------------------------- */

let huntingPromise = null;
const loadHunting = () => (huntingPromise ??= import("../campaign/hunting.mjs"));

export function openHuntingLazy(actorOrOpts = null, opts = {}) {
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), loadHunting()]).then(([, m]) => m.openHuntingDialog(actorOrOpts, opts)));
}

const LazyHuntingApp = lazySettingsMenu(() => loadHunting().then(m => m.HuntingApp));
LazyHuntingApp.open = openHuntingLazy;

export const huntingLazyApi = {
  HuntingApp: LazyHuntingApp,
  open: openHuntingLazy,
  openHuntingDialog: openHuntingLazy,
  rollTrackingPhase: (...args) => loadHunting().then(m => m.rollTrackingPhase(...args)),
  rollEngagementPhase: (...args) => loadHunting().then(m => m.rollEngagementPhase(...args)),
  rollHarvestPhase: (...args) => loadHunting().then(m => m.rollHarvestPhase(...args)),
  claimHuntLoot: (...args) => loadHunting().then(m => m.claimHuntLoot(...args))
};

/* -------------------------------------------------------------------------- */
/*  7. Пульс Календаря (campaign/chronicle-pulse.mjs)                         */
/* -------------------------------------------------------------------------- */

let pulseMod = null;
let pulsePromise = null;
const loadPulse = () => (pulsePromise ??= import("../campaign/chronicle-pulse.mjs").then(m => (pulseMod = m)));

export const chroniclePulseLazyApi = {
  process: (...args) => loadPulse().then(m => m.processChroniclePulse(...args))
};

/* -------------------------------------------------------------------------- */
/*  8. Лавки, хранилища (character/shop.mjs, storage.mjs) и Привал (camp.mjs) */
/* -------------------------------------------------------------------------- */

let storagePromise = null;
const loadStorage = () => (storagePromise ??= import("../character/storage.mjs"));

let shopPromise = null;
const loadShop = () => (shopPromise ??= import("../character/shop.mjs"));

export const shopLazyApi = {
  stockShop: (...args) => loadShop().then(m => m.stockShop(...args)),
  openSellDialog: (...args) => loadShop().then(m => m.openSellDialog(...args)),
  openRepairOrderDialog: (...args) => loadShop().then(m => m.openRepairOrderDialog(...args)),
  placeBatchRepairOrder: (...args) => loadShop().then(m => m.placeBatchRepairOrder(...args)),
  openCraftOrderDialog: (...args) => loadShop().then(m => m.openCraftOrderDialog(...args)),
  placeShopOrder: (...args) => loadShop().then(m => m.placeShopOrder(...args)),
  claimShopOrder: (...args) => loadShop().then(m => m.claimShopOrder(...args)),
  cancelShopOrder: (...args) => loadShop().then(m => m.cancelShopOrder(...args)),
  haggleShopVisit: (...args) => loadShop().then(m => m.haggleShopVisit(...args)),
  openExpandedHaggleDialog: (...args) => loadShop().then(m => m.openExpandedHaggleDialog(...args)),
  resetShopHaggle: (...args) => loadShop().then(m => m.resetShopHaggle(...args)),
  openForPlace: (...args) => loadShop().then(m => m.openForPlace(...args)),
  previewPlaceMarket: opts => import("../character/live-prices.mjs").then(m => m.previewPlaceMarket(opts))
};

let campPromise = null;
const loadCamp = () => (campPromise ??= import("../combat/camp.mjs"));

export function openPartyCampLazy(opts = {}) {
  return Promise.all([ensureRareCss(), loadCamp()]).then(([, m]) => m.openPartyCamp(opts));
}

export const campLazyApi = {
  open: openPartyCampLazy,
  openPartyCamp: openPartyCampLazy,
  execute: (...args) => loadCamp().then(m => m.executePartyCamp(...args)),
  executePartyCamp: (...args) => loadCamp().then(m => m.executePartyCamp(...args)),
  applyRestForActor: (...args) => loadCamp().then(m => m.applyRestForActor(...args))
};

/* -------------------------------------------------------------------------- */
/*  Единая регистрация тонких хуков/сокетов и прогрев включённых Хроник       */
/* -------------------------------------------------------------------------- */

/** «Книга дипломата»: активный ведущий дописывает в мир недостающие фракции книги (PLAN 4.314). */
function seedCatalogFactions(m) {
  const run = () => {
    if (game.user !== game.users.activeGM) return;
    m.ensureCatalogFactions?.().catch(err => console.warn("vedmak | фракции книги дипломата:", err));
  };
  if (game.ready) run(); else Hooks.once("ready", run);
}

/** Прогреть ленивые модули Хроник, тумблеры которых включены в текущем мире (не блокирует старт). */
export function preloadEnabledChronicles() {
  if (ccEnabled("diplomatsLedger")) loadContracts().then(seedCatalogFactions);
  if (ccEnabled("wantedHeat")) loadWanted();
  if (ccEnabled("medicsLedger")) loadDiseases();
  if (ccEnabled("continentalBank")) loadBanking();
  if (ccEnabled("massCombatSiege")) loadSiegeRules();
}

function ordersDisplaySig(orders, now) {
  let sig = "";
  for (const o of orders) {
    if (o.status !== "pending") continue;
    const leftSec = Math.max(0, (o.readyAt ?? 0) - now);
    const ready = leftSec <= 0;
    const leftHours = Math.ceil(leftSec / 3600);
    const label = ready ? "R" : (leftHours >= 24 ? `D${Math.ceil(leftHours / 24)}` : `H${leftHours}`);
    sig += `${o.id}:${label};`;
  }
  return sig;
}

export function registerChroniclesAndCommerceLazy() {
  // Прогрев включённых модулей Хроник при старте и при переключении тумблеров в настройках
  preloadEnabledChronicles();
  Hooks.on("vedmak.campaignChroniclesChanged", preloadEnabledChronicles);

  // Охота: сокет и кнопка чата
  registerGMHandler("huntMarkClaimed", async (data, userId) => (await loadHunting()).handleHuntMarkClaimed(data, userId), {
    lockKey: ({ messageId }) => messageId ?? null
  });
  registerChatAction("huntClaimLoot", async (message, button) => (await loadHunting()).handleHuntClaimLoot(message, button));

  // Розыск: сокеты и кнопки чата
  const resolveHeroForAuth = actorUuid => {
    if (!actorUuid) return null;
    const raw = String(actorUuid).trim();
    if (!raw) return null;
    const doc = raw.includes(".") ? resolveActor(raw) : (game.actors?.get(raw) ?? resolveActor(raw));
    return doc?.type === "character" ? doc : null;
  };
  const contrabandAuth = (d, _u, uid) => userOwnsAny(uid, resolveHeroForAuth(d?.actorUuid));
  const wantedActorKey = d => d?.heroUuid || d?.actorUuid || "wanted";
  registerGMHandler("wantedHeatActionCommit", async (data, userId) => (await loadWanted()).handleWantedHeatActionCommit(data, userId), {
    queueGroup: "actorWanted",
    serialKey: wantedActorKey
  });
  registerGMHandler("wantedContrabandDirty", async (data, userId) => (await loadWanted()).handleWantedContrabandDirty(data, userId), {
    auth: contrabandAuth,
    queueGroup: "actorWanted",
    serialKey: wantedActorKey
  });
  registerGMHandler("wantedContrabandStandard", async (data, userId) => (await loadWanted()).handleWantedContrabandStandard(data, userId), {
    auth: contrabandAuth
  });
  registerChatAction("wantedAdjustHeat", async (m, b) => (await loadWanted()).handleWantedAdjustHeat(m, b));
  registerChatAction("wantedAdvanceDays", async (m, b) => (await loadWanted()).handleWantedAdvanceDays(m, b));
  registerChatAction("wantedContrabandAudit", async (m, b) => (await loadWanted()).handleWantedContrabandAudit(m, b));
  registerChatAction("openMapWanted", (_m, b) => wantedLazyApi.open({
    region: b?.dataset?.region || undefined,
    actorId: b?.dataset?.actorId || undefined
  }));
  registerChatAction("campNightEncounter", async (m, b) => (await loadCamp()).handleCampNightEncounter(m, b));

  // Болезни: синхронный хук Чахотки (staDrainsHp) + ленивые сокеты и кнопки чата
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if (options?.vedmakDiseaseTick || !ccEnabled("medicsLedger")) return;
    const nextSta = foundry.utils.getProperty(changes, "system.sta.value");
    if (typeof nextSta !== "number") return;
    const prevSta = Number(actor.system?.sta?.value ?? 0);
    const loss = prevSta - nextSta;
    if (loss <= 0) return;
    const df = aggregateDiseaseFlags(actor);
    if (!df.staDrainsHp) return;
    const curHp = foundry.utils.getProperty(changes, "system.hp.value") ?? Number(actor.system?.hp?.value ?? 0);
    foundry.utils.setProperty(changes, "system.hp.value", curHp - loss);
    options._vedmakConsumptionLoss = loss;
  });
  Hooks.on("updateActor", (actor, changes, options) => {
    if (options?._vedmakConsumptionLoss > 0 && actor.isOwner) {
      const drainers = aggregateDiseaseFlags(actor).diseases.filter(d => d.def?.flags?.staDrainsHp);
      const masked = !game.user?.isGM && ccEnabled("medicsHideUndiagnosed") && drainers.length > 0 && drainers.every(d => d.state?.diagnosed === false);
      ui.notifications.warn(`${actor.name} (${masked ? "Неизвестный недуг" : "Чахотка"}): трата ${options._vedmakConsumptionLoss} Вын отняла столько же ПЗ!`);
    }
    if (actor.type === "character" && (changes?.system?.wanted !== undefined || changes?.system?.factionStandings !== undefined)) {
      foundry.applications.instances.get("vedmak-contracts")?.render();
      foundry.applications.instances.get("vedmak-gm-screen")?.render({ parts: ["head", "party"] });
      foundry.applications.instances.get("vedmak-bank")?.render();
      for (const app of foundry.applications.instances.values()) {
        if (app.actor?.type === "loot" && app.rendered) app.render();
      }
    }
    if (actor.type === "estate" && (changes?.system?.owners !== undefined || changes?.name !== undefined)) {
      for (const app of foundry.applications.instances.values()) {
        if (app.actor?.type === "character" && app.rendered) app.render({ parts: ["bio"] });
      }
    }
  });
  registerGMHandler("diseaseReveal", async (data, userId) => (await loadDiseases()).handleDiseaseReveal(data, userId), {
    queueGroup: "actorDiseases",
    serialKey: ({ actorUuid }) => actorUuid || null
  });
  registerGMHandler("diseaseTreatCommit", async (data, userId) => (await loadDiseases()).handleDiseaseTreatCommit(data, userId), {
    queueGroup: "actorDiseases",
    serialKey: ({ actorUuid }) => actorUuid || null
  });
  registerChatAction("diseaseTick", async (m, b) => (await loadDiseases()).handleDiseaseTickAction(m, b));
  registerChatAction("diseaseTreat", async (m, b) => (await loadDiseases()).handleDiseaseTreatAction(m, b));

  // Банк и Владения: ленивые сокеты
  registerGMHandler("bankOp", async (data, userId) => (await loadBanking()).handleBankOp(data, userId), {
    serialKey: () => "bankLedger"
  });
  registerGMHandler("estatePayUpkeep", async (data, userId) => (await loadEstate()).execPayMonthlyUpkeep(data, userId), {
    serialKey: ({ estateUuid }) => estateUuid || "estateUpkeep"
  });

  // Пульс Календаря: грузит chronicle-pulse.mjs при наличии любых активных триггеров мира
  const anyPulseOn = () => {
    if (ccEnabled("medicsLedger") || ccEnabled("diplomatsLedger") || ccEnabled("propertyHoldings") || ccEnabled("continentalBank")) return true;
    try {
      if ((game.settings.get(SYS, "calendarReminders")?.list ?? []).some(r => !r.triggered)) return true;
      if ((game.settings.get(SYS, "contracts")?.list ?? []).some(c => c.status !== "done" && c.status !== "failed" && Number(c.deadlineDays) > 0)) return true;
      if ((game.settings.get(SYS, "progressClocks")?.clocks ?? []).some(c => c.autoDayTick && c.filled < c.segments)) return true;
    } catch { /* настройки ещё не готовы */ }
    for (const a of game.actors ?? []) {
      if (a.type === "settlement") return true;
      if (a.type === "character" && a.system?.addictions?.length) return true;
      if (a.type === "loot" && a.system?.orders?.some(o => o.status === "pending")) return true;
    }
    return false;
  };
  Hooks.on("updateWorldTime", (worldTime, delta) => {
    if (!game.user?.isGM || game.users.activeGM?.id !== game.user.id || !(delta > 0) || !anyPulseOn()) return;
    loadPulse().then(m => m.processChroniclePulse(worldTime, delta)).catch(err => console.error("vedmak | chronicle-pulse:", err));
  });
  const dropPulse = () => pulseMod?.invalidatePulseCache();
  for (const h of ["createSetting", "updateSetting", "deleteSetting"]) {
    Hooks.on(h, s => { if (s?.key?.startsWith("vedmak.")) dropPulse(); });
  }
  for (const h of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(h, ef => { if (ef?.flags?.vedmak?.disease || ef?.parent?.type === "character") dropPulse(); });
  }
  for (const h of ["createActor", "updateActor", "deleteActor"]) {
    Hooks.on(h, a => { if (["character", "estate", "loot", "settlement"].includes(a?.type)) dropPulse(); });
  }
  for (const key of [
    "pulseApplyRumor", "pulseCancelRumor", "pulseBankInterest", "pulseOpenBank",
    "pulseEstateUpkeep", "pulseEstateHarvest", "pulseEstateEvent",
    "pulseDeleteReminder", "pulseOpenActor", "pulseClaimShopOrder",
    "pulseAddictionRoll", "pulseOpenCouncil", "pulseSettlementWeek", "pulseOpenContract", "pulseOpenMystery"
  ]) {
    registerChatAction(key, async (msg, btn) => (await loadPulse()).PULSE_CHAT_HANDLERS[key](msg, btn));
  }

  // Привал → авто-восстановление Фокуса расследований (ленивый пайплайн, не грузит investigation.mjs до реальной потери Фокуса)
  registerPipeline("camp.rest", async ctx => {
    if (!worldSetting("investigation", true) || !(ctx?.days > 0)) return;
    if (!(ctx?.actor?.system?.focus?.lost > 0)) return;
    const mod = await import("../investigation/investigation.mjs");
    await mod.restFocusForCamp(ctx);
  }, { id: "investigation-focus", priority: 50 });

  // Сдача привязанного контракта из карточки раскрытой тайны + интерактивный запрос проверки от ведущего
  registerChatAction("completeLinkedContract", async (_msg, btn) => {
    if (!game.user?.isGM) return;
    const id = btn?.dataset?.contractId;
    if (!id) return;
    const [, { ContractBoardApp }] = await Promise.all([ensureRareCss(), import("./contract-board.mjs")]);
    return ContractBoardApp.promptComplete(id);
  });
  registerLazyChatAction("gmPromptCheck", () => import("./gm-screen.mjs"));

  // Хранилища и Лавки: ленивые сокеты + лёгкий перерендер открытой лавки при ходе часов
  registerGMHandler("storageTake", async (data, userId) => (await loadStorage()).takeQueued(data, userId));
  registerGMHandler("storageSell", async (data, userId) => (await loadStorage()).sellQueued(data, userId));
  registerGMHandler("storageMoney", async (data, userId) => (await loadStorage()).moneyQueued(data, userId));
  registerGMHandler("storagePut", async (data, userId) => (await loadStorage()).putQueued(data, userId));
  registerGMHandler("shopOrderCreate", async (data, userId) => (await loadShop()).orderCreateQueued(data, userId));
  registerGMHandler("shopOrderClaim", async (data, userId) => (await loadShop()).orderClaimQueued(data, userId));
  registerGMHandler("shopOrderCancel", async (data, userId) => (await loadShop()).orderCancelQueued(data, userId), { gmOnly: true });
  registerGMHandler("shopVisitHaggle", async (data, userId) => (await loadShop()).handleShopVisitHaggle(data, userId));

  // Поселения: атомарный вывод Богатства и решение событий месяца через activeGM
  registerGMHandler("settlementMoveWealth", async (data, userId) => (await import("../settlement/settlement.mjs")).handleSettlementMoveWealth(data, userId), {
    serialKey: ({ settlementUuid }) => settlementUuid || null
  });
  registerGMHandler("settlementEventDecide", async (data, userId) => (await import("../settlement/events.mjs")).handleSettlementEventDecide(data, userId), {
    lockKey: ({ settlementUuid, decisionId }) => (settlementUuid && decisionId ? `${settlementUuid}:${decisionId}` : null),
    serialKey: ({ settlementUuid }) => settlementUuid || null
  });

  const lastOrderSig = new WeakMap();
  Hooks.on("updateWorldTime", (worldTime, delta = 0) => {
    const now = worldTime ?? game.time?.worldTime ?? 0;
    const prevNow = now - (Number(delta) || 0);
    for (const app of foundry.applications.instances.values()) {
      const orders = app.actor?.type === "loot" ? app.actor.system.orders : null;
      if (!orders?.length || !app.rendered) continue;
      const nextSig = ordersDisplaySig(orders, now);
      const prevSig = lastOrderSig.has(app) ? lastOrderSig.get(app) : ordersDisplaySig(orders, prevNow);
      lastOrderSig.set(app, nextSig);
      if (nextSig !== prevSig) app.render();
    }
  });
}
