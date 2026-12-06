// Фасад хоумрула «Боевые приёмы для НРИ „Ведьмак“»:
// реэкспортирует публичный API из подмодулей techniques/* и сохраняет загрузку сокет-обработчика applyMishapCrit.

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

export { rollTechniqueTraining } from "./techniques/training.mjs";

export { rollMishap } from "./techniques/mishap.mjs";

export {
  toggleArmorLimb,
  toggleArmorVisor,
  loadSchoolTechniqueData,
  convertActorToCombatTechniques,
  revertActorFromCombatTechniques,
  whenSynced,
  syncWorldForCombatTechniques
} from "./techniques/convert.mjs";

export { registerCombatTechniqueHandlers } from "./techniques/actions.mjs";

export { ctEnabled, ctOptions, ctOpt, CT_HOMEBREW_TAG, activeWitcherSets } from "../config/combat-techniques.mjs";
