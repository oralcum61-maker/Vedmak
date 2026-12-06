// Прицеливание (полный ход, стр. 151): синхронные чтение и сброс флага aim без жадной загрузки combat/manual.mjs.

export const AIM_MAX = 3;

/** Сколько набрано прицеливания против этой цели (0 — нет или цель другая). */
export function aimBonus(actor, targetUuid) {
  const aim = actor?.getFlag("vedmak", "aim");
  if (!aim?.rounds) return 0;
  // Бой, в котором целились, кончился — прицеливание пропало
  if (aim.combatId && !game.combats.has(aim.combatId)) return 0;
  if (aim.target && targetUuid && aim.target !== targetUuid) return 0;
  return Math.min(AIM_MAX, aim.rounds);
}

/** Сбросить прицеливание (после атаки или в конце боя). */
export async function clearAim(actor) {
  if (actor?.getFlag("vedmak", "aim")) await actor.unsetFlag("vedmak", "aim");
}
