// Фасад словесной дуэли (корник стр. 176–177) и опциональной «Переработки словесного боя».
// Таблицы Корника, чтение Решительности и базовый контекст листа — синхронные;
// тяжёлые диалоги/разрешение дуэли (core.mjs, overhaul.mjs, recovery.mjs) и каталог VO подгружаются лениво
// (или прогреваются автоматически при включённой настройке verbalOverhaul).

import { SKILLS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { statusRollMods } from "./statuses.mjs";
import { registerLazyGMHandler } from "../core/sockets.mjs";
import { registerLazyChatAction } from "../core/chat-actions.mjs";
import { voEnabled, voRecoveryMode } from "../config/verbal-overhaul-core.mjs";
import {
  VERBAL_GROUPS, DUEL_DEFENSES, activeVerbalGroups, activeVerbalAction,
  currentResolve, setDuelResolve, resetDuel, damageText
} from "./verbal/common.mjs";

export {
  VERBAL_GROUPS, DUEL_DEFENSES, activeVerbalGroups, activeVerbalAction,
  currentResolve, setDuelResolve, resetDuel
};

let coreMod = null;
let corePromise = null;
const loadCore = () => (corePromise ??= import("./verbal/core.mjs").then(m => (coreMod = m)));

let recoveryPromise = null;
const loadRecovery = () => (recoveryPromise ??= import("./verbal/recovery.mjs"));

let overhaulPromise = null;
const loadOverhaul = () => (overhaulPromise ??= import("./verbal/overhaul.mjs"));

/** Прогреть verbal/core.mjs (и config/verbal-overhaul.mjs) при включённой «Переработке словесного боя». */
export function preloadVerbalOverhaulIfEnabled() {
  if (voEnabled()) {
    loadCore().then(() => {
      for (const a of game.actors ?? []) if (a.sheet?.rendered) a.sheet.render();
    });
  }
}

export function registerVerbalLazy() {
  registerLazyGMHandler("applyResolve", loadCore);
  registerLazyGMHandler("verbalApply", loadCore);
  registerLazyGMHandler("verbalMarkProvokeChecked", loadOverhaul);
  registerLazyChatAction("verbalDefend", loadCore);
  registerLazyChatAction("verbalApply", loadCore);
  registerLazyChatAction("verbalDamage", loadCore);
  registerLazyChatAction("verbalProvokeCourage", loadOverhaul);

  preloadVerbalOverhaulIfEnabled();
  Hooks.on("updateSetting", s => {
    if (s?.key === "vedmak.verbalOverhaul" || s?.key === "vedmak.verbalDuel") preloadVerbalOverhaulIfEnabled();
  });
}

function basicActionBase(actor, def) {
  const skillDef = SKILLS[def.skill];
  const skill = actor.system.skills[def.skill];
  const stat = actor.system.stats[skillDef.stat];
  let total = stat.effective + skill.total + skill.penalty;
  const sum = stat.effective + skill.total + skill.penalty;
  if (skill.base !== Math.max(0, sum)) total += skill.base - sum;
  for (const p of statusRollMods(actor, "skill", { skill: def.skill })) total += Number(p.value) || 0;
  const d = actor.system.derived ?? {};
  if (d.duelMod) total += Number(d.duelMod) || 0;
  if (def.empathic && d.empathicDuelMod) total += Number(d.empathicDuelMod) || 0;
  if (actor.statuses?.has("intoxicated")) total -= 3;
  return total;
}

/** Строки действий для вкладки «Социальный бой». */
export function verbalContext(actor) {
  if (coreMod) return coreMod.verbalContext(actor);
  const voOn = voEnabled();
  if (voOn) preloadVerbalOverhaulIfEnabled();
  const d = actor.system.derived ?? {};
  const mods = [];
  if (d.duelMod) mods.push(`раны ${d.duelMod}`);
  if (d.empathicDuelMod) mods.push(`эмпатия ${d.empathicDuelMod}`);
  if (actor.statuses?.has("intoxicated")) mods.push("опьянение −3");
  const resolve = currentResolve(actor);
  const groups = activeVerbalGroups();
  return {
    voEnabled: voOn,
    showIndulgence: voOn && voRecoveryMode() === "indulgence",
    resolve: {
      ...resolve,
      pct: resolve.max ? Math.round(Math.max(0, Math.min(1, resolve.value / resolve.max)) * 100) : 0,
      broken: resolve.value <= 0
    },
    mods: mods.join(" · "),
    pills: [],
    groups: groups.map(g => ({
      key: g.key, label: g.label, about: g.about, note: g.note ?? "",
      actions: g.actions.map(a => ({
        ...a,
        skillLabel: SKILLS[a.skill]?.label ?? a.skill,
        base: basicActionBase(actor, a),
        damageLabel: damageText(actor, a)
      }))
    }))
  };
}

export const verbalAction = (...args) => loadCore().then(m => m.verbalAction(...args));
export const bestVerbalDefense = (...args) => (coreMod ? coreMod.bestVerbalDefense(...args) : loadCore().then(m => m.bestVerbalDefense(...args)));
export const verbalDefend = (...args) => loadCore().then(m => m.verbalDefend(...args));
export const recoverResolveOnRest = (...args) => loadRecovery().then(m => m.recoverResolveOnRest(...args));
export const openIndulgenceDialog = (...args) => loadRecovery().then(m => m.openIndulgenceDialog(...args));
