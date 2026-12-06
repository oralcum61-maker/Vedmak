// Восстановление стойкого штрафа Решительности на привале и система Потворств (Переработка словесного боя).

import { voEnabled, voRecoveryMode, VO_INDULGENCES } from "../../config/verbal-overhaul.mjs";
import { esc, defaultMessageMode } from "../../util.mjs";
import { postCard } from "../../core/cards.mjs";
import { currentResolve, setDuelResolve, refOf } from "./common.mjs";

const { DialogV2 } = foundry.applications.api;

/** Восстановление стойкого штрафа Решительности на привале (вызывается из camp.mjs). */
export async function recoverResolveOnRest(actor, { mode = "night", days = 1 } = {}) {
  if (!voEnabled() || days <= 0) return null;
  const recMode = voRecoveryMode();
  if (recMode === "off") return null;
  const curPen = Math.max(0, Math.floor(Number(actor.getFlag("vedmak", "resolvePenalty")) || 0));
  if (!curPen) return null;

  let reduced = 0;
  if (recMode === "fullSleep") {
    reduced = curPen;
  } else if (recMode === "simple5") {
    reduced = Math.min(curPen, 5 * days);
  } else if (recMode === "indulgence") {
    const formula = mode === "estate" ? "1d6 + 3" : mode === "tavern" ? "1d6 + 1" : "1";
    let sum = 0;
    for (let i = 0; i < days; i++) {
      const r = await new Roll(formula).evaluate();
      sum += Math.max(1, r.total);
    }
    reduced = Math.min(curPen, sum);
  }
  const nextPen = Math.max(0, curPen - reduced);
  if (nextPen === 0) await actor.unsetFlag("vedmak", "resolvePenalty");
  else await actor.setFlag("vedmak", "resolvePenalty", nextPen);
  return { reduced, before: curPen, after: nextPen };
}

/** Диалог «Восстановить дух (Потворства)» для режима voResolveRecovery === "indulgence". */
export async function openIndulgenceDialog(actor) {
  if (!voEnabled() || voRecoveryMode() !== "indulgence") return null;
  if (!actor?.isOwner) return ui.notifications.warn("Восстанавливать дух может владелец персонажа или ведущий.");
  const { penalty, value, max, baseMax } = currentResolve(actor);
  const today = Math.floor((game.time?.worldTime ?? 0) / 86400);
  const log = actor.getFlag("vedmak", "indulgenceLog") ?? {};
  const used = new Set(log.day === today ? (log.cats ?? []) : []);

  let checkedFirst = false;
  const cols = Object.entries(VO_INDULGENCES).map(([catKey, cat]) => {
    const done = used.has(catKey);
    const items = cat.items.map(it => {
      const isChecked = !done && !checkedFirst;
      if (isChecked) checkedFirst = true;
      return `
      <label class="vo-ind-item${done ? " is-done" : ""}">
        <input type="radio" name="voIndPick" value="${catKey}:${it.key}" ${isChecked ? "checked" : ""} ${done ? "disabled" : ""}>
        <span><b>${esc(it.label)}</b><small>${esc(it.formula.replace("floor(1d6 / 2)", "½d6"))}</small></span>
      </label>`;
    }).join("");
    return `<div class="vo-ind-col"><h4>${esc(cat.label)}${done ? " <em>✓ сегодня использовано</em>" : ""}</h4>${items}</div>`;
  }).join("");
  if (!checkedFirst) {
    ui.notifications.info(`${actor.name}: все категории потворств на сегодня уже использованы.`);
    return null;
  }

  const pick = await DialogV2.wait({
    window: { title: `Потворства: ${actor.name}`, icon: "fa-solid fa-wine-glass" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 680 },
    content: `<div class="vedmak-roll-dialog">
      <p class="hint">Решительность: <b>${value}/${max}</b> (база ${baseMax}, стойкий штраф: <b>−${penalty}</b>). Каждую категорию можно применить 1 раз в день.</p>
      <div class="vo-ind-grid">${cols}</div>
    </div>`,
    buttons: [
      { action: "ok", label: "Восстановить дух", default: true,
        callback: (_e, btn) => btn.form.querySelector('input[name="voIndPick"]:checked')?.value ?? null },
      { action: "cancel", label: "Закрыть" }
    ],
    rejectClose: false
  });
  if (!pick || pick === "cancel") return null;
  const [catKey, itemKey] = String(pick).split(":");
  const item = VO_INDULGENCES[catKey]?.items.find(x => x.key === itemKey);
  if (!item) return null;

  const roll = await new Roll(item.formula).evaluate();
  const gain = Math.max(1, roll.total);
  const nextPen = Math.max(0, penalty - gain);
  if (nextPen === 0) await actor.unsetFlag("vedmak", "resolvePenalty");
  else await actor.setFlag("vedmak", "resolvePenalty", nextPen);
  const nextMax = Math.max(0, baseMax - nextPen);
  await setDuelResolve(actor, Math.min(nextMax, value + gain));
  await actor.setFlag("vedmak", "indulgenceLog", { day: today, cats: [...used, catKey] });

  await postCard({
    template: "systems/vedmak/templates/chat/verbal-outcome.hbs",
    data: {
      kind: "outcome", allySupport: true, applied: true,
      attack: { label: `Потворство: ${item.label}`, total: gain },
      attacker: refOf(actor), defender: refOf(actor),
      label: VO_INDULGENCES[catKey].label, roll: null, total: gain, hit: true,
      lines: [`«${item.label}» (${item.formula.replace("floor(1d6 / 2)", "½d6")}): +${gain} к духу. Стойкий штраф: −${penalty} → −${nextPen}.`],
      report: [`Решительность: ${Math.min(nextMax, value + gain)} / ${nextMax}.`]
    },
    actor, rolls: [roll], messageMode: defaultMessageMode()
  });
  return { gain, before: penalty, after: nextPen };
}
