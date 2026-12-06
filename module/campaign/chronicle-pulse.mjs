// Единый «Пульс Календаря» (chronicle-pulse.mjs): общий диспетчер событий мира на хуке updateWorldTime.
// Запускается ТОЛЬКО на активном ведущем (game.users.activeGM?.id === game.user.id).
// Золотое правило UX: никакого тихого убийства героев или списания крон в фоне!
// Все сработавшие события (тики болезней, Полнолуние Ликанавируса, прибывшие слухи фракций, итоги месяца по владениям,
// банковским процентам/дивидендам и месячным болезням) собираются в одну шёпот-карточку ГМу с кнопками в 1 клик.

import { esc, refuse, partyActors } from "../util.mjs";
import { doneKey } from "../core/sockets.mjs";
import { dayIndex, dateOf, moonOf } from "../calendar/calendar.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { DISEASES, diseaseDueTicks } from "../config/diseases.mjs";
import { diplomatRumors, saveDiplomatRumors, applyDiplomatRumor, cancelDiplomatRumor } from "./contracts.mjs";
import { accrueMonthlyBankInterest, bankLedger } from "./banking.mjs";

const DAY_SEC = 86400;
let pulseNextDueAt = null;
let pulseCachedFrom = -Infinity;

function invalidatePulseCache() {
  pulseNextDueAt = null;
  pulseCachedFrom = -Infinity;
}

/** Вычислить ближайшую метку worldTime, когда может сработать хоть одно событие Пульса Календаря. */
function computeNextDueAt(worldTime) {
  const medics = ccEnabled("medicsLedger");
  const diplo = ccEnabled("diplomatsLedger");
  const props = ccEnabled("propertyHoldings");
  const bank = ccEnabled("continentalBank");
  if (!medics && !diplo && !props && !bank) return Infinity;

  let next = Infinity;
  const nextDayAt = (dayIndex(worldTime) + 1) * DAY_SEC;

  if (props || bank) next = Math.min(next, nextDayAt);

  if (medics) {
    for (const hero of partyActors()) {
      for (const ef of hero.effects ?? []) {
        if (ef.disabled) continue;
        const d = ef.flags?.vedmak?.disease;
        if (!d?.key) continue;
        const def = DISEASES[d.key];
        if (!def) continue;
        if (def.tickMode === "fullMoon" || def.tickMode === "monthly") {
          next = Math.min(next, nextDayAt);
        } else if (def.tickHours > 0) {
          const interval = def.tickHours * 3600;
          const anchor = Number(d.lastTickAt ?? d.contractedAt ?? worldTime) || 0;
          const prevNotified = Number(d.lastNotifiedTickAt ?? 0) || 0;
          const baseSlot = prevNotified >= anchor + interval
            ? anchor + (Math.floor((prevNotified - anchor) / interval) + 1) * interval
            : anchor + interval;
          next = Math.min(next, baseSlot);
        }
      }
    }
  }

  if (diplo) {
    for (const r of diplomatRumors()) {
      if (!r.notified) next = Math.min(next, Number(r.deliverAt) || 0);
    }
  }

  return next;
}

async function markPulseDone(message, button, doneLabel, explicitKey = "") {
  button.dataset.done = "1";
  button.disabled = true;
  if (doneLabel) button.textContent = `✓ ${doneLabel}`;
  const rawKey = explicitKey || button.dataset.pulseKey || button.dataset.vedmak || "";
  const key = doneKey(rawKey);
  if (message && key && game.user.isGM) {
    await message.update({ [`flags.vedmak.pulseDone.${key}`]: doneLabel || "Выполнено" });
  }
}

function isPulseDone(message, button, explicitKey = "") {
  const rawKey = explicitKey || button.dataset.pulseKey || button.dataset.vedmak || "";
  const key = doneKey(rawKey);
  return Boolean(key && message?.flags?.vedmak?.pulseDone?.[key]);
}

/** Собрать и отправить единую шёпот-карточку ГМу при продвижении времени мира. */
export async function processChroniclePulse(worldTime, delta) {
  if (!game.user?.isGM || game.users.activeGM?.id !== game.user.id) return null;
  if (!(delta > 0)) return null;

  const prevTime = worldTime - delta;
  if (pulseNextDueAt !== null && prevTime >= pulseCachedFrom && worldTime < pulseNextDueAt) return null;

  const prevDay = dayIndex(prevTime);
  const nextDay = dayIndex(worldTime);
  const prevDate = dateOf(prevTime);
  const nextDate = dateOf(worldTime);
  const dayChanged = nextDay !== prevDay;
  const monthChanged = prevDate.month !== nextDate.month || prevDate.year !== nextDate.year;
  const monthKey = `${nextDate.year}-${nextDate.month}`;

  // Сканируем ВСЕ пройденные календарные дни, чтобы не пропускать полнолуния при прыжке >1 дня
  let fullMoonDay = null;
  if (nextDay > prevDay) {
    const startDay = Math.max(prevDay + 1, nextDay - 400);
    for (let d = startDay; d <= nextDay; d++) {
      if (moonOf(d)?.full) fullMoonDay = d;
    }
  }
  const isFullMoon = fullMoonDay !== null;

  const blocks = [];

  /* ---- 1. Болезни (#1): тики интервалов, Полнолуние Ликанавируса, месячные тики ---- */
  if (ccEnabled("medicsLedger")) {
    const heroes = partyActors();
    for (const hero of heroes) {
      const due = diseaseDueTicks(hero, prevTime, worldTime, { isFullMoon, fullMoonDay, monthChanged, monthKey });
      for (const item of due) {
        if (item.notifyPatch) {
          await item.effect.update(item.notifyPatch);
        }
        const mode = item.kind === "fullMoon" ? "fullMoon" : "auto";
        const btnLabel = item.kind === "fullMoon" ? "Воля СЛ 18 — Полнолуние" : "Применить тик";
        const pKey = doneKey(`diseaseTick_${hero.id}_${item.effect.id}`);
        blocks.push(`<div class="vd-pulse-item">
          <div><b><i class="fa-solid fa-virus"></i> ${esc(hero.name)} — ${esc(item.def.name)}:</b> ${esc(item.label)}</div>
          <div class="vd-chat-acts">
            <button type="button" class="vd-chat-btn" data-vedmak="diseaseTick" data-pulse-key="${esc(pKey)}" data-actor="${esc(hero.uuid)}" data-effect-id="${esc(item.effect.id)}" data-mode="${esc(mode)}">${btnLabel}</button>
            <button type="button" class="vd-chat-btn" data-vedmak="diseaseTreat" data-actor="${esc(hero.uuid)}" data-effect-id="${esc(item.effect.id)}">Лечить</button>
          </div>
        </div>`);
      }
    }
  }

  /* ---- 2. Прибытие слухов фракций (#3) ---- */
  if (ccEnabled("diplomatsLedger")) {
    const rumors = diplomatRumors();
    let changed = false;
    for (const r of rumors) {
      if (!r.notified && worldTime >= (r.deliverAt ?? 0)) {
        r.notified = true;
        changed = true;
        const signed = r.delta > 0 ? `+${r.delta}` : String(r.delta);
        const rKey = doneKey(r.id);
        blocks.push(`<div class="vd-pulse-item">
          <div><b><i class="fa-solid fa-envelope-open-text"></i> Вести достигли «${esc(r.factionName)}»:</b> ${signed} ПФ (${esc(r.reason)})</div>
          <div class="vd-chat-acts">
            <button type="button" class="vd-chat-btn" data-vedmak="pulseApplyRumor" data-pulse-key="${esc(rKey)}" data-rumor-id="${esc(r.id)}">Применить ПФ</button>
            <button type="button" class="vd-chat-btn" data-vedmak="pulseCancelRumor" data-pulse-key="${esc(rKey)}" data-rumor-id="${esc(r.id)}">Остановить утечку</button>
          </div>
        </div>`);
      }
    }
    if (changed) await saveDiplomatRumors(rumors);
  }

  /* ---- 3. Владения (#4): завершённые стройки и урожай при смене дня (не только в конце месяца!) ---- */
  if (ccEnabled("propertyHoldings") && (monthChanged || dayChanged)) {
    const estates = game.actors.filter(a => a.type === "estate");
    for (const est of estates) {
      const d = est.system?.derived ?? {};
      const upkeep = d.monthlyUpkeep ?? 0;
      const allBuilds = [...(est.system?.additions ?? []), ...(est.system?.fortifications ?? [])];
      if (monthChanged) {
        const readyBuilds = allBuilds.filter(x => x.status === "building" && (x.finishAt ?? 0) > 0 && worldTime >= x.finishAt).length;
        const harvestDue = est.system?.isRural && worldTime >= (est.system?.harvest?.nextAt ?? 0);
        blocks.push(`<div class="vd-pulse-item">
          <div><b><i class="fa-solid fa-house-chimney"></i> Владение «${esc(est.name)}» (итог месяца):</b> содержание <b>${upkeep} кр.</b>${readyBuilds ? ` · готовы стройки (${readyBuilds})` : ""}${harvestDue ? " · созрел урожай!" : ""}</div>
          <div class="vd-chat-acts">
            <button type="button" class="vd-chat-btn" data-vedmak="pulseEstateUpkeep" data-pulse-key="${esc(doneKey(`upkeep_${est.id}`))}" data-estate="${esc(est.uuid)}">Оплатить содержание (${upkeep} кр.)</button>
            ${harvestDue ? `<button type="button" class="vd-chat-btn" data-vedmak="pulseEstateHarvest" data-pulse-key="${esc(doneKey(`harvest_${est.id}`))}" data-estate="${esc(est.uuid)}">Сбор урожая</button>` : ""}
            <button type="button" class="vd-chat-btn" data-vedmak="pulseEstateEvent" data-pulse-key="${esc(doneKey(`event_${est.id}`))}" data-estate="${esc(est.uuid)}">Событие владения (1d10 + ${d.sr ?? 0})</button>
          </div>
        </div>`);
      } else {
        const readyNow = allBuilds.filter(x => x.status === "building" && (x.finishAt ?? 0) > prevTime && x.finishAt <= worldTime).length;
        const harvestAt = est.system?.harvest?.nextAt ?? 0;
        const harvestNow = est.system?.isRural && harvestAt > prevTime && harvestAt <= worldTime;
        if (readyNow || harvestNow) {
          const notes = [readyNow ? `готовы стройки (${readyNow})` : "", harvestNow ? "созрел урожай!" : ""].filter(Boolean).join(" · ");
          blocks.push(`<div class="vd-pulse-item">
            <div><b><i class="fa-solid fa-house-chimney"></i> Владение «${esc(est.name)}»:</b> ${notes}</div>
            <div class="vd-chat-acts">
              ${harvestNow ? `<button type="button" class="vd-chat-btn" data-vedmak="pulseEstateHarvest" data-pulse-key="${esc(doneKey(`harvest_${est.id}`))}" data-estate="${esc(est.uuid)}">Сбор урожая</button>` : ""}
            </div>
          </div>`);
        }
      }
    }
  }

  /* ---- 4. Смена месяца Континента: Банк (#6) ---- */
  if (monthChanged && ccEnabled("continentalBank")) {
    const accounts = bankLedger().accounts;
    if (accounts.length) {
      const preview = await accrueMonthlyBankInterest({ apply: false });
      const invCount = accounts.reduce((s, a) => s + (a.investments?.length ?? 0), 0);
      const loanCount = accounts.reduce((s, a) => s + (a.loans?.filter(l => (l.totalDue - (l.paid || 0)) > 0).length ?? 0), 0);
      blocks.push(`<div class="vd-pulse-item">
        <div><b><i class="fa-solid fa-landmark"></i> Континентальный банк (итог месяца):</b> расчёт процентов по ${accounts.length} счетам (~<b>+${preview.totalCreditedCrowns} кр.</b>)${invCount ? ` · инвестиций: ${invCount}` : ""}${loanCount ? ` · активных займов: ${loanCount}` : ""}</div>
        <div class="vd-chat-acts">
          <button type="button" class="vd-chat-btn" data-vedmak="pulseBankInterest" data-pulse-key="pulseBankInterest">Начислить проценты</button>
          ${invCount ? `<button type="button" class="vd-chat-btn" data-vedmak="pulseOpenBank">Открыть банк (дивиденды)</button>` : ""}
        </div>
      </div>`);
    }
  }

  pulseCachedFrom = worldTime;
  pulseNextDueAt = computeNextDueAt(worldTime);

  if (!blocks.length) return null;

  const title = monthChanged ? "Итоги месяца Континента" : "Пульс Календаря Континента";
  return ChatMessage.create({
    content: `<div class="vedmak-card vd-pulse-card">
      <header class="card-head">
        <span class="card-glyph"><i class="fa-solid fa-hourglass-half"></i></span>
        <div class="card-ident">
          <span class="card-name">${title}</span>
          <span class="card-sub">${esc(nextDate.dateLabel)} · ${esc(nextDate.timeLabel)}${isFullMoon ? " · Полнолуние" : ""}</span>
        </div>
      </header>
      <div class="card-body">${blocks.join("")}</div>
    </div>`,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Пульс Календаря" },
    flags: { vedmak: { chroniclePulse: { worldTime, monthChanged, isFullMoon, count: blocks.length }, pulseDone: {} } }
  });
}

/** Зарегистрировать хук updateWorldTime и 1-клик кнопки Пульса Календаря. */
export function registerChroniclePulse() {
  Hooks.on("updateWorldTime", (worldTime, delta) => {
    processChroniclePulse(worldTime, delta).catch(err => console.error("vedmak | chronicle-pulse:", err));
  });

  const dropOnSetting = setting => {
    if (setting?.key?.startsWith("vedmak.")) invalidatePulseCache();
  };
  for (const h of ["createSetting", "updateSetting", "deleteSetting"]) Hooks.on(h, dropOnSetting);

  const dropOnEffect = ef => {
    if (ef?.flags?.vedmak?.disease || ef?.parent?.type === "character") invalidatePulseCache();
  };
  for (const h of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(h, dropOnEffect);

  const dropOnActor = actor => {
    if (actor?.type === "character" || actor?.type === "estate") invalidatePulseCache();
  };
  for (const h of ["createActor", "updateActor", "deleteActor"]) Hooks.on(h, dropOnActor);

  registerChatAction("pulseApplyRumor", async (msg, button) => {
    if (!game.user.isGM) return refuse("Применять ПФ может только ведущий.");
    const rKey = doneKey(button.dataset.rumorId || button.dataset.pulseKey || "");
    if (isPulseDone(msg, button, rKey)) return;
    await applyDiplomatRumor(button.dataset.rumorId);
    await markPulseDone(msg, button, "ПФ применено", rKey);
  });

  registerChatAction("pulseCancelRumor", async (msg, button) => {
    if (!game.user.isGM) return refuse("Управлять слухами может только ведущий.");
    const rKey = doneKey(button.dataset.rumorId || button.dataset.pulseKey || "");
    if (isPulseDone(msg, button, rKey)) return;
    await cancelDiplomatRumor(button.dataset.rumorId);
    await markPulseDone(msg, button, "Отменено", rKey);
  });

  registerChatAction("pulseBankInterest", async (msg, button) => {
    if (!game.user.isGM) return refuse("Начислять проценты может только ведущий.");
    if (isPulseDone(msg, button, "pulseBankInterest")) return;
    await accrueMonthlyBankInterest({ apply: true });
    await markPulseDone(msg, button, "Проценты начислены", "pulseBankInterest");
  });

  registerChatAction("pulseOpenBank", async () => {
    game.vedmak?.bank?.open?.();
  });

  registerChatAction("pulseEstateUpkeep", async (msg, button) => {
    if (!game.user.isGM) return refuse("Списывать содержание может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const est = await fromUuid(button.dataset.estate);
    if (est) await game.vedmak?.estate?.payMonthlyUpkeep?.(est);
    await markPulseDone(msg, button, "Оплачено");
  });

  registerChatAction("pulseEstateHarvest", async (msg, button) => {
    if (!game.user.isGM) return refuse("Запускать сбор урожая может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const est = await fromUuid(button.dataset.estate);
    if (est) await game.vedmak?.estate?.rollEstateHarvest?.(est);
    await markPulseDone(msg, button, "Урожай собран");
  });

  registerChatAction("pulseEstateEvent", async (msg, button) => {
    if (!game.user.isGM) return refuse("Бросать событие владения может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const est = await fromUuid(button.dataset.estate);
    if (est) await game.vedmak?.estate?.rollEstateEvent?.(est);
    await markPulseDone(msg, button, "Событие брошено");
  });
}
