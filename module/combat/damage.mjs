// Фасад расчёта и применения урона (стр. 154–162):
// реэкспортирует публичный API из подмодулей damage/* и сохраняет загрузку сокет-обработчиков и combat-hooks.

export { wearArmor, removeShieldEffects } from "./damage/armor.mjs";
export { damageText, computeDamage } from "./damage/compute.mjs";
export { damageFromDefense, explodeAmmo } from "./damage/workflow.mjs";
export {
  applyDamageToActor,
  applyStatus,
  applyingMessages,
  requestUndoDamage,
  defenseDamageApplied,
  damageQuotaUsed,
  serialByActor,
  hitStatusDone,
  requestApplyDamage
} from "./damage/apply.mjs";
