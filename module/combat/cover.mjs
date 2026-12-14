// Укрытие по стенам сцены (стр. 155): если между атакующим и целью стоит стена, окно урона само выбирает укрытие
// цели — у выстрела и у удара через ограду или окно. Стена вплотную к стрелку — его собственное укрытие, из-за которого
// он высовывается: цель она не прикрывает. Материал стены ведущий задаёт в её настройке («Укрытие», флаг vedmak.cover); без него
// стена, закрывающая обзор, считается каменной, остальное (ограда, окно) — деревянной, дверь — тяжёлой дверью.
// Выбор в окне урона можно поменять.

import { COVER } from "../config/combat.mjs";
import { docInLevel, hasSurfaceBetween, tokenCenter3D, tokenLevelId } from "../core/levels.mjs";

/** Токен-документ на сцене по uuid токена (работает и когда один из токенов на другом этаже). */
function tokenDoc(uuid) {
  try {
    const doc = uuid ? fromUuidSync(uuid) : null;
    return doc?.documentName === "Token" ? doc : null;
  } catch { return null; }
}

/** Проверка направления односторонней стены (CONST.EDGE_DIRECTIONS: BOTH 0, LEFT 1, RIGHT 2). */
function wallBlocksDirection(d, a) {
  const dir = d.dir ?? 0;
  if (!dir) return true;
  const EDGE_DIR = CONST.EDGE_DIRECTIONS ?? CONST.WALL_DIRECTIONS ?? { LEFT: 1, RIGHT: 2 };
  const side = foundry.utils.orient2dFast({ x: d.c[0], y: d.c[1] }, { x: d.c[2], y: d.c[3] }, a);
  if (dir === EDGE_DIR.LEFT) return side > 0;
  if (dir === EDGE_DIR.RIGHT) return side < 0;
  return true;
}

/**
 * Укрытие цели от стены или перекрытия между двумя токенами (или от точки взрыва зоны `fromPoint` к цели):
 * ближайшая к цели стена с учётом 3D-высоты луча Z в точке пересечения, либо горизонтальное перекрытие `defineSurface`.
 * @returns {{key: string, label: string, sp: number, flagged: boolean, surface?: boolean}|null}
 */
export function wallCover(fromUuid, toUuid, { fromPoint = null, fromLevelId = null } = {}) {
  const from = tokenDoc(fromUuid);
  const to = tokenDoc(toUuid);
  const scene = to?.parent ?? from?.parent;
  if (!to || !scene || (from && from.parent !== scene)) return null;
  const a = fromPoint ?? (from ? tokenCenter3D(from) : null);
  const b = tokenCenter3D(to);
  if (!a || !b) return null;

  const fromLvl = fromLevelId ?? (from ? tokenLevelId(from) : null);
  const toLvl = tokenLevelId(to);
  const sameLevel = !fromLvl || !toLvl || fromLvl === toLvl;
  const gridSize = Number(scene.grid?.size) || 100;
  const gridDist = Number(scene.grid?.distance) || 2;
  const horizPx = Math.hypot(a.x - b.x, a.y - b.y);
  const eyeZFrom = (Number(a.elevation) || 0) + ((Number(fromPoint ? 1 : from?.depth) || 1) * gridDist) / 2;
  const eyeZTo = (Number(b.elevation) || 0) + ((Number(to.depth) || 1) * gridDist) / 2;
  const levelsAtZ = z => {
    const out = [];
    for (const l of scene.levels ?? []) {
      const lo = Number.isFinite(l.elevation?.bottom) ? l.elevation.bottom : -Infinity;
      const hi = Number.isFinite(l.elevation?.top) ? l.elevation.top : Infinity;
      if (z >= lo && z <= hi) out.push(l.id);
    }
    return out;
  };

  let best = null;
  let bestDist = Infinity;
  for (const d of scene.walls ?? []) {
    if (!(d.move > 0)) continue;
    if (d.door > 0 && d.ds === CONST.WALL_DOOR_STATES.OPEN) continue;
    // Стена «Не укрытие» (стекло/перила) не должна заслонять настоящую стену позади неё
    if (d.getFlag("vedmak", "cover") === "none") continue;
    if (!wallBlocksDirection(d, a)) continue;
    const hit = foundry.utils.lineSegmentIntersection(a, b, { x: d.c[0], y: d.c[1] }, { x: d.c[2], y: d.c[3] });
    if (!hit) continue;
    const dist = Math.hypot(hit.x - b.x, hit.y - b.y);
    const fromShooter = Math.hypot(hit.x - a.x, hit.y - a.y);
    if (!fromPoint && fromShooter <= gridSize && fromShooter < dist) continue;
    if (sameLevel) {
      if (fromLvl && !docInLevel(d, fromLvl)) continue;
    } else if (horizPx > 1) {
      const t = Math.max(0, Math.min(1, fromShooter / horizPx));
      const zAtHit = eyeZFrom + (eyeZTo - eyeZFrom) * t;
      const zLvls = levelsAtZ(zAtHit);
      const ok = zLvls.length ? zLvls.some(lid => docInLevel(d, lid)) : (t < 0.5 ? docInLevel(d, fromLvl) : docInLevel(d, toLvl));
      if (!ok) continue;
    }
    if (dist < bestDist) { bestDist = dist; best = d; }
  }
  if (best) {
    const flag = best.getFlag("vedmak", "cover");
    const key = COVER[flag] ? flag : best.door > 0 ? "heavyDoor" : best.sight > 0 ? "stoneWall" : "woodWall";
    return { key, label: COVER[key].label, sp: COVER[key].sp, flagged: !!COVER[flag] };
  }
  // Горизонтальное перекрытие (пол/потолок `defineSurface`) при выстреле или AoE на другую высоту/этаж
  const surfaceBlocked = fromPoint
    ? (Math.abs(eyeZFrom - eyeZTo) >= 1e-4
      && typeof scene.testSurfaceCollision === "function"
      && (() => {
        try {
          return !!scene.testSurfaceCollision(
            { x: a.x, y: a.y, elevation: eyeZFrom },
            { x: b.x, y: b.y, elevation: eyeZTo },
            { type: "move", mode: "any" }
          );
        } catch { return false; }
      })())
    : Boolean(from && hasSurfaceBetween(from, to, "move"));
  if (surfaceBlocked) {
    return { key: "stoneWall", label: "Перекрытие / пол", sp: COVER.stoneWall.sp, flagged: false, surface: true };
  }
  return null;
}

/** Поле «Укрытие» в настройке стены: материал для укрытия от дальних атак. */
export function registerWallCover() {
  Hooks.on("renderWallConfig", (app, element) => {
    const root = element instanceof HTMLElement ? element : element?.[0];
    const anchor = root?.querySelector("[name='move']")?.closest(".form-group");
    if (!anchor || root.querySelector("[name='flags.vedmak.cover']")) return;
    const current = app.document?.getFlag("vedmak", "cover") ?? "";
    const options = [`<option value="" ${current ? "" : "selected"}>По виду стены</option>`,
      `<option value="none" ${current === "none" ? "selected" : ""}>Не укрытие</option>`]
      .concat(Object.entries(COVER).filter(([k]) => k !== "none")
        .map(([k, c]) => `<option value="${k}" ${current === k ? "selected" : ""}>${c.label} (ПБ ${c.sp})</option>`));
    const group = document.createElement("div");
    group.className = "form-group";
    group.innerHTML = `<label>Укрытие</label><div class="form-fields"><select name="flags.vedmak.cover">${options.join("")}</select></div>
      <p class="hint">ПБ укрытия от выстрелов сквозь стену. «По виду стены»: закрывает обзор — каменная, иначе деревянная; дверь — тяжёлая.</p>`;
    anchor.after(group);
  });
}
