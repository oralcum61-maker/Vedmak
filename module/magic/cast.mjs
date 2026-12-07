// Фасад сотворения магии: Энергия и перегрузка, фокус, места силы и двимерит, провалы, поддержание,
// щиты, рассеивание, долгие зоны и карточка, совместимая с боевыми защитами (стр. 99–123, 166–168).
// Реэкспортирует 100% публичного API и гарантирует регистрацию GM-обработчика `dispelEffects`.

import "./cast/dispel.mjs";

export {
  vigorUsed,
  addVigorUsed,
  parseRitualIngredients,
  checkRitualIngredients,
  spendRitualIngredients,
  maintainedSpells,
  vampireBase,
  vampireLevelLock,
  costNote,
  spellDefenseButtons,
  setTimedEffect,
  applyRegen,
  applyHex,
  activeHexesOf
} from "./cast/common.mjs";

export {
  castSpell,
  performCast
} from "./cast/resolve.mjs";

export {
  repeatZonesForTurn,
  postZoneRepeat,
  triggerZoneRepeat
} from "./cast/zones.mjs";
