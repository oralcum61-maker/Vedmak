// Фасад словесной дуэли (корник стр. 176–177) и опциональной «Переработки словесного боя».
// Реэкспортирует 100% публичного API и гарантирует регистрацию всех сокетов и кнопок чата.

import "./verbal/overhaul.mjs";

export {
  VERBAL_GROUPS,
  DUEL_DEFENSES,
  activeVerbalGroups,
  activeVerbalAction,
  currentResolve,
  setDuelResolve,
  resetDuel
} from "./verbal/common.mjs";

export {
  verbalContext,
  verbalAction,
  bestVerbalDefense,
  verbalDefend
} from "./verbal/core.mjs";

export {
  recoverResolveOnRest,
  openIndulgenceDialog
} from "./verbal/recovery.mjs";
