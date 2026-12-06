// Употребление алхимии (корник стр. 87–89, 246–255).
//
// Публичный фасад подсистемы алхимии: реэкспортирует все функции подмодулей и при загрузке
// гарантирует регистрацию всех обработчиков сокетов, кнопок чата и хуков токсичности.
//
// Граф зависимостей подмодулей (строгий DAG без циклов):
//   alchemy/common.mjs          (общие утилиты, карточки, alchemyMarkCardFlag)
//     ↑              ↑
//   alchemy/potions.mjs    alchemy/oils-antivenoms.mjs
//                               ↑
//                          alchemy/bombs-traps.mjs

import { alchemyEffects } from "./alchemy/common.mjs";
import { drink, clearToxicPoison, applyMutagen, expireAlchemy } from "./alchemy/potions.mjs";
import { applyOil, drawBlood } from "./alchemy/oils-antivenoms.mjs";
import { applyPreparation, handCannon, scatterOffset, throwItem, setTrap } from "./alchemy/bombs-traps.mjs";

export {
  alchemyEffects,
  drink,
  clearToxicPoison,
  applyPreparation,
  drawBlood,
  handCannon,
  scatterOffset,
  throwItem,
  setTrap,
  applyOil,
  applyMutagen,
  expireAlchemy
};

/* -------------------------------- Диспетчер -------------------------------- */

export function useAlchemical(actor, item) {
  switch (item.system.use.action) {
    case "drink": return drink(actor, item);
    case "apply": return applyPreparation(actor, item);
    case "throw": return throwItem(actor, item);
    case "oil": return applyOil(actor, item);
    case "mutagen": return applyMutagen(actor, item);
    case "trap": return setTrap(actor, item);
    default: return item.toChat?.();
  }
}
