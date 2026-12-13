// Прицеливание (полный ход, стр. 151) и «Взгляд охотника» (Браконьер / Охотник): синхронные чтение и сброс флага aim.

export const AIM_MAX = 3;

const HUNTER_AIM_PROFS = new Set(["poacher", "hunterAlz"]);
const HUNTER_AIM_NAMES = { poacher: "Браконьер", hunterAlz: "Охотник" };

/**
 * Параметры способности «Взгляд охотника» для актора:
 * Браконьер (`poacher`) — обычное действие, 0 Вын, потолок = max(3, уровень);
 * Охотник (`hunterAlz`) — обычное действие, max(0, 10 − уровень) Вын за прицеливание, потолок = max(3, уровень).
 * @returns {{ level: number, profKey: string|null, standardAction: boolean, staCost: number, max: number }}
 */
export function hunterAimInfo(actor) {
  if (actor?.type !== "character") return { level: 0, profKey: null, standardAction: false, staCost: 0, max: AIM_MAX };
  const prof = actor.system?.profession;
  if (!prof) return { level: 0, profKey: null, standardAction: false, staCost: 0, max: AIM_MAX };
  const rawKey = prof.system?.key ?? "";
  let profKey = HUNTER_AIM_PROFS.has(rawKey) ? rawKey : null;
  if (!profKey && !rawKey) {
    if (prof.name === HUNTER_AIM_NAMES.poacher) profKey = "poacher";
    else if (prof.name === HUNTER_AIM_NAMES.hunterAlz) profKey = "hunterAlz";
  }
  if (!profKey) return { level: 0, profKey: null, standardAction: false, staCost: 0, max: AIM_MAX };
  let level = 0;
  const ds = prof.system?.definingSkill;
  if (ds?.name === "Взгляд охотника") level = Number(ds.value) || 0;
  if (!level) {
    for (const b of prof.system?.branches ?? []) {
      for (const a of b.abilities ?? []) {
        if (a.name === "Взгляд охотника") { level = Number(a.value) || 0; break; }
      }
      if (level) break;
    }
  }
  if (level <= 0) return { level: 0, profKey, standardAction: false, staCost: 0, max: AIM_MAX };
  return {
    level,
    profKey,
    standardAction: true,
    staCost: profKey === "hunterAlz" ? Math.max(0, 10 - level) : 0,
    max: Math.max(AIM_MAX, level)
  };
}

/** Максимальный бонус прицеливания для актора (3 по базе или уровень «Взгляда охотника»). */
export function aimMaxFor(actor) {
  return hunterAimInfo(actor).max;
}

/** Сколько набрано прицеливания против этой цели (0 — нет или цель другая). */
export function aimBonus(actor, targetUuid) {
  const aim = actor?.getFlag("vedmak", "aim");
  if (!aim?.rounds) return 0;
  // Бой, в котором целились, кончился — прицеливание пропало
  if (aim.combatId && !game.combats.has(aim.combatId)) return 0;
  if (aim.target && targetUuid && aim.target !== targetUuid) return 0;
  return Math.min(aimMaxFor(actor), aim.rounds);
}

/** Сбросить прицеливание (после атаки или в конце боя). */
export async function clearAim(actor) {
  if (actor?.getFlag("vedmak", "aim")) await actor.unsetFlag("vedmak", "aim");
}
