// Ленивые точки входа и тонкие обработчики для второстепенных боевых/магических/ремесленных модулей:
// усиления (enhancements), импланты (implant), Том Хаоса (tome-of-chaos), тактика чудовищ (tactics),
// адреналин (adrenaline) и ручной урон/отдых (manual).

import { registerLazyGMHandler } from "../core/sockets.mjs";
import { registerLazyChatAction } from "../core/chat-actions.mjs";
import { registerCombatHook } from "../combat/combat-hooks.mjs";
import {
  activeLeyLine, leyDrainPenalty, leyLineVigorDelta, earthLeyDcBump,
  giftByName, activeMagicalGift, hasGiftKey, isGiftEligible,
  isNecromancySpell, hasNecroGateway, activeGoetiaPacts, boundHornedFloor, activeLucifuge,
  chaosSummary
} from "../config/tome-of-chaos-core.mjs";
import { analyzeMonsterTactics, parseAbilityMeta, STATUS_MATCHERS } from "../combat/tactics-analyze.mjs";
import { adrenalineEnabled, adrenalineMax, adrenalineState } from "../combat/adrenaline-state.mjs";
import { ensureRareCss } from "./lazy-ui.mjs";

const SYS = "vedmak";

/* -------------------------------------------------------------------------- */
/*  1. Усиления (crafting/enhancements.mjs) и Импланты (crafting/implant.mjs) */
/* -------------------------------------------------------------------------- */

let enhPromise = null;
const loadEnhancements = () => (enhPromise ??= import("../crafting/enhancements.mjs"));

function isEnchantedSync(item) {
  if (item?.type === "weapon") return item.system.runes.some(e => (e.slots || 1) > 1);
  if (item?.type === "armor") return item.system.enhancements.some(e => e.kind === "glyph" && (e.slots || 1) > 1);
  return false;
}

export const enhancementsLazyApi = {
  isEnchanted: isEnchantedSync,
  attachEnhancement: (...args) => loadEnhancements().then(m => m.attachEnhancement(...args)),
  detachEnhancement: (...args) => loadEnhancements().then(m => m.detachEnhancement(...args)),
  detachCrossbowMod: (...args) => loadEnhancements().then(m => m.detachCrossbowMod(...args))
};

let implantPromise = null;
const loadImplant = () => (implantPromise ??= import("../crafting/implant.mjs"));

export const implantDialogLazy = (...args) => loadImplant().then(m => m.implantDialog(...args));

/** Удалили вживлённое — убрать и его эффект Точности, заклинание глифа и вторую мутацию (без загрузки implant.mjs). */
export function registerImplantHooksLazy() {
  Hooks.on("deleteItem", (item, _options, userId) => {
    const imp = item.flags?.[SYS]?.implant;
    const actor = item.parent;
    if (!imp || imp.extra || userId !== game.user.id || !actor) return;
    const linked = i => i.flags?.[SYS]?.implantOf === item.id;
    const isOwnExtra = i => {
      const f = i.flags?.[SYS]?.implant;
      if (!f?.extra) return false;
      return imp.group ? f.group === imp.group : (!f.group && f.key === imp.key);
    };
    const items = actor.items.filter(i => linked(i) || isOwnExtra(i)).map(i => i.id);
    const effects = actor.effects.filter(linked).map(e => e.id);
    if (items.length) actor.deleteEmbeddedDocuments("Item", items).catch(err => console.warn("vedmak | удаление вживлённого", err));
    if (effects.length) actor.deleteEmbeddedDocuments("ActiveEffect", effects).catch(err => console.warn("vedmak | удаление эффекта вживлённого", err));
  });
}

/* -------------------------------------------------------------------------- */
/*  2. Том Хаоса (magic/tome-of-chaos.mjs)                                    */
/* -------------------------------------------------------------------------- */

let chaosPromise = null;
const loadChaos = () => (chaosPromise ??= import("../magic/tome-of-chaos.mjs").then(m => {
  m.registerChaosHandlers({ skipEffectHook: true });
  Object.assign(chaosLazyApi, {
    activeLeyLine: m.activeLeyLine,
    giftByName: m.giftByName,
    activeMagicalGift: m.activeMagicalGift,
    activeGoetiaPacts: m.activeGoetiaPacts,
    chaosSummary: m.chaosSummary
  });
  return m;
}));

export const chaosLazyApi = {
  activeLeyLine, leyDrainPenalty, leyLineVigorDelta, earthLeyDcBump,
  giftByName, activeMagicalGift, hasGiftKey, isGiftEligible,
  isNecromancySpell, hasNecroGateway, activeGoetiaPacts, boundHornedFloor, activeLucifuge,
  chaosSummary,
  tapLeyLine: (...args) => loadChaos().then(m => m.tapLeyLine(...args)),
  disconnectLeyLine: (...args) => loadChaos().then(m => m.disconnectLeyLine(...args)),
  applyLeyLinePenalty: (...args) => loadChaos().then(m => m.applyLeyLinePenalty(...args)),
  openLeyLineDialog: (...args) => Promise.all([ensureRareCss(), loadChaos()]).then(([, m]) => m.openLeyLineDialog(...args)),
  setMagicalGift: (...args) => loadChaos().then(m => m.setMagicalGift(...args)),
  useMagicalGift: (...args) => loadChaos().then(m => m.useMagicalGift(...args)),
  openMagicalGiftDialog: (...args) => Promise.all([ensureRareCss(), loadChaos()]).then(([, m]) => m.openMagicalGiftDialog(...args)),
  rollUnrestSpirits: (...args) => loadChaos().then(m => m.rollUnrestSpirits(...args)),
  generateDemonTrueName: (...args) => loadChaos().then(m => m.generateDemonTrueName(...args)),
  bindDemonPact: (...args) => loadChaos().then(m => m.bindDemonPact(...args)),
  releaseDemonPact: (...args) => loadChaos().then(m => m.releaseDemonPact(...args)),
  performGoetiaRitual: (...args) => loadChaos().then(m => m.performGoetiaRitual(...args)),
  openGoetiaDialog: (...args) => Promise.all([ensureRareCss(), loadChaos()]).then(([, m]) => m.openGoetiaDialog(...args))
};

export function registerChaosHandlersLazy() {
  registerLazyChatAction("chaosSpawnGhost", loadChaos);
  registerLazyChatAction("goetiaBreakCheck", loadChaos);
  registerLazyChatAction("goetiaSpawnDemon", loadChaos);
  registerLazyChatAction("chaosGiftSave", loadChaos);
  registerLazyChatAction("chaosGiftApplyStatus", loadChaos);

  Hooks.on("createActiveEffect", effect => {
    const actor = effect.parent;
    if (!(actor instanceof Actor) || !effect.statuses?.size) return;
    const activeGM = game.users.activeGM;
    if (activeGM ? !activeGM.isSelf : !actor.isOwner) return;
    if (!activeMagicalGift(actor)) return;
    loadChaos().then(m => m.handleChaosGiftEffect(effect)).catch(err => console.warn("vedmak | chaos gift effect", err));
  });
}

/* -------------------------------------------------------------------------- */
/*  3. Тактика чудовищ и разделка (combat/tactics.mjs)                        */
/* -------------------------------------------------------------------------- */

let tacticsPromise = null;
const loadTactics = () => (tacticsPromise ??= import("../combat/tactics.mjs").then(m => {
  m.registerTacticsHandlers();
  return m;
}));

export const tacticsLazyApi = {
  parseAbilityMeta,
  analyzeMonsterTactics,
  triggerMonsterAbility: (...args) => loadTactics().then(m => m.triggerMonsterAbility(...args)),
  promptMonsterKnowledge: (...args) => loadTactics().then(m => m.promptMonsterKnowledge(...args)),
  harvestMonsterLoot: (...args) => loadTactics().then(m => m.harvestMonsterLoot(...args)),
  collectAllCombatLoot: (...args) => loadTactics().then(m => m.collectAllCombatLoot(...args)),
  resetAllMonsterLoot: (...args) => loadTactics().then(m => m.resetAllMonsterLoot(...args))
};

export function registerTacticsHandlersLazy() {
  registerLazyGMHandler("unlockMonsterLore", loadTactics);
  registerLazyGMHandler("harvestMonster", loadTactics);
  for (const st of STATUS_MATCHERS) registerLazyChatAction(`monsterStatus:${st.id}`, loadTactics);
  registerLazyChatAction("rollMonsterLoreCommon", loadTactics);
  registerLazyChatAction("rollMonsterLoreWitcher", loadTactics);
  registerLazyChatAction("openHarvestContainer", loadTactics);
  registerLazyChatAction("harvestMonster", loadTactics);
}

/* -------------------------------------------------------------------------- */
/*  4. Адреналин (combat/adrenaline.mjs) и Ручной урон/отдых (combat/manual)  */
/* -------------------------------------------------------------------------- */

let adrenalinePromise = null;
const loadAdrenaline = () => (adrenalinePromise ??= import("../combat/adrenaline.mjs").then(m => {
  m.registerAdrenalineHandlers();
  return m;
}));

export const adrenalineLazyApi = {
  adrenalineEnabled,
  adrenalineMax,
  adrenalineState,
  setAdrenaline: (...args) => loadAdrenaline().then(m => m.setAdrenaline(...args)),
  adjustAdrenaline: (...args) => loadAdrenaline().then(m => m.adjustAdrenaline(...args)),
  spendAdrenalineTempHp: (...args) => loadAdrenaline().then(m => m.spendAdrenalineTempHp(...args)),
  spendAdrenalineSurvive: (...args) => loadAdrenaline().then(m => m.spendAdrenalineSurvive(...args)),
  openAdrenalineDialog: (...args) => loadAdrenaline().then(m => m.openAdrenalineDialog(...args))
};

export function registerAdrenalineHandlersLazy() {
  registerLazyChatAction("adrenalineSurge", loadAdrenaline);
}

let manualPromise = null;
const loadManual = () => (manualPromise ??= import("../combat/manual.mjs"));

export const manualDamageLazy = (...args) => loadManual().then(m => m.manualDamage(...args));
export const restTurnLazy = (...args) => loadManual().then(m => m.restTurn(...args));
export const restDaysLazy = (...args) => loadManual().then(m => m.restDays(...args));

export function registerManualHandlersLazy() {
  registerLazyGMHandler("applyManualDamage", loadManual);
  registerCombatHook("manualDamage", (...args) => loadManual().then(m => m.manualDamage(...args)));
  registerCombatHook("computeManual", (...args) => loadManual().then(m => m.computeManual(...args)));
}

let mountedPromise = null;
const loadMounted = () => (mountedPromise ??= import("../combat/mounted.mjs"));

export const controlCheckLazy = (...args) => loadMounted().then(m => m.controlCheck(...args));

export function registerMountedHandlersLazy() {
  registerLazyChatAction("mountStatus", loadMounted);
  registerLazyChatAction("mountHitSplit", loadMounted);
  registerLazyChatAction("mountPanic", loadMounted);
}
