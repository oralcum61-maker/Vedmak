// Операции модуля #4 «Система недвижимости и владений»: оплата содержания (казна или счёт в Континентальном банке),
// сбор урожая, бросок событий владения (1d10 + РБ) и угроз усадьбы (1d6), восстановление руин,
// проверка «Зеркала желаний» (Сопр. магии СЛ 18) и быстрый каталог владений отряда.

import { esc, refuse, partyActors, serialByKey, postCard as utilPostCard } from "../util.mjs";
import { asGM, resolveActor, userOwnsAny, notifyUser } from "../core/sockets.mjs";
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

/** Оплатить ежемесячное содержание владения (из привязанного банковского счёта или личной казны дома). */
export async function payMonthlyUpkeep(estate, { source = "auto" } = {}) {
  if (!estate || estate.type !== "estate") return null;
  if (!estate.isOwner && !game.user.isGM) return refuse("Оплачивать содержание владения может его владелец или ведущий.");
  return asGM("estatePayUpkeep", { estateUuid: estate.uuid, source });
}

/**
 * Списать стоимость улучшения/постройки/события владения по цепочке:
 * 1) казна владения (`treasury.crowns`),
 * 2) привязанный банковский счёт (`upkeep.bankAccountId`, если включён Континентальный банк),
 * 3) при нехватке — понятный выбор доплаты с кошелька привязанного владельца или отказ с точным дефицитом.
 * При `free: true` (только ведущий) или `costCrowns <= 0` списание не выполняется.
 */
const estateChargeQueues = new Map();

export async function chargeEstateCost(actor, costCrowns, reason = "Расходы владения", { free = false } = {}) {
  if (!actor || actor.type !== "estate") return null;
  if (!actor.isOwner && !game.user?.isGM) return refuse("Нет прав на владение.");
  const cost = Math.max(0, Math.floor(Number(costCrowns) || 0));
  if ((free && game.user?.isGM) || cost <= 0) {
    return { paid: 0, via: "free" };
  }
  return serialByKey(estateChargeQueues, actor.uuid, () => runChargeEstateCost(actor, cost, reason));
}

async function runChargeEstateCost(actor, cost, reason) {
  const treasury = Math.max(0, Math.floor(Number(actor.system?.treasury?.crowns ?? 0)));
  if (treasury >= cost) {
    await actor.update({ "system.treasury.crowns": treasury - cost });
    ui.notifications?.info?.(`«${actor.name}»: списано ${cost.toLocaleString("ru-RU")} кр. из казны (${reason}).`);
    return { paid: cost, via: "treasury", remaining: treasury - cost };
  }

  const bankOn = ccEnabled("continentalBank");
  const bankId = actor.system?.upkeep?.bankAccountId || "";
  const bankAcc = (bankOn && bankId) ? bankLedger().accounts.find(a => a.id === bankId) : null;
  const canAccessBank = !!bankAcc && (
    game.user.isGM
    || (bankAcc.owners ?? bankAcc.ownerIds ?? []).some(id => (game.actors.get(id) ?? fromUuidSync(id))?.isOwner)
  );
  const bankCrowns = canAccessBank ? Math.max(0, Math.floor(Number(bankAcc?.balances?.crowns ?? 0))) : 0;

  if (canAccessBank && treasury + bankCrowns >= cost) {
    const fromBank = cost - treasury;
    if (treasury > 0) await actor.update({ "system.treasury.crowns": 0 });
    let paidBank = null;
    try {
      paidBank = await payEstateFromBank(bankId, fromBank, `${actor.name} — ${reason}`);
    } catch (err) {
      if (treasury > 0) await actor.update({ "system.treasury.crowns": treasury }).catch(() => {});
      throw err;
    }
    if (!paidBank) {
      if (treasury > 0) await actor.update({ "system.treasury.crowns": treasury }).catch(() => {});
      return null;
    }
    ui.notifications?.info?.(
      `«${actor.name}»: оплачено ${cost.toLocaleString("ru-RU")} кр. `
      + `(${treasury > 0 ? `казна ${treasury} + банк ${fromBank}` : "банковский счёт"} · ${reason}).`
    );
    return { paid: cost, via: treasury > 0 ? "treasury+bank" : "bank", fromTreasury: treasury, fromBank };
  }

  const covered = treasury + bankCrowns;
  const deficit = Math.max(1, cost - covered);

  // Кандидаты на доплату: сначала привязанные владельцы, если их нет — доступные герои партии
  const linkedOwners = [...new Set((actor.system?.owners ?? []).filter(Boolean))]
    .map(u => fromUuidSync(u))
    .filter(a => a?.documentName === "Actor" && a.type === "character" && (game.user.isGM || a.isOwner));
  const candidates = linkedOwners.length
    ? linkedOwners
    : partyActors().filter(a => game.user.isGM || a.isOwner);

  const eligible = candidates.filter(a => Math.max(0, Math.floor(Number(a.system?.money?.crowns ?? 0))) >= deficit);
  if (!eligible.length) {
    const srcParts = [`казна: ${treasury} кр.`];
    if (canAccessBank) srcParts.push(`банк: ${bankCrowns} кр.`);
    const ownerHint = candidates.length
      ? ` Кошельки: ${candidates.map(a => `${a.name} — ${Math.floor(Number(a.system?.money?.crowns ?? 0))} кр.`).join(", ")}.`
      : " Привяжите владельца к владению или пополните казну.";
    ui.notifications?.warn?.(
      `«${actor.name}»: не хватает ${deficit.toLocaleString("ru-RU")} кр. на «${reason}» `
      + `(нужно ${cost.toLocaleString("ru-RU")} кр.; ${srcParts.join(", ")}).${ownerHint}`
    );
    return null;
  }

  const optsHtml = candidates.map(a => {
    const cr = Math.max(0, Math.floor(Number(a.system?.money?.crowns ?? 0)));
    const ok = cr >= deficit;
    return `<option value="${esc(a.uuid)}"${ok ? "" : " disabled"}>${esc(a.name)} (${cr.toLocaleString("ru-RU")} кр.${ok ? "" : " — не хватает"})</option>`;
  }).join("");

  const picked = await DialogV2.wait({
    window: { title: `Оплата: ${reason}`, icon: "fa-solid fa-coins" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 460 },
    content: `<div class="vedmak-roll-dialog">
      <p>В казне владения «${esc(actor.name)}» недостаточно крон для «<b>${esc(reason)}</b>».</p>
      <p class="hint">
        Стоимость: <b>${cost.toLocaleString("ru-RU")} кр.</b> ·
        Казна: <b>${treasury.toLocaleString("ru-RU")} кр.</b>${canAccessBank ? ` · Банк: <b>${bankCrowns.toLocaleString("ru-RU")} кр.</b>` : ""} ·
        Не хватает: <b>${deficit.toLocaleString("ru-RU")} кр.</b>
      </p>
      <div class="form-group">
        <label>Списать с кошелька ${linkedOwners.length ? "владельца" : "героя"}</label>
        <select name="payerUuid">${optsHtml}</select>
      </div>
      ${covered > 0 ? `<label class="vd-cb-chk"><input type="checkbox" name="combine" checked> Использовать средства владения (${covered.toLocaleString("ru-RU")} кр.), с кошелька доплатить ${deficit.toLocaleString("ru-RU")} кр.</label>` : ""}
    </div>`,
    buttons: [
      {
        action: "pay",
        label: "Оплатить",
        default: true,
        callback: (_e, btn) => ({
          payerUuid: btn.form.elements.payerUuid?.value || "",
          combine: covered > 0 ? !!btn.form.elements.combine?.checked : false
        })
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!picked || picked === "cancel" || !picked.payerUuid) return null;

  const payer = fromUuidSync(picked.payerUuid);
  if (!payer || payer.type !== "character" || (!game.user.isGM && !payer.isOwner)) {
    return refuse("Нет прав на списание крон у выбранного персонажа.");
  }
  const curTreasury = Math.max(0, Math.floor(Number(actor.system?.treasury?.crowns ?? 0)));
  const useCombine = Boolean(picked.combine) && covered > 0;
  const fromTreasury = useCombine ? Math.min(curTreasury, treasury) : 0;
  const fromBank = useCombine ? bankCrowns : 0;
  const fromOwner = useCombine ? Math.max(0, cost - fromTreasury - fromBank) : cost;
  const payerCrowns = Math.max(0, Math.floor(Number(payer.system?.money?.crowns ?? 0)));
  if (payerCrowns < fromOwner) {
    ui.notifications?.warn?.(`У «${payer.name}» не хватает ${(fromOwner - payerCrowns).toLocaleString("ru-RU")} кр. (${payerCrowns} из ${fromOwner} кр.).`);
    return null;
  }

  let treasuryDeducted = false;
  let ownerDeducted = false;
  try {
    if (fromTreasury > 0) {
      await actor.update({ "system.treasury.crowns": curTreasury - fromTreasury });
      treasuryDeducted = true;
    }
    if (fromOwner > 0) {
      await payer.update({ "system.money.crowns": payerCrowns - fromOwner });
      ownerDeducted = true;
    }
    if (fromBank > 0) {
      const bRes = await payEstateFromBank(bankId, fromBank, `${actor.name} — ${reason}`);
      if (!bRes) {
        if (ownerDeducted) await payer.update({ "system.money.crowns": payerCrowns }).catch(() => {});
        if (treasuryDeducted) await actor.update({ "system.treasury.crowns": curTreasury }).catch(() => {});
        return null;
      }
    }
  } catch (err) {
    if (ownerDeducted) await payer.update({ "system.money.crowns": payerCrowns }).catch(() => {});
    if (treasuryDeducted) await actor.update({ "system.treasury.crowns": curTreasury }).catch(() => {});
    throw err;
  }

  const breakdown = [
    fromTreasury > 0 ? `казна ${fromTreasury}` : "",
    fromBank > 0 ? `банк ${fromBank}` : "",
    `${payer.name} ${fromOwner}`
  ].filter(Boolean).join(" + ");
  ui.notifications?.info?.(`«${actor.name}»: оплачено ${cost.toLocaleString("ru-RU")} кр. (${breakdown} · ${reason}).`);
  return { paid: cost, via: useCombine ? "mixed+owner" : "owner", payerUuid: payer.uuid, payerName: payer.name, fromTreasury, fromBank, fromOwner };
}

/** Добавить или сложить предмет урожая на общем складе владения. */
async function addEstateStorageItem(estate, { name, type = "gear", img, quantity = 1, system = {} }) {
  const qty = Math.max(0, Math.floor(Number(quantity) || 0));
  if (!qty) return null;
  const existing = estate.items.find(i => i.type === type && i.name === name && (i.flags?.vedmak?.compartment || "general") === "general");
  if (existing) {
    const nextQty = (Number(existing.system?.quantity) || 0) + qty;
    await existing.update({ "system.quantity": nextQty });
    return { name, quantity: qty, total: nextQty };
  }
  await estate.createEmbeddedDocuments("Item", [{
    name,
    type,
    img,
    system: { ...system, quantity: qty },
    flags: { vedmak: { compartment: "general" } }
  }]);
  return { name, quantity: qty, total: qty };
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

  // Реальное зачисление собранного урожая на склад поместья и выручки в казну
  const addedItems = [];
  let crownsEarned = 0;
  if (stdYield > 0 || rareYield > 0 || ghBonus > 0) {
    if (mode === "food") {
      if (stdYield > 0) {
        const res = await addEstateStorageItem(estate, {
          name: "Провизия (урожай)",
          type: "gear",
          img: "icons/consumables/grains/bread-loaf-boule-rustic-brown.webp",
          quantity: stdYield,
          system: { category: "food", weight: 0.5, cost: 5, description: "<p>Запасы продовольствия с собственной усадьбы.</p>" }
        });
        if (res) addedItems.push(res);
      }
      crownsEarned = stdYield * 5 + rareYield * 30;
    } else if (mode === "reagents") {
      if (stdYield > 0) {
        const res = await addEstateStorageItem(estate, {
          name: "Целебные травы (урожай)",
          type: "component",
          img: "icons/consumables/plants/herb-tied-bundle-green.webp",
          quantity: stdYield,
          system: { group: "alchemy", weight: 0.1, cost: 10, description: "<p>Травы и коренья, собранные на угодьях владения.</p>" }
        });
        if (res) addedItems.push(res);
      }
      if (rareYield > 0) {
        const res = await addEstateStorageItem(estate, {
          name: "Редкие реагенты (урожай)",
          type: "component",
          img: "icons/consumables/plants/aloe-succulent-green-purple.webp",
          quantity: rareYield,
          system: { group: "alchemy", weight: 0.1, cost: 30, description: "<p>Отборные редкие травы и алхимические реагенты с усадьбы.</p>" }
        });
        if (res) addedItems.push(res);
      }
      crownsEarned = rareYield * 20;
    } else {
      const foodQty = Math.ceil(stdYield / 2);
      const herbQty = Math.floor(stdYield / 2);
      if (foodQty > 0) {
        const res = await addEstateStorageItem(estate, {
          name: "Провизия (урожай)",
          type: "gear",
          img: "icons/consumables/grains/bread-loaf-boule-rustic-brown.webp",
          quantity: foodQty,
          system: { category: "food", weight: 0.5, cost: 5, description: "<p>Запасы продовольствия с собственной усадьбы.</p>" }
        });
        if (res) addedItems.push(res);
      }
      if (herbQty > 0) {
        const res = await addEstateStorageItem(estate, {
          name: "Целебные травы (урожай)",
          type: "component",
          img: "icons/consumables/plants/herb-tied-bundle-green.webp",
          quantity: herbQty,
          system: { group: "alchemy", weight: 0.1, cost: 10, description: "<p>Травы и коренья, собранные на угодьях владения.</p>" }
        });
        if (res) addedItems.push(res);
      }
      if (rareYield > 0) {
        const res = await addEstateStorageItem(estate, {
          name: "Редкие реагенты (урожай)",
          type: "component",
          img: "icons/consumables/plants/aloe-succulent-green-purple.webp",
          quantity: rareYield,
          system: { group: "alchemy", weight: 0.1, cost: 30, description: "<p>Отборные редкие травы и алхимические реагенты с усадьбы.</p>" }
        });
        if (res) addedItems.push(res);
      }
      crownsEarned = foodQty * 5 + rareYield * 25;
    }
    if (ghBonus > 0) {
      const res = await addEstateStorageItem(estate, {
        name: "Высшая субстанция (Оранжерея)",
        type: "component",
        img: "icons/consumables/potions/flask-corked-yellow-glow.webp",
        quantity: ghBonus,
        system: { group: "alchemy", weight: 0.1, cost: 50, description: "<p>Выращено в Оранжерее алхимика.</p>" }
      });
      if (res) addedItems.push(res);
    }
  }

  const creditParts = [];
  if (addedItems.length) creditParts.push(`склад: ${addedItems.map(i => `${i.name} ×${i.quantity}`).join(", ")}`);
  if (crownsEarned > 0) creditParts.push(`казна: +${crownsEarned.toLocaleString("ru-RU")} кр.`);

  const resultText = `${tier.label} (итог ${total}): ${stdYield ? `${stdYield} ед. урожая` : "неурожай"}${rareYield ? ` + ${rareYield} редк.` : ""}${ghBonus ? ` + ${ghBonus} высш. субстанций (Оранжерея)` : ""}${creditParts.length ? ` · зачислено (${creditParts.join("; ")})` : ""}`;
  const patch = { "system.harvest.nextAt": nextAt, "system.harvest.lastResult": resultText };
  if (crownsEarned > 0) {
    patch["system.treasury.crowns"] = Math.max(0, Math.floor(Number(estate.system?.treasury?.crowns ?? 0))) + crownsEarned;
  }
  await estate.update(patch);

  await utilPostCard(estate, `Сбор урожая: ${estate.name}`,
    `<p>Проверка хозяйства (база ${base} + d10 ${roll.fumble ? `−${roll.fumbleValue}` : roll.rollValue} = <b>${total}</b>): <b>${esc(tier.label)}</b>.</p>`
    + `<p>${esc(resultText)}</p>`
    + (creditParts.length ? `<p><b>Зачислено в хозяйство:</b> ${esc(creditParts.join(" · "))}.</p>` : ""),
    { icon: "fa-solid fa-wheat-awn" });
  return { total, tier, stdYield, rareYield, ghBonus, crownsEarned, addedItems };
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
  if (actor && !actor.isOwner && !game.user?.isGM) {
    return refuse(`Нет прав на персонажа «${actor.name}» для проверки «Зеркала желаний».`);
  }
  const allParty = partyActors();
  const party = game.user?.isGM ? allParty : allParty.filter(a => a.isOwner);
  let hero = actor ?? party[0] ?? null;
  if (!actor && party.length > 1) {
    const id = await DialogV2.prompt({
      classes: ["vedmak", "vedmak-dialog"],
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
  if (!hero.isOwner && !game.user?.isGM) {
    return refuse(`Нет прав на персонажа «${hero.name}» для проверки «Зеркала желаний».`);
  }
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
