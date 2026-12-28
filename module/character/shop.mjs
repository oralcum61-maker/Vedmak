// Умная лавка и заказы ремесленникам (PLAN 4.289):
//  - Автонаполнение ассортимента по профилю торговца (кузнец, бронник, алхимик, корчмарь, купец, чародей, конюх)
//    и размеру поселения с учётом доступности (availability);
//  - Диалог «Продать из сумки» для игроков и ведущего;
//  - Заказы на починку повреждённого оружия/брони и ковку/варку по чертежу с таймером календаря `vedmak`
//    и безопасной выдачей через сокет ведущего.

import { asGM, notifyUser, findRecentMessage, verifiedCheckTotal } from "../core/sockets.mjs";
import { SHOP_PROFILES, SETTLEMENT_SIZES, defaultLootImg } from "../data/actor/loot.mjs";
import {
  STACKABLE, qtyOf, hasQty, effectiveMarkup, buybackUnitPrice, buybackPriceFor, conditionFactor, crownsLabel,
  chooseHero, sellToShop, sellBatchToShop, planSpendWithConversion, spendWithConversion,
  serialByStorage, activeVisitHaggle, currentWorldDay, shopRefusalReason, isValidHaggleRoll
} from "./storage.mjs";
import { rollD10 } from "../dice/check.mjs";
import { giveItems } from "../crafting/craft.mjs";
import { compareRu, esc, normName, postCard, refuse } from "../util.mjs";
import { playSound } from "../fx/sounds.mjs";
import { ccEnabled, isContrabandItem } from "../config/campaign-chronicles.mjs";
import { scanPartyContraband } from "../campaign/wanted.mjs";
import { isCompendiumDocAllowed } from "../core/homebrews.mjs";
import { voOpt, VO_HAGGLE_SETTLEMENTS, voHaggleSalePct } from "../config/verbal-overhaul.mjs";

const { DialogV2 } = foundry.applications.api;
const HOUR_SEC = 3600;
const CONSUMED_HAGGLE_CHECKS = new Set();

function computeVisitHaggle(margin) {
  if (margin >= 6) return { markupDelta: -20, buybackDelta: 15, note: `успех (+${margin}): цены −20%, выкуп +15%` };
  if (margin >= 3) return { markupDelta: -15, buybackDelta: 10, note: `успех (+${margin}): цены −15%, выкуп +10%` };
  if (margin >= 1) return { markupDelta: -10, buybackDelta: 5, note: `успех (+${margin}): цены −10%, выкуп +5%` };
  if (margin <= -5) return { markupDelta: 15, buybackDelta: -10, note: `провал (${margin}): цены +15%, выкуп −10%` };
  return { markupDelta: 0, buybackDelta: 0, note: "лавочник не уступил в цене" };
}

/** Подобрать часы изготовления из текстового поля рецепта («9 часов», «2 дня», «30 мин»). */
export function parseCraftHours(timeText) {
  const s = String(timeText ?? "").toLowerCase();
  const mDay = s.match(/(\d+(?:[.,]\d+)?)\s*(?:дн|ден|сут)/);
  if (mDay) return Math.max(1, Math.round(Number(mDay[1].replace(",", ".")) * 24));
  const mHour = s.match(/(\d+(?:[.,]\d+)?)\s*час/);
  if (mHour) return Math.max(1, Math.round(Number(mHour[1].replace(",", "."))));
  const mMin = s.match(/(\d+)\s*мин/);
  if (mMin) return Math.max(1, Math.ceil(Number(mMin[1]) / 60));
  return 6;
}

/** Проверить, повреждён ли предмет (оружие, щит или броня), и посчитать долю износа + стоимость починки. */
export function repairQuote(storage, item, hero = null) {
  const s = item?.system;
  if (!s) return null;
  let lost = 0, max = 0;
  if ((item.type === "weapon" || s.isShield) && s.reliability?.max > 0) {
    max = s.reliability.max;
    lost = Math.max(0, max - (s.reliability.value ?? max));
  } else if (item.type === "armor" && s.sp) {
    for (const loc of Object.values(s.sp)) {
      if ((loc?.max ?? 0) > 0) {
        max += loc.max;
        lost += Math.max(0, loc.max - (loc.value ?? loc.max));
      }
    }
  }
  if (lost <= 0 || max <= 0) return null;
  const ratio = lost / max;
  const baseCost = Math.max(20, Number(s.cost) || 50);
  const rawPrice = Math.min(baseCost * 0.5, Math.max(5, Math.round(baseCost * ratio * 0.45)));
  const price = Math.max(5, Math.ceil(rawPrice * effectiveMarkup(storage, hero) / 100));
  const hours = Math.max(2, Math.min(12, Math.ceil(lost * 0.5) + 1));
  return { lost, max, price, hours };
}

/** Подходит ли предмет компендиума профилю лавки. */
function matchesProfile(profile, packKey, doc) {
  const s = doc.system ?? {};
  const cat = String(s.category ?? "").toLowerCase();
  const kind = String(s.kind ?? "").toLowerCase();
  const nm = normName(doc.name);
  if (profile === "innkeeper") {
    if (packKey === "alchemy") return ["preparation", "other"].includes(kind) || /чай|суп|отвар/.test(nm);
    return ["food", "drink", "service", "general", "clothing", "container"].includes(cat) || /паёк|вино|пиво|хлеб|вода|ночлег|комнат|факел/.test(nm);
  }
  if (profile === "stable") {
    return ["mount", "vehicle", "tack"].includes(cat) || /лошад|конь|мул|седл|повозк|телег|упряж|подков|перемёт/.test(nm);
  }
  if (profile === "blacksmith") {
    if (packKey === "recipes") return s.kind === "blueprint" && ["weapons", "enhancements"].includes(s.category);
    if (packKey === "enhancements") return ["weapon", "rune", "crossbow"].includes(kind);
    if (packKey === "components") return ["materials", "ingots", "hides"].includes(s.group) || /желез|стал|дерев|кож|угол/.test(nm);
    return packKey === "weapons";
  }
  if (profile === "armorer") {
    if (packKey === "recipes") return s.kind === "blueprint" && ["armor", "enhancements"].includes(s.category);
    if (packKey === "enhancements") return ["armor", "glyph"].includes(kind);
    if (packKey === "components") return ["materials", "ingots", "hides"].includes(s.group) || /кож|ткан|желез|стал|нитки/.test(nm);
    return packKey === "armor";
  }
  if (profile === "alchemist") {
    if (packKey === "recipes") return s.kind === "formula";
    return packKey === "alchemy" || packKey === "components";
  }
  if (profile === "arcane") {
    if (packKey === "enhancements") return ["rune", "glyph", "runeword", "glyphword"].includes(kind);
    if (packKey === "recipes") return s.kind === "formula" || /маг|рун|глиф/.test(nm);
    return packKey === "alchemy" || packKey === "components";
  }
  if (profile === "fence") {
    if (isContrabandItem(doc)) return true;
    return packKey === "alchemy" && (kind === "poison" || /фисштех|яд|хлороформ/.test(nm));
  }
  return true;
}

/**
 * Автоматически наполнить лавку по профилю торговца и размеру поселения (только ведущий).
 */
export async function stockShop(storage, { profile = null, size = null, replace = true } = {}) {
  if (!game.user.isGM) return refuse("Наполнять лавку товаром может только ведущий.");
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;

  const profKey = profile ?? storage.system.shopProfile ?? "merchant";
  const sizeKey = size ?? storage.system.settlementSize ?? "town";
  const profCfg = SHOP_PROFILES[profKey] ?? SHOP_PROFILES.merchant;
  const sizeCfg = SETTLEMENT_SIZES[sizeKey] ?? SETTLEMENT_SIZES.town;
  const allowAvail = new Set(sizeCfg.avail);

  const pool = [];
  for (const packKey of profCfg.packs) {
    const pack = game.packs.get(`vedmak.${packKey}`);
    if (!pack) continue;
    const docs = await pack.getDocuments();
    for (const d of docs) {
      if (!isCompendiumDocAllowed(d, { filterReplaced: true })) continue;
      const s = d.system ?? {};
      const cost = Number(s.cost) || 0;
      if (cost <= 0) continue;
      if (s.relic) continue;
      if (s.availability && !allowAvail.has(s.availability)) continue;
      if (!matchesProfile(profKey, packKey, d)) continue;
      pool.push(d);
    }
  }

  // Перемешиваем по Фишеру-Йейтсу и отбираем sizeCfg.lots уникальных лотов
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, sizeCfg.lots);
  if (!picked.length) {
    ui.notifications.warn("Не нашлось подходящих предметов в компендиумах для этого профиля лавки.");
    return [];
  }

  if (replace && storage.items.size) {
    await storage.deleteEmbeddedDocuments("Item", storage.items.map(i => i.id));
  }

  const toCreate = picked.map(d => {
    const data = d.toObject();
    delete data._id;
    if ("equipped" in (data.system ?? {})) data.system.equipped = false;
    if ("stored" in (data.system ?? {})) data.system.stored = false;
    if (STACKABLE.includes(data.type)) {
      const avail = data.system?.availability ?? "common";
      data.system.quantity = avail === "everywhere" ? 3 + Math.floor(Math.random() * 5)
        : avail === "common" ? 2 + Math.floor(Math.random() * 3)
        : 1 + Math.floor(Math.random() * 2);
    }
    return data;
  });

  await storage.createEmbeddedDocuments("Item", toCreate);
  const upd = { "system.shopProfile": profKey, "system.settlementSize": sizeKey };
  if (replace || (storage.system.money?.crowns ?? 0) <= 0) {
    upd["system.money.crowns"] = sizeCfg.crowns;
  }
  await storage.update(upd);
  ui.notifications.info(`Лавка «${storage.name}» наполнена (${toCreate.length} позиций, профиль «${profCfg.label}»).`);
  return toCreate;
}

/** Открыть окно «Продать из сумки» (удобно игрокам без перетаскивания). */
export async function openSellDialog(storage, hero = null) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  hero ??= await chooseHero(storage);
  if (!hero) return null;
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return ui.notifications.warn(refusal);
  }
  const sellable = hero.items
    .filter(i => !i.system?.equipped && !i.system?.applied && !i.system?.tattoo?.applied && (i.system?.cost ?? 0) > 0
      && ["weapon", "armor", "gear", "alchemical", "component", "recipe", "enhancement"].includes(i.type))
    .sort((a, b) => compareRu(a.name, b.name));
  if (!sellable.length) {
    ui.notifications.info(`У «${hero.name}» нет свободных предметов на продажу (надетое сначала снимите).`);
    return null;
  }
  const opts = sellable.map(i => {
    const q = qtyOf(i);
    const price = crownsLabel(buybackUnitPrice(storage, i, hero));
    const tag = isContrabandItem(i) ? " [Контрабанда]" : "";
    return `<option value="${esc(i.id)}">${esc(i.name)}${tag}${q > 1 ? ` (×${q})` : ""} — ~${price}/шт.</option>`;
  }).join("");
  const itemId = await DialogV2.prompt({
    classes: ["vedmak", "vedmak-dialog"],
    window: { title: `Продать в лавку «${storage.name}»`, icon: "fa-solid fa-coins" },
    content: `<div class="form-group"><label>Что продаёт ${esc(hero.name)}</label><select name="itemId">${opts}</select></div>`,
    ok: { label: "Далее…", callback: (e, btn) => btn.form.elements.itemId.value },
    rejectClose: false
  });
  if (!itemId) return null;
  const item = hero.items.get(itemId);
  const res = item ? await sellToShop(storage, item) : null;
  if (res) playSound("ui-coin");
  return res;
}

/** Определить, относится ли предмет к трофеям, ценностям на сбыт или хламу. */
function isTrophyOrJunkItem(item) {
  if (!item) return false;
  const s = item.system ?? {};
  if (item.type === "gear" && (s.category === "valuable" || s.category === "other")) return true;
  if (item.type === "component" && (s.group === "hides" || s.group === "other")) return true;
  if (item.flags?.vedmak?.huntLoot || item.flags?.vedmak?.monsterLoot || item.flags?.vedmak?.trophy) return true;
  const nm = normName(item.name);
  return /(?:^|[^а-яё])(?:рог|мех)(?![а-яё])|трофе|хлам|шкур|когот|когт|клык|чешу|кост|череп|перо|перь|зуб|язык|мозг|сердц|печен|глаз|хитин|панцир|крыл|хвост|обломок|лохмот|сломан|безделуш|кубок|ожерел|самоцвет|драгоц|жемчуг|янтар|рубин|сапфир|изумруд|алмаз/.test(nm);
}

/**
 * Открыть единый диалог массовой продажи предметов персонажа в лавку («Продать партией»):
 * чекбоксы со всеми продаваемыми вещами, отметка трофеев/хлама, количество и итоговая сумма.
 */
export async function openBatchSellDialog(storage, hero = null) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  hero ??= await chooseHero(storage);
  if (!hero) return null;
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return ui.notifications.warn(refusal);
  }
  const sellable = hero.items
    .filter(i => !i.system?.equipped && !i.system?.applied && !i.system?.tattoo?.applied && (i.system?.cost ?? 0) > 0
      && ["weapon", "armor", "gear", "alchemical", "component", "recipe", "enhancement"].includes(i.type))
    .map(item => {
      const qty = qtyOf(item);
      const unit = buybackUnitPrice(storage, item, hero);
      const fullPay = buybackPriceFor(storage, item, qty, 0, hero);
      const cond = Math.round(conditionFactor(item) * 100);
      const contra = ccEnabled("wantedHeat") && isContrabandItem(item);
      const junk = isTrophyOrJunkItem(item);
      return { item, qty, stackable: hasQty(item) && qty > 1, unit, fullPay, cond, contra, junk };
    })
    .filter(x => x.fullPay > 0)
    .sort((a, b) => Number(b.junk) - Number(a.junk) || compareRu(a.item.name, b.item.name));

  if (!sellable.length) {
    ui.notifications.info(`У «${hero.name}» нет свободных предметов на продажу (надетое сначала снимите).`);
    return null;
  }

  const shopCrowns = storage.system.money?.crowns ?? 0;
  const anyContra = sellable.some(x => x.contra);
  const scan = anyContra ? scanPartyContraband(hero) : null;
  const isFence = storage.system.shopProfile === "fence";
  const defaultDealMode = anyContra ? (scan?.hasSmugglersDen ? "clean" : (isFence ? "standard" : "dirty")) : "";

  const rowsHtml = sellable.map(x => {
    const tags = [
      x.junk ? `<span class="vd-bsell-tag">Трофей / хлам</span>` : "",
      x.contra ? `<span class="vd-contra-tag">Контрабанда</span>` : "",
      x.cond < 100 ? `<small class="dim">сохр. ${x.cond}%</small>` : ""
    ].filter(Boolean).join(" ");
    const qtyCtl = x.stackable
      ? `<input type="number" class="vd-bsell-qty" data-bsell-qty value="${x.qty}" min="1" max="${x.qty}" step="1" aria-label="Количество">`
      : `<span class="vd-bsell-one">×1</span>`;
    return `<div class="vd-rep-row vd-bsell-row" data-bsell-row data-search="${esc(normName(x.item.name))}" data-unit="${x.unit}" data-junk="${x.junk ? "1" : "0"}" data-contra="${x.contra ? "1" : "0"}">
      <input type="checkbox" name="itemUuid" value="${esc(x.item.uuid)}">
      <img class="vd-bsell-ico" src="${esc(x.item.img)}" alt="" loading="lazy">
      <span class="vd-rep-name">
        <b>${esc(x.item.name)}</b>
        <span>${tags || `<small>~${crownsLabel(x.unit)} / шт.</small>`}</span>
      </span>
      ${qtyCtl}
      <span class="vd-rep-price" data-bsell-row-pay>${crownsLabel(x.fullPay)}</span>
    </div>`;
  }).join("");

  const contraHtml = anyContra ? `
    <div class="form-group vd-bsell-contra" data-bsell-contra hidden>
      <label>Сбыт контрабанды</label>
      <select name="dealMode">
        <option value="clean"${defaultDealMode === "clean" ? " selected" : ""}${!scan?.hasSmugglersDen && !game.user.isGM ? " disabled" : ""}>Чистая сделка (Притон · 0 Дурной славы)</option>
        <option value="standard"${defaultDealMode === "standard" ? " selected" : ""}>Обычный скупщик (проверка расследования ГМа)</option>
        <option value="dirty"${defaultDealMode === "dirty" ? " selected" : ""}>Грязная сделка (+1 Дурной славы)</option>
      </select>
    </div>` : "";

  const picked = await DialogV2.wait({
    window: { title: `Продать партией: ${storage.name}`, icon: "fa-solid fa-sack-dollar" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 540 },
    content: `<div class="vedmak-roll-dialog vd-rep-dlg vd-bsell-dlg">
      <div class="vd-bsell-bar">
        <input type="search" data-bsell-search placeholder="Поиск предмета…" autocomplete="off">
        <button type="button" class="vd-bsell-qbtn" data-bsell-junk data-tooltip="Отметить трофеи, шкуры, ценности и хлам">Трофеи / хлам</button>
        <button type="button" class="vd-bsell-qbtn" data-bsell-all>Все</button>
        <button type="button" class="vd-bsell-qbtn" data-bsell-none>Снять</button>
      </div>
      <div class="vd-rep-list vd-bsell-list">${rowsHtml}</div>
      ${contraHtml}
      <div class="vd-rep-sum">
        <span>Выбрано: <b data-bsell-count>0</b> · Итого: <b data-bsell-total>${crownsLabel(0)}</b></span>
        <span class="dim">касса лавки: ${crownsLabel(shopCrowns)}</span>
      </div>
    </div>`,
    render: (_ev, dialog) => {
      const root = dialog.element;
      const calcRowPay = row => {
        const unit = Number(row.dataset.unit) || 0;
        const qInput = row.querySelector("[data-bsell-qty]");
        const qty = qInput ? Math.max(1, Math.min(Number(qInput.max) || 1, Math.floor(Number(qInput.value) || 1))) : 1;
        const raw = unit * qty;
        return { qty, pay: raw > 0 ? Math.max(1, Math.floor(raw + 1e-9)) : 0 };
      };
      const sync = () => {
        let count = 0;
        let sum = 0;
        let hasContra = false;
        for (const row of root.querySelectorAll("[data-bsell-row]")) {
          const { pay } = calcRowPay(row);
          const payEl = row.querySelector("[data-bsell-row-pay]");
          if (payEl) payEl.textContent = crownsLabel(pay);
          const chk = row.querySelector('input[name="itemUuid"]');
          if (chk?.checked) {
            count++;
            sum += pay;
            if (row.dataset.contra === "1") hasContra = true;
          }
        }
        const cntEl = root.querySelector("[data-bsell-count]");
        const totEl = root.querySelector("[data-bsell-total]");
        if (cntEl) cntEl.textContent = String(count);
        if (totEl) {
          totEl.textContent = crownsLabel(sum);
          totEl.classList.toggle("bad", sum > shopCrowns);
        }
        const contraBox = root.querySelector("[data-bsell-contra]");
        if (contraBox) contraBox.hidden = !hasContra;
        const okBtn = [...root.querySelectorAll(".form-footer button")].find(b => b.dataset.action === "ok");
        if (okBtn) okBtn.disabled = count === 0 || sum > shopCrowns;
      };

      const search = root.querySelector("[data-bsell-search]");
      search?.addEventListener("input", () => {
        const q = normName(search.value);
        for (const row of root.querySelectorAll("[data-bsell-row]")) {
          row.hidden = !!q && !(row.dataset.search ?? "").includes(q);
        }
      });
      search?.addEventListener("keydown", e => { if (e.key === "Enter") e.preventDefault(); });

      root.querySelector("[data-bsell-junk]")?.addEventListener("click", () => {
        for (const row of root.querySelectorAll("[data-bsell-row]")) {
          if (row.hidden) continue;
          const chk = row.querySelector('input[name="itemUuid"]');
          if (chk) chk.checked = row.dataset.junk === "1";
        }
        sync();
      });
      root.querySelector("[data-bsell-all]")?.addEventListener("click", () => {
        for (const row of root.querySelectorAll("[data-bsell-row]")) {
          if (row.hidden) continue;
          const chk = row.querySelector('input[name="itemUuid"]');
          if (chk) chk.checked = true;
        }
        sync();
      });
      root.querySelector("[data-bsell-none]")?.addEventListener("click", () => {
        for (const chk of root.querySelectorAll('input[name="itemUuid"]')) chk.checked = false;
        sync();
      });
      // Щелчок по строке (вне поля количества) переключает чекбокс
      for (const row of root.querySelectorAll("[data-bsell-row]")) {
        row.addEventListener("click", e => {
          if (e.target.closest('input[type="checkbox"], input[type="number"]')) return;
          const chk = row.querySelector('input[name="itemUuid"]');
          if (chk) { chk.checked = !chk.checked; sync(); }
        });
      }
      root.addEventListener("input", e => { if (e.target.matches("[data-bsell-qty]")) sync(); });
      root.addEventListener("change", sync);
      sync();
    },
    buttons: [
      {
        action: "ok",
        label: "Продать выбранное",
        default: true,
        callback: (_e, btn) => {
          const rows = [...btn.form.querySelectorAll("[data-bsell-row]")];
          const entries = [];
          for (const row of rows) {
            const chk = row.querySelector('input[name="itemUuid"]');
            if (!chk?.checked) continue;
            const qInput = row.querySelector("[data-bsell-qty]");
            const qty = qInput ? Math.max(1, Math.min(Number(qInput.max) || 1, Math.floor(Number(qInput.value) || 1))) : 1;
            entries.push({ itemUuid: chk.value, qty });
          }
          return {
            entries,
            dealMode: btn.form.elements.dealMode?.value ?? defaultDealMode
          };
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });

  if (!picked?.entries?.length) return null;
  const res = await sellBatchToShop(storage, hero, picked.entries, { dealMode: picked.dealMode });
  if (res) playSound("ui-coin");
  return res;
}

/* --------------------- Заказы мастеру: починка и ковка по чертежу --------------------- */

/** Оформить заказ на починку одного или всех повреждённых предметов (оружия и брони). */
export async function openRepairOrderDialog(storage, hero = null) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  hero ??= await chooseHero(storage);
  if (!hero) return null;
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return refuse(refusal);
  }
  const damaged = hero.items
    .filter(i => ["weapon", "armor"].includes(i.type))
    .map(i => ({ item: i, quote: repairQuote(storage, i, hero), equipped: !!i.system?.equipped }))
    .filter(x => x.quote)
    .sort((a, b) => compareRu(a.item.name, b.item.name));
  if (!damaged.length) {
    ui.notifications.info(`У «${hero.name}» всё оружие и броня исправны — чинить нечего.`);
    return null;
  }

  const walletPlan0 = planSpendWithConversion(hero, 0);
  const crowns = walletPlan0.crowns;
  const totalWallet = walletPlan0.totalCrowns;
  const walletLabel = totalWallet > crowns
    ? `${crownsLabel(crowns)} (всего ≈ ${crownsLabel(totalWallet)})`
    : crownsLabel(crowns);
  const rows = damaged.map(({ item, quote, equipped }) => `
    <label class="vd-rep-row">
      <input type="checkbox" name="itemUuid" value="${esc(item.uuid)}" data-price="${quote.price}" data-hours="${quote.hours}" checked>
      <span class="vd-rep-name"><b>${esc(item.name)}</b>${equipped ? ` <em class="dim">(надето — снимется)</em>` : ""}
        <small>износ −${quote.lost} · ~${quote.hours} ч.</small></span>
      <span class="vd-rep-price">${crownsLabel(quote.price)}</span>
    </label>`).join("");
  const totalPrice0 = damaged.reduce((s, x) => s + x.quote.price, 0);
  const totalHours0 = Math.max(...damaged.map(x => x.quote.hours));

  const pickedUuids = await DialogV2.wait({
    window: { title: `Починка в лавке: ${storage.name}`, icon: "fa-solid fa-wrench" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 480 },
    content: `<div class="vedmak-roll-dialog vd-rep-dlg">
      <p class="hint">Отмеченные вещи останутся в мастерской до окончания починки по календарю Континента.</p>
      <div class="vd-rep-list">${rows}</div>
      <div class="vd-rep-sum">
        <span>Итого: <b data-rep-total>${crownsLabel(totalPrice0)}</b> · готовность ~<b data-rep-hours>${totalHours0}</b> ч.</span>
        <span class="dim">у ${esc(hero.name)}: ${walletLabel}</span>
      </div>
    </div>`,
    render: (ev, dialog) => {
      const root = dialog.element;
      const sync = () => {
        const boxes = [...root.querySelectorAll('input[name="itemUuid"]:checked')];
        const sum = boxes.reduce((s, el) => s + (Number(el.dataset.price) || 0), 0);
        const hrs = boxes.length ? Math.max(...boxes.map(el => Number(el.dataset.hours) || 0)) : 0;
        const tEl = root.querySelector("[data-rep-total]");
        const hEl = root.querySelector("[data-rep-hours]");
        if (tEl) { tEl.textContent = crownsLabel(sum); tEl.classList.toggle("bad", sum > totalWallet); }
        if (hEl) hEl.textContent = String(hrs);
      };
      root.addEventListener("change", sync);
      sync();
    },
    buttons: [
      { action: "ok", label: damaged.length > 1 ? "Починить выбранное" : "Сдать в починку", default: true,
        callback: (e, btn) => [...btn.form.querySelectorAll('input[name="itemUuid"]:checked')].map(el => el.value) },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!Array.isArray(pickedUuids) || !pickedUuids.length) return null;
  const chosen = damaged.filter(x => pickedUuids.includes(x.item.uuid));
  const totalCost = chosen.reduce((s, x) => s + x.quote.price, 0);
  const payPlan = planSpendWithConversion(hero, totalCost);
  if (!payPlan.ok) {
    const extra = payPlan.totalCrowns > payPlan.crowns ? ` (всего в валютах ≈ ${crownsLabel(payPlan.totalCrowns)})` : "";
    return ui.notifications.warn(`Нужно ${crownsLabel(totalCost)}, а у «${hero.name}» только ${crownsLabel(payPlan.crowns)}${extra}.`);
  }
  return placeBatchRepairOrder(storage, hero, chosen.map(x => x.item.uuid));
}

/** Сдать в починку сразу несколько (или все, если itemUuids не передан) повреждённых предметов. */
export async function placeBatchRepairOrder(storage, hero, itemUuids = null) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop" || !hero) return null;
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return refuse(refusal);
  }
  const rawUuids = Array.isArray(itemUuids)
    ? itemUuids
    : hero.items.filter(i => ["weapon", "armor"].includes(i.type) && repairQuote(storage, i, hero)).map(i => i.uuid);
  const uuids = [...new Set(rawUuids.filter(Boolean))];
  if (!uuids.length) return null;
  const req = uuids.length === 1
    ? { storageUuid: storage.uuid, kind: "repair", heroUuid: hero.uuid, itemUuid: uuids[0] }
    : { storageUuid: storage.uuid, kind: "repairBatch", heroUuid: hero.uuid, itemUuids: uuids };
  const res = await asGM("shopOrderCreate", req);
  if (res && !game.users.activeGM?.isSelf) playSound("craft-forge");
  return res;
}

/** Оформить заказ мастеру на изготовление по чертежу или формуле. */
export async function openCraftOrderDialog(storage, hero = null) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  hero ??= await chooseHero(storage);
  if (!hero) return null;
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return refuse(refusal);
  }

  const heroRecipes = hero.items.filter(i => i.type === "recipe")
    .map(r => {
      const fee = craftFee(storage, r, hero);
      return { uuid: r.uuid, fee, label: `[Свой] ${r.name} · доплата ~${crownsLabel(fee)}` };
    });
  const pack = game.packs.get("vedmak.recipes");
  const packIndex = pack ? await pack.getIndex({
    fields: ["name", "type", "flags.vedmak", "system.kind", "system.category", "system.group", "system.surcharge", "system.cost", "system.time"]
  }) : [];
  const prof = storage.system.shopProfile || "";
  const packRecipes = packIndex
    .filter(r => isCompendiumDocAllowed(r, { filterReplaced: true }) && (!prof || matchesProfile(prof, "recipes", r)))
    .sort((a, b) => compareRu(a.name, b.name))
    .map(r => {
      const fee = craftFee(storage, r, hero);
      const uuid = pack.getUuid(r._id);
      return { uuid, fee, label: `${r.name} — ~${crownsLabel(fee)}, ${parseCraftHours(r.system?.time)} ч.` };
    });
  const all = [...heroRecipes, ...packRecipes].map(r => ({ ...r, search: normName(r.label) }));
  if (!all.length) return ui.notifications.info("Нет подходящих чертежей для заказа у этого мастера.");

  const picked = await DialogV2.wait({
    window: { title: `Заказать работу мастеру: ${storage.name}`, icon: "fa-solid fa-hammer" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 500 },
    content: `<div class="vedmak-roll-dialog vd-craft-order-dlg">
      <p class="hint">Оплата включает работу мастера и его материалы (с учётом наценки лавки). Изделие будет готово по времени календаря.</p>
      <div class="form-group">
        <label>Поиск рецепта</label>
        <input type="search" name="recipeSearch" data-craft-recipe-search placeholder="Название чертежа или формулы…" autocomplete="off">
      </div>
      <div class="form-group">
        <label>Чертёж / формула (${esc(hero.name)}) <small class="dim" data-craft-recipe-count>(${all.length})</small></label>
        <select name="recipeUuid">${all.map(r => `<option value="${esc(r.uuid)}">${esc(r.label)}</option>`).join("")}</select>
      </div>
    </div>`,
    render: (_ev, dialog) => {
      const root = dialog.element;
      const search = root.querySelector("[data-craft-recipe-search]");
      const select = root.querySelector('select[name="recipeUuid"]');
      const cntEl = root.querySelector("[data-craft-recipe-count]");
      const okBtn = [...root.querySelectorAll(".form-footer button")].find(b => b.dataset.action === "ok");
      if (!search || !select) return;
      const applyFilter = () => {
        const q = normName(search.value);
        const prev = select.value;
        const hits = q ? all.filter(r => r.search.includes(q)) : all;
        if (hits.length) {
          select.innerHTML = hits.map(r => `<option value="${esc(r.uuid)}">${esc(r.label)}</option>`).join("");
          if (hits.some(r => r.uuid === prev)) select.value = prev;
          if (okBtn) okBtn.disabled = false;
        } else {
          select.innerHTML = `<option value="" disabled selected>Ничего не найдено</option>`;
          if (okBtn) okBtn.disabled = true;
        }
        if (cntEl) cntEl.textContent = q ? `(${hits.length} из ${all.length})` : `(${all.length})`;
      };
      search.addEventListener("input", applyFilter);
      search.addEventListener("keydown", e => { if (e.key === "Enter") e.preventDefault(); });
    },
    buttons: [
      { action: "ok", label: "Оформить заказ", default: true, callback: (_e, btn) => btn.form.elements.recipeUuid?.value || "" },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!picked || picked === "cancel") return null;
  const chosenEntry = all.find(r => r.uuid === picked);
  if (chosenEntry) {
    const payPlan = planSpendWithConversion(hero, chosenEntry.fee);
    if (!payPlan.ok) {
      const extra = payPlan.totalCrowns > payPlan.crowns ? ` (всего в валютах ≈ ${crownsLabel(payPlan.totalCrowns)})` : "";
      return ui.notifications.warn(`Нужно ${crownsLabel(chosenEntry.fee)}, а у «${hero.name}» только ${crownsLabel(payPlan.crowns)}${extra}.`);
    }
  }
  const req = { storageUuid: storage.uuid, kind: "craft", heroUuid: hero.uuid, recipeUuid: picked };
  const res = await asGM("shopOrderCreate", req);
  if (res && !game.users.activeGM?.isSelf) playSound("ui-coin");
  return res;
}

/** Оформить заказ мастеру программно (для макросов и автотестов; всегда через очередь activeGM). */
export async function placeShopOrder(storage, hero, { kind = "repair", itemUuid = "", recipeUuid = "" } = {}) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop" || !hero) return null;
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return refuse(refusal);
  }
  const req = { storageUuid: storage.uuid, kind, heroUuid: hero.uuid, itemUuid, recipeUuid };
  return asGM("shopOrderCreate", req);
}

function canUseCraftRecipe(recipe, hero, user, storage) {
  if (!recipe || recipe.type !== "recipe") return false;
  if (user.isGM) return true;
  if (recipe.parent === hero) return true;
  if (recipe.pack) {
    const pack = game.packs.get(recipe.pack);
    const packVisible = pack && (typeof pack.testUserPermission === "function"
      ? pack.testUserPermission(user, "LIMITED")
      : recipe.pack === "vedmak.recipes");
    if (!packVisible) return false;
    if (!isCompendiumDocAllowed(recipe, { filterReplaced: true })) return false;
    const prof = storage?.system?.shopProfile || "";
    if (prof && !matchesProfile(prof, "recipes", recipe)) return false;
    return true;
  }
  return !!recipe.testUserPermission?.(user, "OWNER");
}

function craftFee(storage, recipe, hero = null) {
  const s = recipe?.system ?? {};
  const base = (Number(s.surcharge) || 0) > 0
    ? Number(s.surcharge)
    : Math.max(25, Math.round((Number(s.cost) || 100) * 0.55));
  return Math.max(10, Math.ceil(base * effectiveMarkup(storage, hero) / 100));
}

async function performOrderCreate({ storageUuid, kind, heroUuid, itemUuid = "", itemUuids = [], recipeUuid = "" }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  const hero = await fromUuid(heroUuid);
  if (!user || storage?.type !== "loot" || storage.system.kind !== "shop" || hero?.documentName !== "Actor") return null;
  if (!storage.testUserPermission(user, "OBSERVER") || !hero.testUserPermission(user, "OWNER")) return null;
  if (!user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) { notifyUser(userId, refusal, "warn"); return null; }
  }

  const now = game.time?.worldTime ?? 0;
  const orders = foundry.utils.deepClone(storage.system.orders ?? []);

  // Сохраняем исходное (непочиненное) состояние предмета — починка применяется только при выдаче (claim),
  // чтобы отмена заказа возвращала предмет в исходном износе.
  const buildRepairOrder = (item, quote) => {
    const itemData = item.toObject();
    delete itemData._id;
    if ("equipped" in (itemData.system ?? {})) itemData.system.equipped = false;
    return {
      id: foundry.utils.randomID(),
      kind: "repair",
      heroUuid: hero.uuid,
      heroName: hero.name,
      itemName: item.name,
      itemImg: item.img,
      itemData,
      recipeUuid: "",
      paidCrowns: quote.price,
      createdAt: now,
      readyAt: now + quote.hours * HOUR_SEC,
      hours: quote.hours,
      note: `Починка (износ −${quote.lost})`,
      status: "pending"
    };
  };

  const prevOrders = foundry.utils.deepClone(storage.system.orders ?? []);
  const prevShopCrowns = storage.system.money?.crowns ?? 0;

  if (kind === "repair") {
    const item = await fromUuid(itemUuid);
    if (!item || item.parent !== hero) return null;
    const quote = repairQuote(storage, item, hero);
    if (!quote || !planSpendWithConversion(hero, quote.price).ok) return null;

    const order = buildRepairOrder(item, quote);
    orders.push(order);
    await storage.update({
      "system.money.crowns": prevShopCrowns + quote.price,
      "system.orders": orders
    });
    let payRes;
    try {
      payRes = await spendWithConversion(hero, quote.price);
      if (!payRes.ok) throw new Error("Недостаточно средств для починки");
    } catch (err) {
      await storage.update({ "system.money.crowns": prevShopCrowns, "system.orders": prevOrders }).catch(() => {});
      throw err;
    }
    try {
      await item.delete();
    } catch (err) {
      if (payRes.rollbackUpdate) await hero.update(payRes.rollbackUpdate).catch(() => {});
      await storage.update({ "system.money.crowns": prevShopCrowns, "system.orders": prevOrders }).catch(() => {});
      throw err;
    }
    playSound("craft-forge");
    if (payRes.converted && payRes.note) notifyUser(userId, `${hero.name}: ${payRes.note}.`, "info");
    const convTail = payRes.converted && payRes.note ? ` (${esc(payRes.note)})` : "";
    await postCard(hero, "Заказ на починку",
      `<p>${esc(hero.name)} сдал <b>${esc(item.name)}</b> в «${esc(storage.name)}» за ${crownsLabel(quote.price)}${convTail}. Готовность через ${quote.hours} ч.</p>`,
      { icon: "fa-solid fa-wrench" });
    return order;
  }

  if (kind === "repairBatch") {
    const seenIds = new Set();
    const entries = [];
    for (const u of itemUuids ?? []) {
      const item = await fromUuid(u);
      if (!item || item.documentName !== "Item" || item.parent !== hero || seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      const quote = repairQuote(storage, item, hero);
      if (quote) entries.push({ item, quote });
    }
    if (!entries.length) return null;
    const totalPrice = entries.reduce((s, e) => s + e.quote.price, 0);
    if (!planSpendWithConversion(hero, totalPrice).ok) return null;
    const created = entries.map(({ item, quote }) => buildRepairOrder(item, quote));
    orders.push(...created);
    await storage.update({
      "system.money.crowns": prevShopCrowns + totalPrice,
      "system.orders": orders
    });
    let payRes;
    try {
      payRes = await spendWithConversion(hero, totalPrice);
      if (!payRes.ok) throw new Error("Недостаточно средств для массовой починки");
    } catch (err) {
      await storage.update({ "system.money.crowns": prevShopCrowns, "system.orders": prevOrders }).catch(() => {});
      throw err;
    }
    try {
      await hero.deleteEmbeddedDocuments("Item", entries.map(e => e.item.id));
    } catch (err) {
      if (payRes.rollbackUpdate) await hero.update(payRes.rollbackUpdate).catch(() => {});
      await storage.update({ "system.money.crowns": prevShopCrowns, "system.orders": prevOrders }).catch(() => {});
      throw err;
    }
    playSound("craft-forge");
    if (payRes.converted && payRes.note) notifyUser(userId, `${hero.name}: ${payRes.note}.`, "info");
    const convTail = payRes.converted && payRes.note ? ` (${esc(payRes.note)})` : "";
    const maxHours = Math.max(...entries.map(e => e.quote.hours));
    const names = entries.map(e => esc(e.item.name)).join(", ");
    await postCard(hero, "Массовая починка",
      `<p>${esc(hero.name)} сдал в «${esc(storage.name)}» <b>${entries.length}</b> предм. (${names}) за ${crownsLabel(totalPrice)}${convTail}. Полная готовность через ~${maxHours} ч.</p>`,
      { icon: "fa-solid fa-wrench" });
    return created;
  }

  if (kind === "craft") {
    const recipe = await fromUuid(recipeUuid);
    if (!canUseCraftRecipe(recipe, hero, user, storage)) {
      notifyUser(userId, "Этот чертёж или формула недоступны для заказа.", "warn");
      return null;
    }
    const price = craftFee(storage, recipe, hero);
    if (!planSpendWithConversion(hero, price).ok) return null;
    const hours = parseCraftHours(recipe.system.time);
    const resultName = recipe.system.result?.name || recipe.name.replace(/^(?:Чертёж|Формула):\s*/i, "");
    const order = {
      id: foundry.utils.randomID(),
      kind: "craft",
      heroUuid: hero.uuid,
      heroName: hero.name,
      itemName: resultName,
      itemImg: recipe.img,
      itemData: {},
      recipeUuid: recipe.uuid,
      paidCrowns: price,
      createdAt: now,
      readyAt: now + hours * HOUR_SEC,
      hours,
      note: `Изготовление по «${recipe.name}»`,
      status: "pending"
    };
    orders.push(order);
    await storage.update({
      "system.money.crowns": prevShopCrowns + price,
      "system.orders": orders
    });
    let payRes;
    try {
      payRes = await spendWithConversion(hero, price);
      if (!payRes.ok) throw new Error("Недостаточно средств для заказа крафта");
    } catch (err) {
      await storage.update({ "system.money.crowns": prevShopCrowns, "system.orders": prevOrders }).catch(() => {});
      throw err;
    }
    playSound("ui-coin");
    if (payRes.converted && payRes.note) notifyUser(userId, `${hero.name}: ${payRes.note}.`, "info");
    const convTail = payRes.converted && payRes.note ? ` (${esc(payRes.note)})` : "";
    await postCard(hero, "Заказ мастеру",
      `<p>${esc(hero.name)} заказал <b>${esc(resultName)}</b> в «${esc(storage.name)}» за ${crownsLabel(price)}${convTail}. Готовность через ${hours} ч.</p>`,
      { icon: "fa-solid fa-hammer" });
    return order;
  }
  return null;
}

/** Найти готовый предмет в компендиумах по названию результата чертежа. */
async function resolveCraftedItemData(recipe, { fallbackName = "", fallbackImg = "" } = {}) {
  const res = recipe?.system?.result ?? {};
  const targetName = res.name || recipe?.name?.replace(/^(?:Чертёж|Формула):\s*/i, "") || fallbackName || "Изделие";
  const packs = ["weapons", "armor", "gear", "alchemy", "enhancements", "components"];
  for (const k of packs) {
    const p = game.packs.get(`vedmak.${k}`);
    if (!p) continue;
    const index = await p.getIndex({ fields: ["type", "flags.vedmak"] });
    const hit = index.find(e => normName(e.name) === normName(targetName) && isCompendiumDocAllowed(e, { filterReplaced: true }));
    if (hit) {
      const doc = await p.getDocument(hit._id);
      if (doc) return { data: doc.toObject(), quantity: Math.max(1, Number(res.quantity) || 1) };
    }
  }
  return {
    data: {
      name: targetName,
      type: ["weapon", "armor", "gear", "alchemical", "component", "enhancement"].includes(res.type) ? res.type : "gear",
      img: recipe?.img || fallbackImg || "icons/tools/smithing/anvil.webp",
      system: { quantity: Math.max(1, Number(res.quantity) || 1), cost: recipe?.system?.cost ?? 0, description: recipe?.system?.description ?? "" }
    },
    quantity: Math.max(1, Number(res.quantity) || 1)
  };
}

/** Забрать готовый заказ из мастерской (игрок — когда вышел срок; ведущий — в любой момент). */
export async function claimShopOrder(storage, orderId) {
  if (storage?.type !== "loot") return null;
  const order = (storage.system.orders ?? []).find(o => o.id === orderId && o.status === "pending");
  if (!order) return null;
  const now = game.time?.worldTime ?? 0;
  if (!game.user.isGM && now < (order.readyAt ?? 0)) {
    const leftH = Math.ceil(((order.readyAt ?? 0) - now) / HOUR_SEC);
    return ui.notifications.info(`Заказ «${order.itemName}» ещё в работе (осталось ~${leftH} ч.).`);
  }
  const req = { storageUuid: storage.uuid, orderId };
  const res = await asGM("shopOrderClaim", req);
  if (res && !game.users.activeGM?.isSelf) playSound(order.kind === "repair" ? "craft-forge" : "ui-success");
  return res;
}

async function performOrderClaim({ storageUuid, orderId }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  if (!user || storage?.type !== "loot") return null;
  const prevOrders = foundry.utils.deepClone(storage.system.orders ?? []);
  const orders = foundry.utils.deepClone(prevOrders);
  const idx = orders.findIndex(o => o.id === orderId && o.status === "pending");
  if (idx < 0) return null;
  const order = orders[idx];
  const hero = await fromUuid(order.heroUuid);
  if (!hero || (!user.isGM && !hero.testUserPermission(user, "OWNER"))) return null;
  const now = game.time?.worldTime ?? 0;
  if (!user.isGM && now < (order.readyAt ?? 0)) return null;

  orders.splice(idx, 1);
  await storage.update({ "system.orders": orders });

  try {
    if (order.kind === "repair" && order.itemData?.name) {
      const data = foundry.utils.deepClone(order.itemData);
      delete data._id;
      if ((data.type === "weapon" || data.system?.isShield) && data.system?.reliability?.max > 0) {
        data.system.reliability.value = data.system.reliability.max;
      }
      if (data.type === "armor" && data.system?.sp) {
        for (const loc of Object.values(data.system.sp)) {
          if (loc && (loc.max ?? 0) > 0) loc.value = loc.max;
        }
      }
      await hero.createEmbeddedDocuments("Item", [data]);
    } else {
      const recipe = order.recipeUuid ? await fromUuid(order.recipeUuid).catch(() => null) : null;
      const itemEntry = await resolveCraftedItemData(recipe, { fallbackName: order.itemName, fallbackImg: order.itemImg });
      await giveItems(hero, [itemEntry]);
    }
  } catch (err) {
    await storage.update({ "system.orders": prevOrders }).catch(() => {});
    throw err;
  }

  playSound(order.kind === "repair" ? "craft-forge" : "ui-success");
  await postCard(hero, "Заказ выдан",
    `<p>${esc(hero.name)} забрал готовый заказ <b>${esc(order.itemName)}</b> из «${esc(storage.name)}».</p>`,
    { icon: "fa-solid fa-check" });
  return true;
}

async function performOrderCancel({ storageUuid, orderId }, userId) {
  const user = game.users.get(userId);
  if (!user?.isGM) return null;
  const storage = await fromUuid(storageUuid);
  if (storage?.type !== "loot") return null;
  const orders = foundry.utils.deepClone(storage.system.orders ?? []);
  const idx = orders.findIndex(o => o.id === orderId);
  if (idx < 0) return null;
  const [order] = orders.splice(idx, 1);
  // Сначала удаляем заказ и корректируем кассу в storage, чтобы исключить гонку с claimShopOrder
  await storage.update({
    "system.orders": orders,
    ...(order.paidCrowns > 0 ? { "system.money.crowns": Math.max(0, (storage.system.money?.crowns ?? 0) - order.paidCrowns) } : {})
  });
  const hero = await fromUuid(order.heroUuid).catch(() => null);
  if (hero) {
    if (order.paidCrowns > 0) {
      await hero.update({ "system.money.crowns": (hero.system.money?.crowns ?? 0) + order.paidCrowns });
    }
    if (order.kind === "repair" && order.itemData?.name) {
      const data = foundry.utils.deepClone(order.itemData);
      delete data._id;
      await hero.createEmbeddedDocuments("Item", [data]);
    }
  }
  return { ok: true, itemName: order.itemName };
}

/** Отменить заказ и вернуть деньги (и предмет, если это починка) — только ведущий (через единую очередь лавки). */
export async function cancelShopOrder(storage, orderId) {
  if (!game.user.isGM || storage?.type !== "loot") return null;
  const res = await asGM("shopOrderCancel", { storageUuid: storage.uuid, orderId });
  if (!res?.ok) return null;
  ui.notifications.info(`Заказ «${res.itemName}» отменён, оплата возвращена.`);
  return true;
}

export const orderCreateQueued = serialByStorage(performOrderCreate);
export const orderClaimQueued = serialByStorage(performOrderClaim);
export const orderCancelQueued = serialByStorage(performOrderCancel);

/* --------------------- Торг на визит и открытие лавки с карты --------------------- */

async function performShopVisitHaggle({ storageUuid, heroUuid, markupDelta, buybackDelta, heroName, note, nonce = "" }, userId) {
  const user = game.users.get(userId);
  const storage = await fromUuid(storageUuid);
  const hero = heroUuid ? await fromUuid(heroUuid) : null;
  if (!user || storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  if (!user.isGM && (!storage.testUserPermission(user, "OBSERVER") || !hero?.testUserPermission(user, "OWNER"))) return null;
  if (!user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) {
      notifyUser(userId, refusal, "warn");
      return null;
    }
  }

  const existing = activeVisitHaggle(storage);
  if (existing && !user.isGM) {
    notifyUser(userId, `Сегодня с лавочником уже торговались (${existing.note}).`, "info");
    return existing;
  }

  let safeM = Math.max(-20, Math.min(15, Math.round(Number(markupDelta) || 0)));
  let safeB = Math.max(-10, Math.min(15, Math.round(Number(buybackDelta) || 0)));
  let safeNote = String(note ?? "").slice(0, 120);

  if (!user.isGM) {
    if (!nonce || CONSUMED_HAGGLE_CHECKS.has(nonce)) {
      notifyUser(userId, "Не найдена свежая проверка торга в чате.", "warn");
      return null;
    }
    const msg = await findRecentMessage(m => {
      if ((m.author?.id ?? m.user?.id) !== userId) return false;
      const sf = m.flags?.vedmak?.shopHaggle;
      const chk = m.flags?.vedmak?.check;
      if (!sf || !chk) return false;
      return sf.nonce === nonce && sf.storageUuid === storage.uuid && sf.heroUuid === hero.uuid;
    });
    // Аудит R3 (SEC-13): итог торга — сверенный с настоящими чистыми 1d10 кубами и реальным навыком героя
    const realTotal = msg && isValidHaggleRoll(msg, hero) ? verifiedCheckTotal(msg) : null;
    if (!msg || realTotal === null || CONSUMED_HAGGLE_CHECKS.has(nonce)) {
      notifyUser(userId, "Не найдена свежая проверка торга в чате.", "warn");
      return null;
    }
    CONSUMED_HAGGLE_CHECKS.add(nonce);
    if (CONSUMED_HAGGLE_CHECKS.size > 200) {
      CONSUMED_HAGGLE_CHECKS.delete(CONSUMED_HAGGLE_CHECKS.values().next().value);
    }
    const chk = msg.flags.vedmak.check;
    const sf = msg.flags.vedmak.shopHaggle;
    const merchBase = Number(storage.system.merchantSkill ?? 12);
    // Бросок лавочника выполняется на стороне ведущего (activeGM): клиент не может подделать заниженную СЛ.
    const d = await rollD10();
    const gmMerchTotal = d.fumble ? Math.max(0, merchBase - d.fumbleValue) : merchBase + d.rollValue;
    const claimed = Number(chk.dc ?? sf.merchTotal);
    const verifiedDc = Number.isFinite(claimed) ? Math.max(gmMerchTotal, Math.min(claimed, merchBase + 10)) : gmMerchTotal;
    const computed = computeVisitHaggle(realTotal - verifiedDc);
    safeM = Math.max(-20, Math.min(15, computed.markupDelta));
    safeB = Math.max(-10, Math.min(15, computed.buybackDelta));
    safeNote = `${computed.note}, лавочник: ${verifiedDc}`;
  }

  const payload = {
    day: currentWorldDay(),
    markupDelta: safeM,
    buybackDelta: safeB,
    heroName: String(hero?.name ?? heroName ?? ""),
    note: safeNote
  };
  await storage.setFlag("vedmak", "visitHaggle", payload);
  return payload;
}

export const handleShopVisitHaggle = serialByStorage(performShopVisitHaggle);

/**
 * Поторговаться с лавочником на весь визит (до конца текущего дня по календарю Континента):
 * встречная проверка «Торговли» против `merchantSkill + 1d10` сдвигает наценку (−20%..+15%) и выкуп (+15%..−10%).
 */
export async function haggleShopVisit(storage, { hero = null, skipDialog = false } = {}) {
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  const existing = activeVisitHaggle(storage);
  if (existing && !skipDialog) {
    if (!game.user.isGM) {
      ui.notifications.info(`Сегодня с лавочником уже торговались (${existing.note}).`);
      return existing;
    }
    const again = await DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: `Торг: ${storage.name}` },
      content: `<p>Сегодня уже торговались (${esc(existing.heroName)}: ${esc(existing.note)}). Провести торг заново?</p>`
    });
    if (!again) return existing;
  }
  hero ??= await chooseHero(storage);
  if (!hero) return null;
  if (!hero.isOwner) return ui.notifications.warn(`Торговаться за «${hero.name}» может его владелец или ведущий.`);
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return refuse(refusal);
  }

  const merchBase = Number(storage.system.merchantSkill ?? 12);
  const nonce = foundry.utils.randomID();
  let merchTotal = null;
  if (game.user.isGM) {
    const d = await rollD10();
    merchTotal = d.fumble ? Math.max(0, merchBase - d.fumbleValue) : merchBase + d.rollValue;
  }
  const res = await hero.rollSkill("business", {
    dc: merchTotal,
    skipDialog,
    subtitle: merchTotal !== null
      ? `Торг в лавке «${storage.name}» (лавочник: ${merchTotal})`
      : `Торг в лавке «${storage.name}» (лавочник: база ${merchBase} + 1d10)`,
    flags: { shopHaggle: { storageUuid: storage.uuid, heroUuid: hero.uuid, merchBase, ...(merchTotal !== null ? { merchTotal } : {}), nonce } }
  });
  if (!res) return null;

  const { markupDelta, buybackDelta, note } = merchTotal !== null
    ? computeVisitHaggle(res.total - merchTotal)
    : { markupDelta: 0, buybackDelta: 0, note: "" };
  const saved = await asGM("shopVisitHaggle", {
    storageUuid: storage.uuid,
    heroUuid: hero.uuid,
    markupDelta,
    buybackDelta,
    heroName: hero.name,
    note,
    nonce
  });
  if (!saved) return null;
  ui.notifications.info(`${storage.name}: ${saved.note || note}.`);
  return saved;
}

/**
 * Расширенный торг (Verbal Combat Overhaul, voExpandedHaggling):
 * Шаг 1 — поиск сделки (Торговля против СЛ поселения 12–22) → плавная шкала 50%..200%;
 * Шаг 2 — словесная дуэль с торговцем (открывается атака «Торговаться»).
 */
export async function openExpandedHaggleDialog(storage, { hero = null, settlement = null, skipDialog = false } = {}) {
  if (!voOpt("voExpandedHaggling")) return refuse("Расширенный торг выключен в настройках мира.");
  if (storage?.type !== "loot" || storage.system.kind !== "shop") return null;
  hero ??= await chooseHero(storage);
  if (!hero) return null;
  if (!hero.isOwner) return refuse(`Торговаться за «${hero.name}» может владелец или ведущий.`);
  if (!game.user.isGM) {
    const refusal = shopRefusalReason(storage, hero);
    if (refusal) return refuse(refusal);
  }

  const defaultKey = { village: "village", town: "smallTown", city: "majorCity" }[storage.system.settlementSize] ?? "smallTown";
  let pickedKey = settlement ?? defaultKey;
  if (!skipDialog) {
    const opts = Object.entries(VO_HAGGLE_SETTLEMENTS).map(([k, v]) =>
      `<option value="${k}" ${k === pickedKey ? "selected" : ""}>${esc(v.label)} · СЛ ${v.dc} (повтор: ${esc(v.retryText)})</option>`).join("");
    pickedKey = await DialogV2.prompt({
      window: { title: `Расширенный торг: ${storage.name}`, icon: "fa-solid fa-scale-balanced" },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Шаг 1: поиск выгодной сделки (Торговля против СЛ поселения) задаёт потолок цены продажи (50% + 10% × запас успеха, макс. 200%). Шаг 2: словесная дуэль с торговцем («Торговаться»).</p>
        <div class="form-group"><label>Размер поселения</label><select name="settlement">${opts}</select></div>
      </div>`,
      ok: { label: "Искать сделку", callback: (_e, btn) => btn.form.elements.settlement.value },
      rejectClose: false
    });
    if (!pickedKey) return null;
  }
  const sCfg = VO_HAGGLE_SETTLEMENTS[pickedKey] ?? VO_HAGGLE_SETTLEMENTS.smallTown;
  const res = await hero.rollSkill("business", {
    dc: sCfg.dc, skipDialog,
    subtitle: `Расширенный торг · ${sCfg.label} (СЛ ${sCfg.dc})`
  });
  if (!res) return null;
  const margin = res.total - sCfg.dc;
  const found = margin > 0;
  const salePct = found ? voHaggleSalePct(margin) : 50;
  const body = found
    ? `<p><b>Сделка найдена!</b> Запас успеха +${margin} → целевая цена продажи: <b>${salePct}%</b> от рыночной стоимости (шкала 50%..200%).</p>
       <p><b>Шаг 2 — Словесная дуэль:</b> используйте действие «Торговаться» (½d6 + Инт, накоп. +3 урона). Победа фиксирует цену <b>${salePct}%</b>; поражение без враждебных атак оставляет выбор продать за 50% или ждать ${esc(sCfg.retryText)}.</p>`
    : `<p>Выгодного покупателя найти не удалось (${res.total} против СЛ ${sCfg.dc}). Повторная попытка в «${esc(sCfg.label)}» — через <b>${esc(sCfg.retryText)}</b>.</p>`;
  await postCard(hero, `Расширенный торг: ${storage.name}`, body, { icon: "fa-solid fa-scale-balanced" });
  return { found, margin, salePct, dc: sCfg.dc, retryText: sCfg.retryText };
}

/** Сбросить итог сегодняшнего торга в лавке (только ведущий). */
export async function resetShopHaggle(storage) {
  if (!game.user.isGM || storage?.type !== "loot") return false;
  await storage.unsetFlag("vedmak", "visitHaggle");
  ui.notifications.info(`Итог торга в «${storage.name}» сброшен.`);
  return true;
}

/** Маппинг типа поселения с карты vedmak-map (числовой tier 1..4 или строка) на размер лавки SETTLEMENT_SIZES. */
function mapTierToSize(tier) {
  if (tier !== null && tier !== undefined && String(tier).trim() !== "") {
    const num = Number(tier);
    if (Number.isFinite(num)) {
      if (num <= 2) return "city";
      if (num === 3) return "town";
      return "village";
    }
  }
  const t = String(tier ?? "").toLowerCase();
  if (["capital", "city", "metropolis"].includes(t)) return "city";
  if (["village", "hamlet", "camp", "ruins", "outpost"].includes(t)) return "village";
  return "town";
}

const REALM_FACTION_FALLBACK = {
  dol_blathanna: "scoiatael",
  brokilon: "scoiatael"
};

/** Сопоставить канонический realmId карты Континента с существующей фракцией мира. */
function resolveRealmFactionId(realmId) {
  const raw = String(realmId ?? "").trim();
  if (!raw) return "";
  const list = game.vedmak?.contracts?.factions?.() ?? [];
  const compact = s => normName(s).replace(/[\s_-]+/g, "");
  const rCompact = compact(raw);
  const direct = list.find(f => f.id === raw || compact(f.id) === rCompact);
  if (direct) return direct.id;
  const fb = REALM_FACTION_FALLBACK[raw] ?? REALM_FACTION_FALLBACK[raw.toLowerCase()];
  if (fb && list.some(f => f.id === fb)) return fb;
  return "";
}

/**
 * Открыть существующую или (для ведущего) создать и наполнить умную лавку для поселения с карты Континента.
 * @param {{name: string, tier?: string|number, realmId?: string, profile?: string, factionId?: string, render?: boolean}} opts
 */
export async function openForPlace({ name, tier = "town", realmId = "", profile = "", factionId = "", render = true } = {}) {
  const cleanName = String(name ?? "").trim();
  if (!cleanName) return null;
  const key = normName(cleanName);
  const exactSuffix = `: ${key}`;
  const existing = game.actors.find(a => {
    if (a.type !== "loot" || a.system.kind !== "shop") return false;
    if (!game.user.isGM && !a.testUserPermission(game.user, "OBSERVER")) return false;
    const nm = normName(a.name);
    return a.flags?.vedmak?.mapPlace === key || nm === key || nm.endsWith(exactSuffix);
  });
  if (existing) {
    if (render) existing.sheet.render({ force: true });
    return existing;
  }
  if (!game.user.isGM) {
    ui.notifications.info(`В «${cleanName}» пока нет открытой лавки — попросите ведущего создать её.`);
    return null;
  }

  let pickedProfile = profile;
  const size = mapTierToSize(tier);
  if (!pickedProfile) {
    const opts = Object.entries(SHOP_PROFILES).map(([k, p]) => `<option value="${esc(k)}">${esc(p.label)}</option>`).join("");
    const sizeLabel = SETTLEMENT_SIZES[size]?.label ?? size;
    pickedProfile = await DialogV2.prompt({
      window: { title: `Открыть лавку: ${cleanName}`, icon: "fa-solid fa-store" },
      classes: ["vedmak", "vedmak-dialog"],
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Создастся умная лавка для «<b>${esc(cleanName)}</b>» (${esc(sizeLabel)}) с автонаполнением ассортимента.</p>
        <div class="form-group"><label>Профиль торговца</label><select name="profile">${opts}</select></div>
      </div>`,
      ok: { label: "Открыть и наполнить", callback: (e, btn) => btn.form.elements.profile.value },
      rejectClose: false
    });
    if (pickedProfile === null || pickedProfile === undefined) return null;
  }

  let folder = game.folders.find(f => f.type === "Actor" && f.name === "Лавки Континента");
  if (!folder) {
    folder = await Folder.create({ name: "Лавки Континента", type: "Actor", color: "#5b431c" });
  }
  const profLabel = SHOP_PROFILES[pickedProfile]?.label ?? "Лавка";
  const shopName = `${profLabel}: ${cleanName}`;
  const resolvedFactionId = factionId || resolveRealmFactionId(realmId);
  const matchedSett = game.actors.find(a => a.type === "settlement" && normName(a.name) === normName(cleanName));
  const actor = await Actor.create({
    name: shopName,
    type: "loot",
    img: defaultLootImg("shop", pickedProfile),
    folder: folder?.id ?? null,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
    system: {
      kind: "shop",
      shopProfile: pickedProfile,
      settlementSize: size,
      factionId: resolvedFactionId,
      livePrices: Boolean(realmId || matchedSett),
      settlementId: matchedSett?.id ?? "",
      mapRealmId: realmId || ""
    },
    flags: { vedmak: { mapPlace: key, mapPlaceName: cleanName, mapRealmId: realmId || "" } }
  });
  await stockShop(actor, { profile: pickedProfile, size, replace: true });
  if (render) actor.sheet.render({ force: true });
  return actor;
}
