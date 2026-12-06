// Синхронное чтение состояния Адреналина для листов, HUD и Экрана ведущего (вынесено из combat/adrenaline.mjs).

import { worldSetting } from "../util.mjs";
import { adrenalinePerCrit } from "../crafting/alchemy-triggers.mjs";

const STA_PER_DIE = 10;

/** Включено ли дополнительное правило «Адреналин» в настройках мира. */
export const adrenalineEnabled = () => !!worldSetting("adrenaline", false);

/** Максимум костей адреналина персонажа (Телосложение). */
export function adrenalineMax(actor) {
  if (!actor || actor.type !== "character") return 0;
  return Math.max(0, Number(actor.system.stats?.body?.total ?? actor.system.stats?.body?.base ?? 0));
}

/** Полное состояние адреналина персонажа для листа, HUD, диалогов и Экрана ведущего. */
export function adrenalineState(actor) {
  const isChar = actor?.type === "character";
  const enabled = adrenalineEnabled() && isChar;
  const max = isChar ? adrenalineMax(actor) : 0;
  const value = isChar ? Math.max(0, Number(actor.system.adrenaline?.value ?? 0)) : 0;
  const tempHp = isChar ? Math.max(0, Number(actor.system.adrenaline?.tempHp ?? 0)) : 0;
  const sta = isChar ? Math.max(0, Number(actor.system.sta?.value ?? 0)) : 0;
  const hp = isChar ? Number(actor.system.hp?.value ?? 0) : 0;
  const perCrit = isChar ? adrenalinePerCrit(actor) : 1;
  const pips = Array.from({ length: Math.max(max, value) }, (_, i) => ({
    index: i + 1,
    on: i < value,
    over: i >= max
  }));
  return {
    enabled,
    value,
    max,
    tempHp,
    sta,
    staPerDie: STA_PER_DIE,
    staMaxDice: Math.floor(sta / STA_PER_DIE),
    perCrit,
    doubled: perCrit > 1,
    canSpend: value > 0,
    canSurvive: value > 0 && hp < 0 && !actor.statuses?.has("dead"),
    pips
  };
}
