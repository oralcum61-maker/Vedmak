// Операции модуля #4 «Система недвижимости и владений»: оплата содержания (казна или счёт в Континентальном банке),
// сбор урожая, бросок событий владения (1d10 + РБ) и угроз усадьбы (1d6), восстановление руин,
// проверка «Зеркала желаний» (Сопр. магии СЛ 18) и быстрый каталог владений отряда.

import { esc, refuse, partyActors, postCard as utilPostCard } from "../util.mjs";
import { asGM, registerGMHandler, resolveActor, userOwnsAny, notifyUser } from "../core/sockets.mjs";
import { rollD10 } from "../dice/check.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import {
  ESTATE_TIERS, ROMAN_RANK, ESTATE_HARVEST_TIERS, ESTATE_EVENTS, RURAL_THREATS
} from "../config/estate.mjs";
import { bankLedger, payEstateFromBank } from "./banking.mjs";

const { DialogV2 } = foundry.applications.api;

/** Атомарная оплата содержания на ведущем (банк → казна → счётчик упадка, без двойного списания). */
export async function execPayMonthlyUpkeep({ estateUuid, source = "auto" }, userId) {
  const user = game.users.get(userId);
  const estate = resolveActor(estateUuid);
  if (!user || !estate || estate.type !== "estate") return null;
  if (!userOwnsAny(userId, estate)) {
    notifyUser(userId, "Оплачивать содержание владения может его владелец или ведущий.", "warn");
    return null;
  }

  const cost = Number(estate.system?.derived?.monthlyUpkeep ?? 0);
  const now = game.time?.worldTime ?? 0;

  if (cost <= 0) {
    await estate.update({ "system.upkeep.unpaidMonths": 0, "system.upkeep.lastPaidAt": now });
    return { paid: 0, via: "free" };
  }

  const bankId = estate.system?.upkeep?.bankAccountId || "";
  const canUseBank = ccEnabled("continentalBank") && !!bankId && (source === "auto" || source === "bank");
  if (canUseBank) {
    const res = await payEstateFromBank(bankId, cost, estate.name, { onBehalfOfUserId: userId });
    if (res) {
      await estate.update({ "system.upkeep.unpaidMonths": 0, "system.upkeep.lastPaidAt": now });
      await utilPostCard(estate, `Содержание оплачено: ${estate.name}`,
        `<p>С привязанного банковского счёта списано <b>${cost} кр.</b> (содержание + жалование персонала). Статус упадка сброшен.</p>`,
        { icon: "fa-solid fa-landmark" });
      return { paid: cost, via: "bank" };
    }
    if (source === "bank") return null;
  }

  const treasuryCrowns = Number(estate.system?.treasury?.crowns ?? 0);
  if (treasuryCrowns >= cost) {
    await estate.update({
      "system.treasury.crowns": treasuryCrowns - cost,
      "system.upkeep.unpaidMonths": 0,
      "system.upkeep.lastPaidAt": now
    });
    await utilPostCard(estate, `Содержание оплачено: ${estate.name}`,
      `<p>Из казны владения списано <b>${cost} кр.</b> (остаток: ${treasuryCrowns - cost} кр.).</p>`,
      { icon: "fa-solid fa-house-chimney" });
    return { paid: cost, via: "treasury" };
  }

  // Не хватило — увеличиваем счётчик неоплаченных месяцев (при >= 3 наступает Упадок!)
  const unpaid = (Number(estate.system?.upkeep?.unpaidMonths) || 0) + 1;
  await estate.update({ "system.upkeep.unpaidMonths": unpaid });
  notifyUser(userId, `«${estate.name}»: недостаточно средств (${treasuryCrowns} из ${cost} кр.). Неоплаченных месяцев: ${unpaid}${unpaid >= 3 ? " — ВЛАДЕНИЕ В УПАДКЕ (−2 ко всем проверкам)!" : ""}.`, "warn");
  return { paid: 0, via: "unpaid", unpaidMonths: unpaid };
}

registerGMHandler("estatePayUpkeep", execPayMonthlyUpkeep, {
  serialKey: ({ estateUuid }) => estateUuid || "estateUpkeep"
});

/** Оплатить ежемесячное содержание владения (из привязанного банковского счёта или личной казны дома). */
export async function payMonthlyUpkeep(estate, { source = "auto" } = {}) {
  if (!estate || estate.type !== "estate") return null;
  if (!estate.isOwner && !game.user.isGM) return refuse("Оплачивать содержание владения может его владелец или ведущий.");
  return asGM("estatePayUpkeep", { estateUuid: estate.uuid, source });
}

/** Сбор урожая сельской усадьбы (Управляющий: база 14 + батраки до +5 + Махакамское орошение +2). */
export async function rollEstateHarvest(estate) {
  if (!estate || estate.type !== "estate") return null;
  if (!estate.isOwner && !game.user.isGM) return refuse("Собирать урожай владения может его владелец или ведущий.");
  const d = estate.system?.derived ?? {};
  const hasSteward = (estate.system?.staff ?? []).some(s => s.role === "steward");
  const base = (hasSteward ? 14 : 10) + (d.harvestBonus ?? 0) - (d.inDecay ? 2 : 0);
  const roll = await rollD10();
  const total = roll.fumble ? Math.max(0, base - roll.fumbleValue) : base + roll.rollValue;
  const hasIrrigation = (estate.system?.fortifications ?? []).some(f => f.status === "built" && f.key === "mahakamIrrigation");
  let tier = ESTATE_HARVEST_TIERS.find(t => total >= t.dc) ?? ESTATE_HARVEST_TIERS.at(-1);
  if (tier.dc === 0 && hasIrrigation) {
    tier = ESTATE_HARVEST_TIERS.find(t => t.dc === 10) ?? tier;
  }

  let stdYield = 0;
  let rareYield = 0;
  if (tier.formula) stdYield = (await new Roll(tier.formula).evaluate()).total;
  if (tier.rare) rareYield = (await new Roll(tier.rare).evaluate()).total;
  const ghBonus = d.hasAlchemistGreenhouse ? (await new Roll("1d4").evaluate()).total : 0;

  const mode = estate.system?.harvest?.mode || "food";
  const periodDays = mode === "reagents" ? 30 : 90;
  const nextAt = (game.time?.worldTime ?? 0) + periodDays * 86400;
  const resultText = `${tier.label} (итог ${total}): ${stdYield ? `${stdYield} ед. урожая` : "неурожай"}${rareYield ? ` + ${rareYield} редк.` : ""}${ghBonus ? ` + ${ghBonus} высш. субстанций (Оранжерея)` : ""}`;
  await estate.update({ "system.harvest.nextAt": nextAt, "system.harvest.lastResult": resultText });

  await utilPostCard(estate, `Сбор урожая: ${estate.name}`,
    `<p>Проверка хозяйства (база ${base} + d10 ${roll.fumble ? `−${roll.fumbleValue}` : roll.rollValue} = <b>${total}</b>): <b>${esc(tier.label)}</b>.</p>`
    + `<p>${esc(resultText)}</p>`,
    { icon: "fa-solid fa-wheat-awn" });
  return { total, tier, stdYield, rareYield, ghBonus };
}

/** Бросок события владения (1d10 + РБ) + автоматический бросок Угрозы усадьбы (1d6 при 1–3 для сельских). */
export async function rollEstateEvent(estate) {
  if (!estate || estate.type !== "estate") return null;
  if (!estate.isOwner && !game.user.isGM) return refuse("Бросать события владения может его владелец или ведущий.");
  const sr = Number(estate.system?.derived?.sr ?? 0);
  const r = await new Roll("1d10").evaluate();
  const modified = r.total + sr;
  const ev = ESTATE_EVENTS.find(e => modified <= e.max) ?? ESTATE_EVENTS.at(-1);
  let rural = null;
  if (estate.system?.isRural && ev.ruralThreat) {
    const r6 = await new Roll("1d6").evaluate();
    rural = RURAL_THREATS.find(t => t.roll === r6.total) ?? RURAL_THREATS[0];
  }

  const lines = [
    `<p>Бросок 1d10 (${r.total}) + РБ (${sr}) = <b>${modified}</b> → <b>${esc(ev.title)}</b></p>`,
    `<p>${esc(ev.text)}</p>`
  ];
  if (rural) {
    lines.push(`<p><b>Угроза сельской усадьбы (1d6 = ${rural.roll}): ${esc(rural.title)}</b> — ${esc(rural.text)}</p>`);
  }
  await utilPostCard(estate, `Событие владения: ${estate.name}`, lines.join(""), { icon: "fa-solid fa-scroll" });
  return { raw: r.total, sr, modified, event: ev, rural };
}

/** Проверка проклятого «Зеркала желаний» (Сопр. магии СЛ 18 от зависимости). */
export async function rollCursedMirror(estate, actor = null) {
  const party = partyActors();
  let hero = actor ?? party[0] ?? null;
  if (!actor && party.length > 1) {
    const id = await DialogV2.prompt({
      window: { title: "Зеркало желаний (Сопр. магии СЛ 18)", icon: "fa-solid fa-eye" },
      content: `<p class="hint">Смотрящий в «Зеркало желаний» проходит <b>Сопротивление магии СЛ 18</b> или впадает в зависимость от видений.</p>
        <div class="form-group"><label>Кто заглянул в зеркало</label><select name="actorId">${party.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}</select></div>`,
      ok: { label: "Бросить СЛ 18", callback: (e, btn) => btn.form.elements.actorId.value },
      rejectClose: false
    });
    if (!id) return null;
    hero = game.actors.get(id);
  }
  if (!hero) return refuse("Нет персонажа для проверки «Зеркала желаний».");
  const res = await hero.rollSkill("resistMagic", { dc: 18, subtitle: `Зеркало желаний (${estate?.name ?? "владение"}) — СЛ 18` });
  if (!res) return null;
  await utilPostCard(hero, "Зеркало желаний",
    `<p>${esc(hero.name)}: Сопротивление магии <b>${res.total}</b> против СЛ 18 → <b>${res.success ? "Отвёл взгляд вовремя!" : "ЗАВИСИМОСТЬ! Героя неудержимо тянет обратно к зеркалу!"}</b></p>`,
    { icon: "fa-solid fa-eye" });
  return res;
}

/** Быстрый каталог владений партии (открывается кнопкой «Владения» в GmScreen). */
export async function openEstateDirectory() {
  const estates = game.actors.filter(a => a.type === "estate" && a.testUserPermission(game.user, "OBSERVER"));
  const rows = estates.map(e => {
    const d = e.system?.derived ?? {};
    return `<div class="vd-est-dir-row" data-uuid="${esc(e.uuid)}">
      <img src="${esc(e.img)}" alt="">
      <div class="vd-est-dir-info">
        <b>${esc(e.name)}</b>
        <small>${esc(d.tierCfg?.label ?? "")} (Ранг ${ROMAN_RANK[d.rank ?? 1]}) · РБ ${d.sr ?? 0} · ОИ ${d.renownTotal ?? 0} · ${d.monthlyUpkeep ?? 0} кр./мес.</small>
      </div>
      <button type="button" class="go-btn steel" data-open-est="${esc(e.uuid)}">Открыть</button>
    </div>`;
  }).join("");

  await DialogV2.wait({
    window: { title: "Владения отряда", icon: "fa-solid fa-house-chimney" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 560 },
    content: `<div class="vd-est-dir">${rows || `<p class="hint">У отряда пока нет владений. Создайте первое владение кнопкой ниже!</p>`}</div>`,
    render: (ev, dialog) => {
      dialog.element.addEventListener("click", async e => {
        const btn = e.target.closest("[data-open-est]");
        if (!btn) return;
        const doc = await fromUuid(btn.dataset.openEst);
        doc?.sheet?.render(true);
        dialog.close();
      });
    },
    buttons: [
      ...(game.user.isGM ? [{
        action: "create", label: "+ Новое владение", default: true,
        callback: async () => {
          const created = await Actor.create({
            name: "Новое владение отряда",
            type: "estate",
            img: "icons/environment/settlement/castle-tan.webp"
          });
          created?.sheet?.render(true);
        }
      }] : []),
      { action: "close", label: "Закрыть" }
    ],
    rejectClose: false
  });
}

export { bankLedger };
