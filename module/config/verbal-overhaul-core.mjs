// Лёгкое ядро настроек «Переработки словесного боя» (вынесено из config/verbal-overhaul.mjs ради code-splitting).

import { worldSetting } from "../util.mjs";

/** Ключ флага хоумрула. */
export const VO_HOMEBREW_TAG = "verbalOverhaul";

/** Ключи под-настроек Переработки словесного боя. */
export const VO_SUB_KEYS = [
  "voPhysicalCombat",
  "voOneVsOne",
  "voResolveRecovery",
  "voExpandedHaggling"
];

/** Быстрые ключи для HUD. */
export const VO_HUD_QUICK = ["persuade", "flirt", "tease", "deceive", "intimidate", "provoke", "taunt", "ignore", "changeSubject", "resist"];

/** Активна ли Переработка словесного боя (требует включённого verbalDuel И verbalOverhaul). */
export function voEnabled() {
  return Boolean(worldSetting("verbalDuel", false)) && Boolean(worldSetting("verbalOverhaul", false));
}

/** Значение булевой под-настройки (всегда false при выключенном verbalOverhaul). */
export function voOpt(key) {
  if (!voEnabled()) return false;
  return Boolean(worldSetting(key, false));
}

/** Режим стойкого штрафа −5 к Решительности и её восстановления ("off" | "simple5" | "fullSleep" | "indulgence"). */
export function voRecoveryMode() {
  if (!voEnabled()) return "off";
  return String(worldSetting("voResolveRecovery", "simple5") || "simple5");
}

let cachedVoGroups = null;
let cachedVoActions = null;

/** Подключить полный каталог VO_GROUPS при загрузке config/verbal-overhaul.mjs. */
export function registerVoGroups(groups) {
  cachedVoGroups = groups;
  cachedVoActions = Object.fromEntries(groups.flatMap(g => g.actions.map(a => [a.key, { ...a, group: g.key, groupLabel: g.label }])));
}

export const getLoadedVoGroups = () => cachedVoGroups;
export const getLoadedVoActions = () => cachedVoActions;
