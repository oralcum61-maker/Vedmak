// Единый «Пульс Календаря» (chronicle-pulse.mjs): общий диспетчер событий мира на хуке updateWorldTime.
// Запускается ТОЛЬКО на активном ведущем (game.users.activeGM?.id === game.user.id).
// Золотое правило UX: никакого тихого убийства героев или списания крон в фоне!
// Все сработавшие события (тики болезней, Полнолуние Ликанавируса, прибывшие слухи фракций, итоги месяца по владениям,
// банковским процентам/дивидендам и месячным болезням) собираются в одну шёпот-карточку ГМу с кнопками в 1 клик.

import { esc, refuse, partyActors, serialByKey } from "../util.mjs";
import { doneKey } from "../core/sockets.mjs";
import {
  dayIndex, dateOf, moonOf,
  calendarReminders, saveCalendarReminders, deleteCalendarReminder
} from "../calendar/calendar.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { moneySetting } from "../config/money.mjs";
import { DISEASES, diseaseDueTicks } from "../config/diseases.mjs";
import {
  contracts, diplomatRumors, saveDiplomatRumors, applyDiplomatRumor, cancelDiplomatRumor
} from "./contracts.mjs";
import { accrueMonthlyBankInterest, bankLedger } from "./banking.mjs";

const DAY_SEC = 86400;
let pulseNextDueAt = null;
let pulseCachedFrom = -Infinity;

export function invalidatePulseCache() {
  pulseNextDueAt = null;
  pulseCachedFrom = -Infinity;
}

/** Вычислить ближайшую метку worldTime, когда может сработать хоть одно событие Пульса Календаря. */
function computeNextDueAt(worldTime) {
  const medics = ccEnabled("medicsLedger");
  const diplo = ccEnabled("diplomatsLedger");
  const props = ccEnabled("propertyHoldings");
  const bank = ccEnabled("continentalBank");

  let next = Infinity;
  const curDay = dayIndex(worldTime);
  const nextDayAt = (curDay + 1) * DAY_SEC;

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

  // Напоминания ГМа
  for (const r of calendarReminders()) {
    if (!r.triggered) next = Math.min(next, Number(r.dueAt) || 0);
  }

  // Готовые заказы крафта/ремонта в лавках, зависимости персонажей и поселения
  for (const a of game.actors ?? []) {
    if (a.type === "loot" && a.system?.orders?.length) {
      for (const o of a.system.orders) {
        if (o.status === "pending" && Number(o.readyAt) > worldTime) {
          next = Math.min(next, Number(o.readyAt));
        }
      }
    } else if (a.type === "character" && a.system?.addictions?.length) {
      next = Math.min(next, nextDayAt);
    } else if (a.type === "settlement") {
      const nextWeekAt = (Math.floor(curDay / 7) + 1) * 7 * DAY_SEC;
      next = Math.min(next, nextWeekAt);
    }
  }

  // Дедлайны открытых контрактов
  for (const c of contracts()) {
    if (c.status === "done" || c.status === "failed") continue;
    const dDays = Math.floor(Number(c.deadlineDays) || 0);
    if (dDays > 0) {
      const dl = (Number(c.createdAt) || 0) + dDays * DAY_SEC;
      if (dl > worldTime) next = Math.min(next, dl);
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

const pulseQueue = new Map();

/** Собрать и отправить единую шёпот-карточку ГМу при продвижении времени мира (строго последовательно). */
export function processChroniclePulse(worldTime, delta) {
  if (!game.user?.isGM || game.users.activeGM?.id !== game.user.id) return Promise.resolve(null);
  if (!(delta > 0)) return Promise.resolve(null);
  return serialByKey(pulseQueue, "chroniclePulse", () => runChroniclePulse(worldTime, delta));
}

async function runChroniclePulse(worldTime, delta) {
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
          <div><b><i class="fa-solid fa-envelope-open-text"></i> Вести достигли «${esc(r.factionName)}»${r.actorName ? ` (${esc(r.actorName)})` : ""}:</b> ${signed} ПФ (${esc(r.reason)})</div>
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
  const pulseState = game.settings.get("vedmak", "chroniclePulseState") ?? {};
  if (monthChanged && ccEnabled("continentalBank") && pulseState.lastBankMonth !== monthKey) {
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

  /* ---- 5. Сработавшие напоминания и таймеры ГМа (`calendarReminders`) ---- */
  {
    const rems = calendarReminders();
    let remChanged = false;
    for (const r of rems) {
      if (!r.triggered && worldTime >= (Number(r.dueAt) || 0)) {
        r.triggered = true;
        remChanged = true;
        const pKey = doneKey(`rem_${r.id}`);
        blocks.push(`<div class="vd-pulse-item">
          <div><b><i class="fa-solid fa-bell"></i> Напоминание ГМа:</b> ${esc(r.text)}</div>
          <div class="vd-chat-acts">
            <button type="button" class="vd-chat-btn" data-vedmak="pulseDeleteReminder" data-pulse-key="${esc(pKey)}" data-reminder-id="${esc(r.id)}">Удалить таймер</button>
          </div>
        </div>`);
      }
    }
    if (remChanged) await saveCalendarReminders(rems);
  }

  /* ---- 5b. Истёкшие сроки расследований и авто-тик Часов прогресса (PLAN 4.363) ---- */
  if (dayChanged) {
    try {
      const mList = game.settings.get("vedmak", "mysteries")?.list ?? [];
      for (const m of mList) {
        if (m.solved || !Number.isFinite(m.deadlineAt)) continue;
        if (m.deadlineAt > prevTime && m.deadlineAt <= worldTime) {
          blocks.push(`<div class="vd-pulse-item">
            <div><b><i class="fa-solid fa-magnifying-glass"></i> Срок расследования истёк:</b> «${esc(m.goal)}»!</div>
            <div class="vd-chat-acts">
              <button type="button" class="vd-chat-btn" data-vedmak="pulseOpenMystery" data-mystery-id="${esc(m.id)}">Открыть дело</button>
            </div>
          </div>`);
        }
      }
    } catch {}
    try {
      const clkStore = game.settings.get("vedmak", "progressClocks");
      const autoClks = (clkStore?.clocks ?? []).filter(c => c.autoDayTick && c.filled < c.segments);
      if (autoClks.length) {
        const { tickClock } = await import("../apps/clocks-timers.mjs");
        for (const c of autoClks) {
          await tickClock(c.id, 1);
          blocks.push(`<div class="vd-pulse-item"><div><b><i class="fa-solid fa-clock"></i> Часы прогресса «${esc(c.name)}»:</b> +1 сегмент за прошедший день (${Math.min(c.segments, c.filled + 1)}/${c.segments}).</div></div>`);
        }
      }
    } catch {}
  }

  /* ---- 6. Готовые заказы крафта и ремонта во всех лавках мира (включая закрытые окна) ---- */
  for (const shop of game.actors ?? []) {
    if (shop.type !== "loot" || !shop.system?.orders?.length) continue;
    for (const o of shop.system.orders) {
      if (o.status !== "pending") continue;
      const readyAt = Number(o.readyAt) || 0;
      if (readyAt > prevTime && readyAt <= worldTime) {
        const kindLabel = o.kind === "craft" ? "изготовление" : "ремонт";
        const pKey = doneKey(`shopOrd_${shop.id}_${o.id}`);
        blocks.push(`<div class="vd-pulse-item">
          <div><b><i class="fa-solid fa-hammer"></i> Готов заказ в лавке «${esc(shop.name)}»:</b> ${esc(o.itemName || "Предмет")} (${kindLabel}${o.heroName ? `, заказчик: ${esc(o.heroName)}` : ""}).</div>
          <div class="vd-chat-acts">
            <button type="button" class="vd-chat-btn" data-vedmak="pulseOpenActor" data-actor="${esc(shop.uuid)}">Открыть лавку</button>
            <button type="button" class="vd-chat-btn" data-vedmak="pulseClaimShopOrder" data-pulse-key="${esc(pKey)}" data-shop="${esc(shop.uuid)}" data-order-id="${esc(o.id)}">Выдать заказ</button>
          </div>
        </div>`);
      }
    }
  }

  /* ---- 7. Автоматический тик зависимостей (`actor.system.addictions[].days`) при смене суток ---- */
  const dayDelta = nextDay - prevDay;
  if (dayDelta > 0) {
    for (const actor of game.actors ?? []) {
      if (actor.type !== "character" || !Array.isArray(actor.system?.addictions) || !actor.system.addictions.length) continue;
      const updated = foundry.utils.deepClone(actor.system.addictions).map(ad => ({
        ...ad,
        days: Math.max(0, Math.floor(Number(ad.days) || 0)) + dayDelta
      }));
      await actor.update({ "system.addictions": updated });
      const will = Number(actor.system?.stats?.will?.effective ?? 0);
      const summaryLines = updated.map((ad, idx) => {
        const nm = ad.name || `Зависимость #${idx + 1}`;
        const thr = will - ad.days;
        return `${esc(nm)}: <b>${ad.days} дн.</b> без дозы (порог Воли ${thr})`;
      }).join("; ");
      const rollBtns = updated.map((ad, idx) => {
        const nm = ad.name || `Зависимость #${idx + 1}`;
        const pKey = doneKey(`addict_${actor.id}_${idx}_${nextDay}`);
        return `<button type="button" class="vd-chat-btn" data-vedmak="pulseAddictionRoll" data-pulse-key="${esc(pKey)}" data-actor="${esc(actor.uuid)}" data-index="${idx}">Проверить: ${esc(nm)}</button>`;
      }).join("");
      blocks.push(`<div class="vd-pulse-item">
        <div><b><i class="fa-solid fa-wine-bottle"></i> Зависимость (${esc(actor.name)}):</b> ${summaryLines}. Пора пройти проверку зависимости!</div>
        <div class="vd-chat-acts">
          ${rollBtns}
          <button type="button" class="vd-chat-btn" data-vedmak="pulseOpenActor" data-actor="${esc(actor.uuid)}">Лист героя</button>
        </div>
      </div>`);
    }
  }

  /* ---- 8. Недельный напоминатель поселений (каждые 7 дней) ---- */
  const weeksCrossed = Math.floor(nextDay / 7) - Math.floor(prevDay / 7);
  if (weeksCrossed > 0) {
    const settlements = game.actors.filter(a => a.type === "settlement");
    if (settlements.length) {
      const names = settlements.slice(0, 4).map(s => s.name).join(", ") + (settlements.length > 4 ? ` и ещё ${settlements.length - 4}` : "");
      const pKey = doneKey(`settleWeek_${nextDay}`);
      blocks.push(`<div class="vd-pulse-item">
        <div><b><i class="fa-solid fa-crown"></i> Неделя королевства (прошло нед.: ${weeksCrossed}):</b> поселения ждут расчёта недели — ${esc(names)}.</div>
        <div class="vd-chat-acts">
          <button type="button" class="vd-chat-btn" data-vedmak="pulseOpenCouncil">Совет правителя</button>
          ${settlements.length === 1
            ? `<button type="button" class="vd-chat-btn" data-vedmak="pulseOpenActor" data-actor="${esc(settlements[0].uuid)}">Открыть поселение</button>`
            : ""}
          <button type="button" class="vd-chat-btn" data-vedmak="pulseSettlementWeek" data-pulse-key="${esc(pKey)}">Прокрутить неделю (${settlements.length})</button>
        </div>
      </div>`);
    }
  }

  /* ---- 9. Просрочка дедлайнов контрактов и активных займов банка ---- */
  for (const c of contracts()) {
    if (c.status === "done" || c.status === "failed") continue;
    const dDays = Math.floor(Number(c.deadlineDays) || 0);
    if (dDays <= 0) continue;
    const deadlineAt = (Number(c.createdAt) || 0) + dDays * DAY_SEC;
    if (deadlineAt > prevTime && deadlineAt <= worldTime) {
      blocks.push(`<div class="vd-pulse-item">
        <div><b><i class="fa-solid fa-scroll"></i> Истёк срок заказа «${esc(c.title)}»:</b> дедлайн (${dDays} дн.) просрочен!</div>
        <div class="vd-chat-acts">
          <button type="button" class="vd-chat-btn" data-vedmak="pulseOpenContract" data-contract-id="${esc(c.id)}">Открыть заказ</button>
        </div>
      </div>`);
    }
  }

  if (ccEnabled("continentalBank") && dayChanged) {
    const accounts = bankLedger().accounts;
    const monthSec = 30 * DAY_SEC;
    for (const acc of accounts) {
      for (const loan of acc.loans ?? []) {
        const rem = (Number(loan.totalDue) || 0) - (Number(loan.paid) || 0);
        if (rem <= 0) continue;
        const dueAt = Number(loan.dueAt) || 0;
        const issuedAt = Number(loan.issuedAt) || 0;
        const explicitOverdue = dueAt > prevTime && dueAt <= worldTime;
        const monthlyCycle = issuedAt > 0 && worldTime > issuedAt
          && Math.floor((worldTime - issuedAt) / monthSec) > Math.floor(Math.max(0, prevTime - issuedAt) / monthSec);
        if (explicitOverdue || monthlyCycle) {
          const monthsElapsed = issuedAt > 0 ? Math.max(1, Math.floor((worldTime - issuedAt) / monthSec)) : 1;
          const curKey = loan.currency || "crowns";
          const curLabel = moneySetting().list?.[curKey]?.abbr ?? curKey;
          blocks.push(`<div class="vd-pulse-item">
            <div><b><i class="fa-solid fa-landmark"></i> Просрочка / срок займа (${esc(acc.number)}):</b> непогашенный остаток <b>${rem.toLocaleString("ru-RU")} ${esc(curLabel)}</b>${explicitOverdue ? " — срок возврата истёк!" : ` (займ открыт ${monthsElapsed} мес.)`}.</div>
            <div class="vd-chat-acts">
              <button type="button" class="vd-chat-btn" data-vedmak="pulseOpenBank">Открыть банк</button>
            </div>
          </div>`);
        }
      }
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

export const PULSE_CHAT_HANDLERS = {
  async pulseApplyRumor(msg, button) {
    if (!game.user.isGM) return refuse("Применять ПФ может только ведущий.");
    const rKey = doneKey(button.dataset.rumorId || button.dataset.pulseKey || "");
    if (isPulseDone(msg, button, rKey)) return;
    const res = await applyDiplomatRumor(button.dataset.rumorId);
    if (res) await markPulseDone(msg, button, "ПФ применено", rKey);
  },
  async pulseCancelRumor(msg, button) {
    if (!game.user.isGM) return refuse("Управлять слухами может только ведущий.");
    const rKey = doneKey(button.dataset.rumorId || button.dataset.pulseKey || "");
    if (isPulseDone(msg, button, rKey)) return;
    const res = await cancelDiplomatRumor(button.dataset.rumorId);
    if (res) await markPulseDone(msg, button, "Отменено", rKey);
  },
  async pulseBankInterest(msg, button) {
    if (!game.user.isGM) return refuse("Начислять проценты может только ведущий.");
    if (isPulseDone(msg, button, "pulseBankInterest")) return;
    const res = await accrueMonthlyBankInterest({ apply: true });
    if (res) await markPulseDone(msg, button, "Проценты начислены", "pulseBankInterest");
  },
  async pulseOpenBank() {
    game.vedmak?.bank?.open?.();
  },
  async pulseEstateUpkeep(msg, button) {
    if (!game.user.isGM) return refuse("Списывать содержание может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const est = await fromUuid(button.dataset.estate);
    if (!est) return;
    const res = await game.vedmak?.estate?.payMonthlyUpkeep?.(est);
    if (res && res.via !== "unpaid") await markPulseDone(msg, button, "Оплачено");
  },
  async pulseEstateHarvest(msg, button) {
    if (!game.user.isGM) return refuse("Запускать сбор урожая может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const est = await fromUuid(button.dataset.estate);
    if (!est) return;
    const res = await game.vedmak?.estate?.rollEstateHarvest?.(est);
    if (res) await markPulseDone(msg, button, "Урожай собран");
  },
  async pulseEstateEvent(msg, button) {
    if (!game.user.isGM) return refuse("Бросать событие владения может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const est = await fromUuid(button.dataset.estate);
    if (!est) return;
    const res = await game.vedmak?.estate?.rollEstateEvent?.(est);
    if (res) await markPulseDone(msg, button, "Событие брошено");
  },
  async pulseDeleteReminder(msg, button) {
    if (!game.user.isGM) return refuse("Удалять напоминания может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const res = await deleteCalendarReminder(button.dataset.reminderId);
    if (res !== false) await markPulseDone(msg, button, "Удалено");
  },
  async pulseOpenActor(_msg, button) {
    const doc = button.dataset.actor ? await fromUuid(button.dataset.actor) : null;
    doc?.sheet?.render(true);
  },
  async pulseClaimShopOrder(msg, button) {
    if (!game.user.isGM) return refuse("Выдавать заказы из уведомления может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const shop = button.dataset.shop ? await fromUuid(button.dataset.shop) : null;
    const orderId = button.dataset.orderId;
    if (!shop || !orderId) return;
    const res = await game.vedmak?.shop?.claimShopOrder?.(shop, orderId);
    if (res) await markPulseDone(msg, button, "Заказ выдан");
  },
  async pulseAddictionRoll(msg, button) {
    if (!game.user.isGM) return refuse("Запускать проверку из шёпота может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const actor = button.dataset.actor ? await fromUuid(button.dataset.actor) : null;
    const idx = Number(button.dataset.index);
    if (!actor || !Number.isFinite(idx)) return;
    const res = await actor.rollAddiction?.(idx);
    if (typeof res === "boolean") await markPulseDone(msg, button, "Проверено");
  },
  async pulseOpenCouncil() {
    game.vedmak?.council?.open?.();
  },
  async pulseSettlementWeek(msg, button) {
    if (!game.user.isGM) return refuse("Прокручивать неделю поселений может только ведущий.");
    if (isPulseDone(msg, button)) return;
    const towns = game.actors.filter(a => a.type === "settlement");
    if (!towns.length) return;
    const res = towns.length === 1
      ? await game.vedmak?.settlement?.askWeek?.(towns[0])
      : await game.vedmak?.settlement?.advanceAll?.(towns);
    if (res && res !== "cancel") await markPulseDone(msg, button, "Неделя прошла");
  },
  async pulseOpenContract(_msg, button) {
    const id = button.dataset.contractId;
    game.vedmak?.contracts?.open?.(id ? { contractId: id } : {});
  },
  async pulseOpenMystery(_msg, button) {
    const id = button.dataset.mysteryId;
    game.vedmak?.investigation?.open?.(id || null);
  }
};
