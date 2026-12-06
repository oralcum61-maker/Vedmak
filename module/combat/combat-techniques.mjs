// Фасад хоумрула «Боевые приёмы для НРИ „Ведьмак“»:
// горячие проверки и реакции (common.mjs, reactions.mjs) — синхронные;
// обучение, несчастные случаи (mishap.mjs) и конвертация мира (convert.mjs) подгружаются лениво.

export {
  TECH_NAME_ALIASES,
  learnedTechniques,
  hasTechnique,
  findTechnique,
  reactionTechniques,
  catAimReduction,
  viperDualBonus,
  wolfSetActive,
  catSetActive,
  hasTwoDifferentWeapons,
  hasWeaponAndShield,
  hasArmorEnhancement,
  isSpearOrLance,
  isSwordWeapon
} from "./techniques/common.mjs";

export {
  reactionState,
  resetTurnReaction,
  recordReposition,
  checkRepositionAllowed,
  restoreCombatRef,
  spendReaction,
  openReactionDialog,
  useTechniqueReaction,
  defenseReactionOffers,
  combatTechniquesStartOfTurn
} from "./techniques/reactions.mjs";

let trainingPromise = null;
const loadTraining = () => (trainingPromise ??= import("./techniques/training.mjs"));

let mishapPromise = null;
const loadMishap = () => (mishapPromise ??= import("./techniques/mishap.mjs"));

let convertMod = null;
let convertPromise = null;
const loadConvert = () => (convertPromise ??= import("./techniques/convert.mjs").then(m => (convertMod = m)));

export const rollTechniqueTraining = (...args) => loadTraining().then(m => m.rollTechniqueTraining(...args));
export const rollMishap = (...args) => loadMishap().then(m => m.rollMishap(...args));
export const toggleArmorLimb = (...args) => loadConvert().then(m => m.toggleArmorLimb(...args));
export const toggleArmorVisor = (...args) => loadConvert().then(m => m.toggleArmorVisor(...args));
export const loadSchoolTechniqueData = (...args) => loadConvert().then(m => m.loadSchoolTechniqueData(...args));
export const convertActorToCombatTechniques = (...args) => loadConvert().then(m => m.convertActorToCombatTechniques(...args));
export const revertActorFromCombatTechniques = (...args) => loadConvert().then(m => m.revertActorFromCombatTechniques(...args));
export const syncWorldForCombatTechniques = (...args) => loadConvert().then(m => m.syncWorldForCombatTechniques(...args));
export const whenSynced = () => (convertMod ? convertMod.whenSynced() : Promise.resolve());

export { registerCombatTechniqueHandlers } from "./techniques/actions.mjs";

export { ctEnabled, ctOptions, ctOpt, CT_HOMEBREW_TAG, activeWitcherSets } from "../config/combat-techniques.mjs";
