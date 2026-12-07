// Ленивые загрузчики, тонкие сокет/чат-диспетчеры и автоматический прогрев по настройкам для
// Хроник Континента (Фракции/Заказы, Розыск, Болезни, Банк, Владения, Осады, Пульс Календаря),
// Пути охотника, Хранилищ/Лавок и Привала.

import { registerGMHandler, resolveActor, userOwnsAny } from "../core/sockets.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { aggregateDiseaseFlags } from "../config/diseases-flags.mjs";
import {
  ensureRareCss, lazyOpenHandle, lazySettingsMenu, openContractBoardLazy
} from "./lazy-ui.mjs";

const SYS = "vedmak";

/* -------------------------------------------------------------------------- */
/*  1. Фракции и заказы (campaign/contracts.mjs + config/factions-catalog.mjs)*/
/* -------------------------------------------------------------------------- */

let contractsMod = null;
let contractsPromise = null;
const loadContracts = () => (contractsPromise ??= import("../campaign/contracts.mjs").then(m => {
  contractsMod = m;
  Object.assign(contractsLazyApi, m, { open: openContractBoardLazy });
  return m;
}));

export const contractsLazyApi = {
  open: openContractBoardLazy,
  contracts: () => (contractsMod ? contractsMod.contracts() : (() => {
    try { return foundry.utils.deepClone(game.settings.get(SYS, "contracts")?.list ?? []); } catch { return []; }
  })()),
  factions: () => (contractsMod ? contractsMod.factions() : (() => {
    try { return foundry.utils.deepClone(game.settings.get(SYS, "factions")?.list ?? []); } catch { return []; }
  })()),
  diplomatRumors: () => (contractsMod ? contractsMod.diplomatRumors() : (() => {
    try { return foundry.utils.deepClone(game.settings.get(SYS, "diplomatRumors")?.list ?? []); } catch { return []; }
  })()),
  saveContracts: (...args) => loadContracts().then(m => m.saveContracts(...args)),
  saveFactions: (...args) => loadContracts().then(m => m.saveFactions(...args)),
  saveDiplomatRumors: (...args) => loadContracts().then(m => m.saveDiplomatRumors(...args)),
  addCatalogFaction: (...args) => loadContracts().then(m => m.addCatalogFaction(...args)),
  shiftFactionStanding: (...args) => loadContracts().then(m => m.shiftFactionStanding(...args)),
  setFactionStanding: (...args) => loadContracts().then(m => m.setFactionStanding(...args)),
  factionForActor: (...args) => loadContracts().then(m => m.factionForActor(...args)),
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

export const wantedLazyApi = {
  open: openWantedLazy,
  regionWanted: (...args) => (wantedMod ? wantedMod.regionWanted(...args) : loadWanted().then(m => m.regionWanted(...args))),
  currentRegionHeat: (...args) => (wantedMod ? wantedMod.currentRegionHeat(...args) : loadWanted().then(m => m.currentRegionHeat(...args))),
  setHeat: (...args) => loadWanted().then(m => m.setHeat(...args)),
  adjustHeat: (...args) => loadWanted().then(m => m.adjustHeat(...args)),
  addEvidence: (...args) => loadWanted().then(m => m.addEvidence(...args)),
  toggleEvidence: (...args) => loadWanted().then(m => m.toggleEvidence(...args)),
  deleteEvidence: (...args) => loadWanted().then(m => m.deleteEvidence(...args)),
  scanPartyContraband: (...args) => loadWanted().then(m => m.scanPartyContraband(...args)),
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

export function openHuntingLazy(actor = null, opts = {}) {
  return lazyOpenHandle(() => Promise.all([ensureRareCss(), loadHunting()]).then(([, m]) => m.openHuntingDialog(actor, opts)));
}

export const huntingLazyApi = {
  HuntingApp: lazySettingsMenu(() => loadHunting().then(m => m.HuntingApp)),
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
  openForPlace: (...args) => loadShop().then(m => m.openForPlace(...args))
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

/** Прогреть ленивые модули Хроник, тумблеры которых включены в текущем мире (не блокирует старт). */
export function preloadEnabledChronicles() {
  if (ccEnabled("diplomatsLedger")) loadContracts();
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
  registerGMHandler("wantedHeatActionCommit", async (data, userId) => (await loadWanted()).handleWantedHeatActionCommit(data, userId), {
    serialKey: ({ region }) => region || "wanted"
  });
  registerGMHandler("wantedContrabandDirty", async (data, userId) => (await loadWanted()).handleWantedContrabandDirty(data, userId), {
    auth: contrabandAuth,
    serialKey: ({ regionKey }) => regionKey || "wanted"
  });
  registerGMHandler("wantedContrabandStandard", async (data, userId) => (await loadWanted()).handleWantedContrabandStandard(data, userId), {
    auth: contrabandAuth
  });
  registerChatAction("wantedAdjustHeat", async (m, b) => (await loadWanted()).handleWantedAdjustHeat(m, b));
  registerChatAction("wantedAdvanceDays", async (m, b) => (await loadWanted()).handleWantedAdvanceDays(m, b));
  registerChatAction("wantedContrabandAudit", async (m, b) => (await loadWanted()).handleWantedContrabandAudit(m, b));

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
      ui.notifications.warn(`${actor.name} (Чахотка): трата ${options._vedmakConsumptionLoss} Вын отняла столько же ПЗ!`);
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
    serialKey: ({ actorUuid }) => actorUuid || null
  });
  registerGMHandler("diseaseTreatCommit", async (data, userId) => (await loadDiseases()).handleDiseaseTreatCommit(data, userId), {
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

  // Пульс Календаря: грузит chronicle-pulse.mjs только когда включён хоть один из 4 модулей Хроник
  const anyPulseOn = () => ccEnabled("medicsLedger") || ccEnabled("diplomatsLedger") || ccEnabled("propertyHoldings") || ccEnabled("continentalBank");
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
    Hooks.on(h, a => { if (a?.type === "character" || a?.type === "estate") dropPulse(); });
  }
  for (const key of ["pulseApplyRumor", "pulseCancelRumor", "pulseBankInterest", "pulseOpenBank", "pulseEstateUpkeep", "pulseEstateHarvest", "pulseEstateEvent"]) {
    registerChatAction(key, async (msg, btn) => (await loadPulse()).PULSE_CHAT_HANDLERS[key](msg, btn));
  }

  // Хранилища и Лавки: ленивые сокеты + лёгкий перерендер открытой лавки при ходе часов
  registerGMHandler("storageTake", async (data, userId) => (await loadStorage()).takeQueued(data, userId));
  registerGMHandler("storageSell", async (data, userId) => (await loadStorage()).sellQueued(data, userId));
  registerGMHandler("storageMoney", async (data, userId) => (await loadStorage()).moneyQueued(data, userId));
  registerGMHandler("storagePut", async (data, userId) => (await loadStorage()).putQueued(data, userId));
  registerGMHandler("shopOrderCreate", async (data, userId) => (await loadShop()).orderCreateQueued(data, userId));
  registerGMHandler("shopOrderClaim", async (data, userId) => (await loadShop()).orderClaimQueued(data, userId));
  registerGMHandler("shopVisitHaggle", async (data, userId) => (await loadShop()).handleShopVisitHaggle(data, userId));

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
