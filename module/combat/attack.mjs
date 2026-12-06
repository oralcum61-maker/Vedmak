// Фасад атаки: выбор оружия и вида атаки, бросок, перезарядка, карточка с кнопками защиты целей (стр. 151–164).
// Реэкспортирует 100% публичного API из подмодулей combat/attack/*.

export {
  describeSource,
  attackSources,
  hasSlowReload,
  isWeaponUnloaded
} from "./attack/common.mjs";

export {
  reloadWeapon,
  attack,
  rollAttack,
  repeatAttack
} from "./attack/resolve.mjs";
