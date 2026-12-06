// Оформление трекера боя Foundry (#combat) в стиле «Гравюра»: кованые плашки участников,
// микро-шкалы ПЗ/Вын (только для ведущего и владельцев/наблюдателей), метки ранения, щита, защит, реакций и адреналина.

import { esc, worldSetting } from "../util.mjs";
import { ctEnabled, ctOpt } from "../config/combat-techniques.mjs";

let rerenderTimer = null;

/** Обновить трекер боя, если изменился актор, участвующий в текущем бою. */
function scheduleTrackerRefresh(actor) {
  const combat = game.combat;
  if (!combat?.combatants?.size || !ui.combat?.rendered) return;
  const inFight = combat.combatants.some(c => c.actor?.uuid === actor?.uuid || c.actorId === actor?.id);
  if (!inFight) return;
  clearTimeout(rerenderTimer);
  rerenderTimer = setTimeout(() => {
    rerenderTimer = null;
    if (ui.combat?.rendered) ui.combat.render();
  }, 80);
}

/** Добавить микро-шкалы ПЗ/Вын и боевые метки в отрендеренный трекер боя. */
function enhanceCombatTracker(app, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;
  root.classList.add("vd-combat-tracker");

  const combat = app?.viewed ?? game.combat;
  if (!combat) return;

  const showReactions = combat.started && ctEnabled() && !!ctOpt("reactions");
  const showAdrenaline = !!worldSetting("adrenaline", false);

  for (const li of root.querySelectorAll("li.combatant[data-combatant-id]")) {
    li.querySelector(".vd-ct-meta")?.remove();
    const combatant = combat.combatants.get(li.dataset.combatantId);
    const actor = combatant?.actor;
    if (!actor || (actor.type !== "character" && actor.type !== "monster")) continue;

    const canSee = game.user.isGM || actor.testUserPermission(game.user, "OBSERVER");
    if (!canSee) continue;

    const sys = actor.system;
    const d = sys.derived ?? {};
    const hpVal = Number(sys.hp?.value ?? 0);
    const hpMax = Math.max(1, Number(sys.hp?.max ?? 1));
    const hpPct = Math.max(0, Math.min(100, Math.round((hpVal / hpMax) * 100)));
    const staVal = Number(sys.sta?.value ?? 0);
    const staMax = Math.max(0, Number(sys.sta?.max ?? 0));
    const staPct = staMax > 0 ? Math.max(0, Math.min(100, Math.round((staVal / staMax) * 100))) : 0;

    const pills = [];
    if (d.dying || hpVal < 0) pills.push(`<span class="vd-ct-pill dying" data-tooltip="При смерти: требуется испытание каждый раунд">При смерти</span>`);
    else if (d.wounded) pills.push(`<span class="vd-ct-pill wounded" data-tooltip="Тяжело ранен: Реа, Лвк, Инт и Воля ×½">×½</span>`);

    const shield = Number(sys.shield?.value ?? 0);
    if (shield > 0) pills.push(`<span class="vd-ct-pill shield" data-tooltip="Магический щит: ${shield} ПЗ">Щит ${shield}</span>`);

    const defFlag = combatant.getFlag("vedmak", "defenses");
    if (combat.started && defFlag?.round === combat.round && defFlag.count > 0) {
      pills.push(`<span class="vd-ct-pill def" data-tooltip="Защит в этом раунде: ${defFlag.count} (следующая — 1 Вын)">Защ. ${defFlag.count}</span>`);
    }

    if (showReactions && !combatant.isDefeated) {
      const reactFlag = combatant.getFlag("vedmak", "reactions");
      const validReact = reactFlag && typeof reactFlag.round === "number" && combat.round >= reactFlag.round;
      const reactUsed = validReact ? Math.max(0, Number(reactFlag.used) || 0) : 0;
      const freeAvail = reactUsed < 1;
      const refSpent = Math.max(0, Number(actor.getFlag("vedmak", "ctRefSpent")) || 0);
      const refNote = refSpent > 0 ? ` · потрачено Реа за бой: −${refSpent}` : "";
      if (freeAvail) {
        const tip = `Свободная реакция раунда доступна (1/раунд, сбрасывается в начале хода)${refNote}`;
        const refTag = refSpent > 0 ? ` <em>−${refSpent}</em>` : "";
        pills.push(`<span class="vd-ct-pill react-free" data-tooltip="${esc(tip)}"><i class="fa-solid fa-bolt" aria-hidden="true"></i> Реакц.${refTag}</span>`);
      } else {
        const tip = `Бесплатная реакция в этом раунде израсходована (реакций: ${reactUsed}; восстановится в начале хода)${refNote}`;
        const refTag = refSpent > 0 ? ` <em>−${refSpent} Реа</em>` : "";
        pills.push(`<span class="vd-ct-pill react-used${refSpent > 0 ? " ref-spent" : ""}" data-tooltip="${esc(tip)}"><i class="fa-solid fa-bolt" aria-hidden="true"></i> Реакц. 0${refTag}</span>`);
      }
    }

    if (showAdrenaline && actor.type === "character") {
      const adrenVal = Math.max(0, Number(sys.adrenaline?.value ?? 0));
      const adrenTemp = Math.max(0, Number(sys.adrenaline?.tempHp ?? 0));
      if (adrenVal > 0 || adrenTemp > 0) {
        const adrenMax = Math.max(0, Number(sys.stats?.body?.total ?? sys.stats?.body?.base ?? 0));
        const urgent = adrenVal > 0 && hpVal < 0 && !actor.statuses?.has("dead");
        const parts = [adrenVal > 0 ? `Адреналин: ${adrenVal} из ${adrenMax} кост. d6` : "Адреналин: 0 кост. d6"];
        if (adrenTemp > 0) parts.push(`Врем. ПЗ: +${adrenTemp}`);
        if (urgent) parts.push("доступно «Второе дыхание»");
        const label = adrenVal > 0
          ? `${adrenVal}d6${adrenTemp > 0 ? ` <em>+${adrenTemp}</em>` : ""}`
          : `<em>+${adrenTemp} ПЗ</em>`;
        pills.push(`<span class="vd-ct-pill adren${urgent ? " urgent" : ""}" data-tooltip="${esc(parts.join(" · "))}"><i class="fa-solid fa-fire-flame-curved" aria-hidden="true"></i> ${label}</span>`);
      }
    }

    const crits = actor.itemTypes?.critWound?.length ?? 0;
    if (crits > 0) pills.push(`<span class="vd-ct-pill crit" data-tooltip="Критические ранения: ${crits}">Крит ${crits}</span>`);

    const meta = document.createElement("div");
    meta.className = "vd-ct-meta";
    meta.innerHTML = `
      <div class="vd-ct-bars">
        <span class="vd-ct-bar hp${hpVal < 0 ? " bad" : d.wounded ? " warn" : ""}" data-tooltip="ПЗ: ${hpVal} / ${hpMax}">
          <span class="vd-ct-fill" style="width:${hpPct}%"></span>
          <span class="vd-ct-lbl">${esc(`${hpVal}/${hpMax}`)}</span>
        </span>
        ${staMax > 0 ? `<span class="vd-ct-bar sta" data-tooltip="Вын: ${staVal} / ${staMax}">
          <span class="vd-ct-fill" style="width:${staPct}%"></span>
          <span class="vd-ct-lbl">${esc(`${staVal}/${staMax}`)}</span>
        </span>` : ""}
      </div>
      ${pills.length ? `<div class="vd-ct-pills">${pills.join("")}</div>` : ""}
    `;

    const host = li.querySelector(".token-name") ?? li;
    host.append(meta);
  }
}

const TRACKER_SYS_KEYS = new Set(["hp", "sta", "shield", "adrenaline", "stats", "bonus", "fx", "deathSaves"]);

/** Влияют ли изменения актёра на отображаемые в трекере поля (ПЗ, Вын, щит, адреналин, реакции, параметры). */
function trackerRelevantChanges(changes) {
  if (!changes || typeof changes !== "object") return true;
  if ("ownership" in changes) return true;
  const sys = changes.system;
  if (sys && typeof sys === "object") {
    for (const k of Object.keys(sys)) if (TRACKER_SYS_KEYS.has(k)) return true;
  }
  const vf = changes.flags?.vedmak;
  if (vf && typeof vf === "object") {
    for (const k of Object.keys(vf)) if (k === "ctRefSpent" || k.endsWith("ctRefSpent")) return true;
  }
  for (const k of Object.keys(changes)) {
    if (k.startsWith("system.") && TRACKER_SYS_KEYS.has(k.split(".")[1])) return true;
    if (k.startsWith("flags.vedmak.") && k.endsWith("ctRefSpent")) return true;
  }
  return false;
}

export function registerCombatTracker() {
  Hooks.on("renderCombatTracker", enhanceCombatTracker);
  Hooks.on("updateActor", (actor, changes) => {
    if (trackerRelevantChanges(changes)) scheduleTrackerRefresh(actor);
  });
  for (const h of ["createItem", "deleteItem", "updateItem"]) {
    Hooks.on(h, item => {
      if (item?.type === "critWound" && item.parent?.documentName === "Actor") scheduleTrackerRefresh(item.parent);
    });
  }
}
