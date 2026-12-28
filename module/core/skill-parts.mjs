// Слой 1 (ядро инфраструктуры): единый билдер частей проверки навыка.
// Гарантирует учёт эффективного параметра, навыка, штрафов ран/СД, «Запаха крови»,
// множителей крит-ран и statusRollMods.

import { STATS } from "../config/stats.mjs";
import { SKILLS } from "../config/skills.mjs";
import { statusRollMods } from "../combat/statuses.mjs";
import { trophySkillBonuses } from "../config/trophies-core.mjs";

/**
 * Собрать массив частей проверки навыка (зеркалирует VedmakActor#rollSkill).
 * @param {Actor} actor
 * @param {string} skillKey — ключ из SKILLS
 * @param {object} [opts]
 * @param {Array<{label:string, value:number, always?:boolean}>} [opts.extra]
 * @param {boolean} [opts.includeStatuses=true]
 * @param {boolean} [opts.includeWoundMult=true]
 */
export function buildSkillParts(actor, skillKey, {
  extra = [], includeStatuses = true, includeWoundMult = true
} = {}) {
  const def = SKILLS[skillKey];
  const sk = actor?.system?.skills?.[skillKey];
  const st = actor?.system?.stats?.[def?.stat];
  if (!def || !sk || !st) return [...extra.filter(p => p?.value || p?.always)];

  const parts = [
    { label: STATS[def.stat]?.label ?? def.stat, value: st.effective ?? 0, always: true },
    { label: def.label, value: sk.total ?? 0, always: true }
  ];
  const pen = sk.penalty ?? 0;
  const sum = (st.effective ?? 0) + (sk.total ?? 0) + pen;
  const scent = sk.scentPenalty || 0;
  const otherPen = pen - scent;
  if (otherPen) parts.push({ label: "Ранения и СД", value: otherPen });
  if (scent) parts.push({ label: "Запах крови (Сырое мясо)", value: scent });
  if (includeWoundMult && Number.isFinite(sk.base) && sk.base !== Math.max(0, sum)) {
    parts.push({ label: "Ранения (множитель)", value: sk.base - sum });
  }
  if (includeStatuses) parts.push(...statusRollMods(actor, "skill", { skill: skillKey }));
  if (actor?.type === "character") parts.push(...trophySkillBonuses(actor, skillKey));
  for (const p of extra) if (p?.value || p?.always) parts.push(p);
  return parts;
}
