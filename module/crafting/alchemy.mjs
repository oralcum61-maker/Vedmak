// Употребление алхимии (корник стр. 87–89, 246–255).
//
// Публичный фасад подсистемы алхимии: горячие зелья/токсичность — синхронные (potions.mjs),
// а масла/яды/противоядия и бомбы/ловушки/ручная пушка подгружаются лениво при первом действии,
// сохраняя все сокеты и кнопки карточек чата через registerLazyGMHandler / registerLazyChatAction.

import { registerLazyGMHandler } from "../core/sockets.mjs";
import { registerLazyChatAction } from "../core/chat-actions.mjs";
import { alchemyEffects, scatterOffset } from "./alchemy/common.mjs";
import { drink, clearToxicPoison, applyMutagen, expireAlchemy } from "./alchemy/potions.mjs";

let oilsPromise = null;
const loadOils = () => (oilsPromise ??= import("./alchemy/oils-antivenoms.mjs"));

let bombsPromise = null;
const loadBombs = () => (bombsPromise ??= import("./alchemy/bombs-traps.mjs"));

// Ленивые обработчики сокетов и кнопок чата (подменяются на настоящие при первой загрузке подмодулей)
registerLazyGMHandler("alchemyAntivenom", loadOils);
registerLazyGMHandler("peDrawBloodDamage", loadOils);
registerLazyGMHandler("alchemyPreparation", loadBombs);
registerLazyGMHandler("glueVictims", loadBombs);
registerLazyGMHandler("trapVictims", loadBombs);
registerLazyGMHandler("alchemyDetonate", loadBombs);
registerLazyChatAction("wakeSave", loadBombs);
registerLazyChatAction("glueApply", loadBombs);
registerLazyChatAction("glueBreak", loadBombs);
registerLazyChatAction("trapTrigger", loadBombs);
registerLazyChatAction("gasIgnite", loadBombs);
registerLazyChatAction("bombDefendReposition", loadBombs);
registerLazyChatAction("bombDefendBlock", loadBombs);
registerLazyChatAction("bombDefendDeflect", loadBombs);

export const applyOil = (...args) => loadOils().then(m => m.applyOil(...args));
export const drawBlood = (...args) => loadOils().then(m => m.drawBlood(...args));
export const applyPreparation = (...args) => loadBombs().then(m => m.applyPreparation(...args));
export const handCannon = (...args) => loadBombs().then(m => m.handCannon(...args));
export const throwItem = (...args) => loadBombs().then(m => m.throwItem(...args));
export const setTrap = (...args) => loadBombs().then(m => m.setTrap(...args));

export {
  alchemyEffects,
  drink,
  clearToxicPoison,
  scatterOffset,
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
