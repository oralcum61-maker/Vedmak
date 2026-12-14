// Модуль #6 «Континентальный банк» (Continental Banking System: счета, Кровавая печать, чеки, займы, инвестиции, проценты).
// Все мутации счетов мира выполняются на активном ведущем (asGM + registerGMHandler).

import { SYSTEM_ID, esc, refuse, postCard as utilPostCard } from "../util.mjs";
import { asGM, resolveActor, userOwnsAny, notifyUser, setWorldSetting, canModifyWorldSettings } from "../core/sockets.mjs";
import { CURRENCY_KEYS, currencies, moneySetting, formatRate } from "../config/money.mjs";
import { ccEnabled, ccOpt } from "../config/campaign-chronicles.mjs";
import {
  BANK_HOUSES, BANK_FEES, INVESTMENT_OUTCOMES,
  crownsToCurrency, currencyToCrowns, accountTierFor, interestRateFor, monthlyInterestFor, accountSummary
} from "../config/banking.mjs";
import { isMahakamAlly } from "./contracts.mjs";
import { dateOf } from "../calendar/calendar.mjs";

const CHECK_ICON = "icons/sundries/documents/document-gold.webp";

function validCurrency(c) {
  return typeof c === "string" && CURRENCY_KEYS.includes(c);
}

/** Текущий режим начисления процентов (`moderate` | `annual` | `bookOriginal`). */
export function bankInterestMode() {
  const m = String(ccOpt("bankInterestMode", "moderate"));
  return ["moderate", "annual", "bookOriginal"].includes(m) ? m : "moderate";
}

/** Прочитать реестр банковских счетов мира. */
export function bankLedger() {
  try {
    const raw = game.settings.get(SYSTEM_ID, "bankLedger");
    if (raw && Array.isArray(raw.accounts)) {
      return {
        accounts: foundry.utils.deepClone(raw.accounts),
        issuedChecks: raw.issuedChecks && typeof raw.issuedChecks === "object"
          ? foundry.utils.deepClone(raw.issuedChecks)
          : {}
      };
    }
  } catch { /* fallback */ }
  return { accounts: [], issuedChecks: {} };
}

function canPersistBankLedger() {
  if (!game.user?.isGM) return false;
  if (canModifyWorldSettings()) return true;
  const activeGM = game.users?.activeGM;
  return Boolean(activeGM && !activeGM.isSelf);
}

export async function saveBankLedger(ledger) {
  if (!canPersistBankLedger()) return false;
  const res = await setWorldSetting("bankLedger", {
    accounts: ledger?.accounts ?? [],
    issuedChecks: ledger?.issuedChecks ?? {}
  });
  return res !== null && res !== undefined;
}

function emptyBalances() {
  return Object.fromEntries(CURRENCY_KEYS.map(k => [k, 0]));
}

function makeAccountNumber(bankKey) {
  const prefix = { vivaldi: "VIV", cianfanelli: "CIA", giancardi: "GIA", imperial: "IMP", custom: "BNK" }[bankKey] ?? "BNK";
  const year = game.vedmak?.calendar?.dateOf?.()?.year ?? 1272;
  const num = String(Math.floor(1000 + Math.random() * 9000));
  return `${prefix}-${year}-${num}`;
}

function nowDateLabel() {
  return dateOf(game.time?.worldTime ?? 0)?.dateLabel ?? "";
}

function curAbbr(currency) {
  return moneySetting().list?.[currency]?.abbr ?? "кр.";
}

function canUseAccount(account, user) {
  if (!account || !user) return false;
  if (user.isGM) return true;
  return (account.owners ?? account.ownerIds ?? []).some(id => {
    const a = game.actors.get(id) ?? resolveActor(id);
    return a?.testUserPermission?.(user, "OWNER");
  });
}

export const PLAYER_LOAN_HARD_CAP_CROWNS = 10000;
export const PLAYER_MAX_ACCOUNTS_PER_ACTOR = 3;

function isValidPlayerCoOwner(actor, user) {
  if (!actor || !user) return false;
  if (user.isGM) return true;
  if (actor.testUserPermission?.(user, "OWNER")) return true;
  return actor.type === "character"
    && Boolean(actor.hasPlayerOwner)
    && Boolean(actor.testUserPermission?.(user, "LIMITED"));
}

function accountUnpaidLoanCrowns(acc) {
  let total = 0;
  for (const l of acc?.loans ?? []) {
    const rem = Math.max(0, (Number(l.totalDue) || 0) - (Number(l.paid) || 0));
    if (rem <= 0) continue;
    const unpaidPrincipal = Math.max(0, (Number(l.principal) || 0) - (Number(l.paid) || 0));
    total += currencyToCrowns(unpaidPrincipal > 0 ? unpaidPrincipal : rem, l.currency || "crowns");
  }
  return Math.round(total);
}

function accountBalanceCrowns(acc) {
  let totalBal = 0;
  for (const k of CURRENCY_KEYS) {
    totalBal += currencyToCrowns(acc?.balances?.[k] ?? 0, k);
  }
  return totalBal;
}

function relatedLoanAccounts(acc, ledger = null, user = null) {
  const list = ledger?.accounts ?? bankLedger().accounts ?? [];
  const ownerIds = new Set(acc?.owners ?? acc?.ownerIds ?? []);
  const userOwnedIds = new Set();
  if (user && !user.isGM) {
    for (const a of game.actors ?? []) {
      if (a.testUserPermission?.(user, "OWNER")) userOwnedIds.add(a.id);
    }
  }
  const out = [];
  const seen = new Set();
  const add = a => {
    if (!a || seen.has(a.id)) return;
    seen.add(a.id);
    out.push(a);
  };
  add(acc);
  for (const other of list) {
    const oids = other?.owners ?? other?.ownerIds ?? [];
    if (oids.some(id => ownerIds.has(id) || userOwnedIds.has(id))) add(other);
  }
  return out;
}

function aggregateLoanTotals(acc, ledger = null, user = null) {
  const related = relatedLoanAccounts(acc, ledger, user);
  let totalBal = 0;
  let totalUnpaid = 0;
  for (const a of related) {
    totalBal += accountBalanceCrowns(a);
    totalUnpaid += accountUnpaidLoanCrowns(a);
  }
  const ownEquity = Math.max(0, Math.round(totalBal - totalUnpaid));
  const capCrowns = Math.min(PLAYER_LOAN_HARD_CAP_CROWNS, Math.max(1000, ownEquity * 2));
  const unpaidCrowns = Math.round(totalUnpaid);
  const availCrowns = Math.max(0, capCrowns - unpaidCrowns);
  return { ownEquity, capCrowns, unpaidCrowns, availCrowns };
}

/** Максимальный совокупный кредитный лимит (в кронах) по всем счетам персонажа/игрока (без ведущего). */
export function maxPlayerLoanCrowns(acc, { ledger = null, user = null } = {}) {
  return aggregateLoanTotals(acc, ledger, user ?? game.user).capCrowns;
}

/** Доступный игроку остаток совокупного кредитного лимита по всем его счетам (в кронах). */
export function availablePlayerLoanCrowns(acc, { ledger = null, user = null } = {}) {
  return aggregateLoanTotals(acc, ledger, user ?? game.user).availCrowns;
}

function pushLog(account, text, actorName = "") {
  account.log ??= [];
  // «вклад 5200 кр.» + точка фразы — одна точка
  account.log.unshift({ date: nowDateLabel(), text: String(text).replace(/\.\.$/, "."), actorName });
  account.log = account.log.slice(0, 40);
}

/* --------------------- Внутренние мутации (выполняются на ГМе) --------------------- */

async function execOpenAccount({ bank = "vivaldi", branch = "", ownerIds = [], currency = "crowns", initialDeposit = 0, payFromActorId = "", waiveFees = false }, userId) {
  const user = game.users.get(userId);
  if (!user) return null;
  if (!validCurrency(currency)) {
    notifyUser(userId, `Неизвестная валюта: ${currency}.`, "warn");
    return null;
  }
  const house = BANK_HOUSES[bank] ?? BANK_HOUSES.vivaldi;
  const rawOwnerIds = [...new Set((ownerIds ?? []).filter(id => Boolean(id)))];
  const owners = [];
  for (const id of rawOwnerIds) {
    const a = game.actors.get(id);
    if (!user.isGM) {
      if (!a || !isValidPlayerCoOwner(a, user)) {
        notifyUser(userId, "В совладельцы счёта можно добавить только доступного персонажа игрока.", "warn");
        return null;
      }
    } else if (!a) {
      continue;
    }
    owners.push(id);
  }
  const payer = payFromActorId ? game.actors.get(payFromActorId) : (owners[0] ? game.actors.get(owners[0]) : null);
  const allowWaive = Boolean(waiveFees) && user.isGM;

  if (!user.isGM) {
    if (!payer || !userOwnsAny(userId, payer)) {
      notifyUser(userId, "Для открытия счёта выберите принадлежащего вам персонажа.", "warn");
      return null;
    }
    if (!owners.includes(payer.id)) owners.unshift(payer.id);
    const preLedger = bankLedger();
    const ownedCount = preLedger.accounts.filter(a => (a.owners ?? a.ownerIds ?? []).includes(payer.id)).length;
    if (ownedCount >= PLAYER_MAX_ACCOUNTS_PER_ACTOR) {
      notifyUser(userId, `У «${payer.name}» уже открыто максимум счетов (${PLAYER_MAX_ACCOUNTS_PER_ACTOR}). Дополнительный счёт может открыть ведущий.`, "warn");
      return null;
    }
  }

  const extraOwners = Math.max(0, owners.length - 1);
  const openFee = allowWaive ? 0 : crownsToCurrency(BANK_FEES.openCrowns, currency);
  const jointFee = allowWaive ? 0 : extraOwners * crownsToCurrency(BANK_FEES.jointOnOpenCrowns, currency);
  const minBal = crownsToCurrency(BANK_FEES.minBalanceCrowns, currency);
  const deposit = Math.max(minBal, Math.floor(Number(initialDeposit) || 0));
  const totalNeeded = deposit + openFee + jointFee;

  if (!canPersistBankLedger()) {
    notifyUser(userId, "Нет прав на сохранение банковского реестра (SETTINGS_MODIFY).", "warn");
    return null;
  }

  const chargedPayer = Boolean(payer && !allowWaive);
  if (chargedPayer) {
    if (!userOwnsAny(userId, payer)) {
      notifyUser(userId, `Нет прав на кошелёк «${payer.name}».`, "warn");
      return null;
    }
    const have = Number(payer.system?.money?.[currency] ?? 0);
    if (have < totalNeeded) {
      notifyUser(userId, `Недостаточно средств у «${payer.name}»: нужно ${totalNeeded} ${curAbbr(currency)} (вклад ${deposit} + комиссии ${openFee + jointFee}), есть ${have}.`, "warn");
      return null;
    }
    await payer.update({ [`system.money.${currency}`]: have - totalNeeded });
  }

  const now = game.time?.worldTime ?? 0;
  const balances = emptyBalances();
  balances[currency] = deposit;
  const acc = {
    id: `acc_${foundry.utils.randomID(8)}`,
    number: makeAccountNumber(house.key),
    bank: house.key,
    branch: String(branch || house.city).trim(),
    owners,
    bloodSeal: true,
    balances,
    openedAt: now,
    lastInterestAt: now,
    depositedAfterTick: { [currency]: deposit },
    loans: [],
    investments: [],
    log: []
  };
  pushLog(acc, `Открыт счёт (${house.label}, ${acc.branch}): вклад ${deposit} ${curAbbr(currency)}${openFee + jointFee ? `, комиссии ${openFee + jointFee} ${curAbbr(currency)}` : ""}.`, payer?.name ?? "Ведущий");

  const ledger = bankLedger();
  ledger.accounts.unshift(acc);
  let saved = false;
  try {
    saved = await saveBankLedger(ledger);
  } catch (err) {
    if (chargedPayer) {
      await payer.update({ [`system.money.${currency}`]: (Number(payer.system?.money?.[currency]) || 0) + totalNeeded }).catch(() => {});
    }
    throw err;
  }
  if (!saved) {
    if (chargedPayer) {
      await payer.update({ [`system.money.${currency}`]: (Number(payer.system?.money?.[currency]) || 0) + totalNeeded }).catch(() => {});
    }
    notifyUser(userId, "Не удалось сохранить банковский реестр — списанные средства возвращены.", "warn");
    return null;
  }
  return acc;
}

async function execDeposit({ accountId, currency = "crowns", amount = 0, actorId = "" }, userId) {
  const user = game.users.get(userId);
  if (!user) return null;
  if (!validCurrency(currency)) {
    notifyUser(userId, `Неизвестная валюта: ${currency}.`, "warn");
    return null;
  }
  const initLedger = bankLedger();
  const initAcc = initLedger.accounts.find(a => a.id === accountId);
  const n = Math.floor(Number(amount) || 0);
  if (!initAcc || n <= 0 || !canUseAccount(initAcc, user)) {
    notifyUser(userId, "Нет доступа к счёту или некорректная сумма.", "warn");
    return null;
  }

  if (!canPersistBankLedger()) {
    notifyUser(userId, "Нет прав на сохранение банковского реестра (SETTINGS_MODIFY).", "warn");
    return null;
  }

  const actor = actorId ? game.actors.get(actorId) : null;
  if (!user.isGM && (!actor || !userOwnsAny(userId, actor))) {
    notifyUser(userId, "Выберите своего персонажа для внесения средств.", "warn");
    return null;
  }
  if (actor) {
    if (!userOwnsAny(userId, actor)) {
      notifyUser(userId, `Нет прав на кошелёк «${actor.name}».`, "warn");
      return null;
    }
    const have = Number(actor.system?.money?.[currency] ?? 0);
    if (have < n) {
      notifyUser(userId, `У «${actor.name}» только ${have} ${curAbbr(currency)}.`, "warn");
      return null;
    }
    await actor.update({ [`system.money.${currency}`]: have - n });
  }

  const ledger = bankLedger();
  const acc = ledger.accounts.find(a => a.id === accountId);
  if (!acc) {
    if (actor) await actor.update({ [`system.money.${currency}`]: (Number(actor.system?.money?.[currency]) || 0) + n }).catch(() => {});
    return null;
  }
  acc.balances[currency] = (Number(acc.balances[currency]) || 0) + n;
  acc.depositedAfterTick ??= {};
  acc.depositedAfterTick[currency] = (Number(acc.depositedAfterTick[currency]) || 0) + n;
  pushLog(acc, `Внесено ${n} ${curAbbr(currency)}${actor ? ` из кошелька ${actor.name}` : ""}.`, actor?.name ?? "Ведущий");
  let saved = false;
  try {
    saved = await saveBankLedger(ledger);
  } catch (err) {
    if (actor) await actor.update({ [`system.money.${currency}`]: (Number(actor.system?.money?.[currency]) || 0) + n }).catch(() => {});
    throw err;
  }
  if (!saved) {
    if (actor) await actor.update({ [`system.money.${currency}`]: (Number(actor.system?.money?.[currency]) || 0) + n }).catch(() => {});
    notifyUser(userId, "Не удалось сохранить банковский реестр — списанные монеты возвращены.", "warn");
    return null;
  }
  return acc;
}

async function execWithdraw({ accountId, currency = "crowns", amount = 0, actorId = "", ignoreMin = false }, userId) {
  const user = game.users.get(userId);
  if (!user) return null;
  if (!validCurrency(currency)) {
    notifyUser(userId, `Неизвестная валюта: ${currency}.`, "warn");
    return null;
  }
  const initLedger = bankLedger();
  const initAcc = initLedger.accounts.find(a => a.id === accountId);
  const n = Math.floor(Number(amount) || 0);
  if (!initAcc || n <= 0 || !canUseAccount(initAcc, user)) {
    notifyUser(userId, "Нет доступа к счёту или некорректная сумма.", "warn");
    return null;
  }

  const minBal = ignoreMin && user.isGM ? 0 : crownsToCurrency(BANK_FEES.minBalanceCrowns, currency);
  const checkMustKeep = a => {
    const other = CURRENCY_KEYS.filter(k => k !== currency).reduce((s, k) => s + currencyToCrowns(a.balances[k] ?? 0, k), 0);
    return other >= BANK_FEES.minBalanceCrowns ? 0 : minBal;
  };
  const initBal = Number(initAcc.balances[currency]) || 0;
  const initKeep = checkMustKeep(initAcc);
  if (initBal - n < initKeep) {
    notifyUser(userId, `Нельзя снять ${n} ${curAbbr(currency)}: на счёте должно оставаться минимум ${initKeep} ${curAbbr(currency)} (неснижаемый остаток 10 кр.).`, "warn");
    return null;
  }

  if (!canPersistBankLedger()) {
    notifyUser(userId, "Нет прав на сохранение банковского реестра (SETTINGS_MODIFY).", "warn");
    return null;
  }

  const actor = actorId ? game.actors.get(actorId) : null;
  if (!user.isGM && (!actor || !userOwnsAny(userId, actor))) {
    notifyUser(userId, "Выберите своего персонажа для получения наличных.", "warn");
    return null;
  }
  if (actor && !userOwnsAny(userId, actor)) {
    notifyUser(userId, `Нет прав на кошелёк «${actor.name}».`, "warn");
    return null;
  }

  // Сначала списываем со счёта и сохраняем банковский реестр, и только потом выдаём наличные (защита от дюпа при сбое записи)
  const ledger = bankLedger();
  const acc = ledger.accounts.find(a => a.id === accountId);
  const curBal = Number(acc?.balances?.[currency]) || 0;
  const mustKeep = acc ? checkMustKeep(acc) : Infinity;
  if (!acc || curBal - n < mustKeep) {
    notifyUser(userId, `Нельзя снять ${n} ${curAbbr(currency)}: недостаточно средств на счёте.`, "warn");
    return null;
  }

  acc.balances[currency] = curBal - n;
  const demiplaneWait = currencyToCrowns(n, currency) >= BANK_FEES.demiplaneThresholdCrowns;
  pushLog(acc, `Снято ${n} ${curAbbr(currency)}${actor ? ` → ${actor.name}` : ""}${demiplaneWait ? " (доставка из Демиплана!)" : ""}.`, actor?.name ?? "Ведущий");
  const saved = await saveBankLedger(ledger);
  if (!saved) {
    notifyUser(userId, "Не удалось сохранить банковский реестр — снятие отменено.", "warn");
    return null;
  }

  if (actor) {
    try {
      await actor.update({ [`system.money.${currency}`]: (Number(actor.system?.money?.[currency]) || 0) + n });
    } catch (err) {
      const rbLedger = bankLedger();
      const rbAcc = rbLedger.accounts.find(a => a.id === accountId);
      if (rbAcc) {
        rbAcc.balances[currency] = (Number(rbAcc.balances[currency]) || 0) + n;
        await saveBankLedger(rbLedger).catch(() => {});
      }
      throw err;
    }
  }

  if (demiplaneWait) {
    await utilPostCard(actor, "Крупное снятие (Демиплан-хранилище)",
      `<p>Счёт <b>${esc(acc.number)}</b>: запрошено снятие <b>${n} ${esc(curAbbr(currency))}</b> (≥ 500 кр.).</p><p class="hint">Требуется доставка из главного Демиплана-хранилища — отряду придётся подождать!</p>`,
      { icon: "fa-solid fa-landmark" });
  }
  return { account: acc, demiplaneWait };
}

async function execWriteCheck({ accountId, currency = "crowns", amount = 0, actorId = "", payableTo = "" }, userId) {
  const user = game.users.get(userId);
  if (!user) return null;
  if (!validCurrency(currency)) {
    notifyUser(userId, `Неизвестная валюта: ${currency}.`, "warn");
    return null;
  }
  const ledger = bankLedger();
  const acc = ledger.accounts.find(a => a.id === accountId);
  const actor = actorId ? game.actors.get(actorId) : null;
  const n = Math.floor(Number(amount) || 0);
  if (!acc || !actor || n <= 0 || !canUseAccount(acc, user)) {
    notifyUser(userId, "Нет доступа к счёту или некорректная сумма чека.", "warn");
    return null;
  }
  if (!userOwnsAny(userId, actor)) {
    notifyUser(userId, `Нет прав на персонажа «${actor.name}».`, "warn");
    return null;
  }

  const curBal = Number(acc.balances[currency]) || 0;
  const minBal = crownsToCurrency(BANK_FEES.minBalanceCrowns, currency);
  const totalOtherCrowns = CURRENCY_KEYS.filter(k => k !== currency).reduce((s, k) => s + currencyToCrowns(acc.balances[k] ?? 0, k), 0);
  const mustKeep = totalOtherCrowns >= BANK_FEES.minBalanceCrowns ? 0 : minBal;
  if (curBal - n < mustKeep) {
    notifyUser(userId, `Нельзя выписать чек на ${n} ${curAbbr(currency)}: на счёте должно оставаться минимум ${mustKeep} ${curAbbr(currency)} (неснижаемый остаток 10 кр.).`, "warn");
    return null;
  }

  acc.balances[currency] = curBal - n;
  const checkId = foundry.utils.randomID();
  const abbr = curAbbr(currency);
  const house = BANK_HOUSES[acc.bank] ?? BANK_HOUSES.vivaldi;
  const cleanPayable = String(payableTo ?? "").trim();

  ledger.issuedChecks ??= {};
  ledger.issuedChecks[checkId] = {
    id: checkId,
    accountId: acc.id,
    accountNumber: acc.number,
    bank: acc.bank,
    amount: n,
    currency,
    issuer: actor.name,
    payableTo: cleanPayable,
    issuedAt: game.time?.worldTime ?? 0,
    cashed: false
  };
  pushLog(acc, `Выписан чек на ${n} ${abbr}${cleanPayable ? ` (${cleanPayable})` : ""}.`, actor.name);
  if (!(await saveBankLedger(ledger))) {
    notifyUser(userId, "Не удалось сохранить банковский реестр — чек не выписан.", "warn");
    return null;
  }

  const checkData = {
    name: `Чек банка: ${n} ${abbr}`,
    type: "gear",
    img: CHECK_ICON,
    system: {
      category: "general",
      quantity: 1,
      weight: 0.01,
      cost: 0,
      availability: "rare",
      concealment: "tiny",
      effect: `Банковский чек (${house.label}, счёт ${acc.number}) на ${n} ${abbr}${cleanPayable ? ` · Получатель: ${cleanPayable}` : ""}.`,
      description: `<p>Заверенный Кровавой печатью чек <b>${esc(house.label)}</b> (счёт <code>${esc(acc.number)}</code>) на сумму <b>${n} ${esc(abbr)}</b>.</p>`
        + (cleanPayable ? `<p><b>Кому:</b> ${esc(cleanPayable)}</p>` : "")
        + `<p><b>Выписал:</b> ${esc(actor.name)}</p>`
    },
    flags: {
      [SYSTEM_ID]: {
        bankCheck: {
          id: checkId,
          accountId: acc.id,
          accountNumber: acc.number,
          bank: acc.bank,
          amount: n,
          currency,
          issuer: actor.name,
          payableTo: cleanPayable,
          cashed: false
        }
      }
    }
  };
  let item = null;
  try {
    [item] = await actor.createEmbeddedDocuments("Item", [checkData]);
    if (!item) throw new Error("Не удалось выдать предмет чека");
  } catch (err) {
    const rbLedger = bankLedger();
    const rbAcc = rbLedger.accounts.find(a => a.id === accountId);
    if (rbAcc) rbAcc.balances[currency] = (Number(rbAcc.balances[currency]) || 0) + n;
    if (rbLedger.issuedChecks) delete rbLedger.issuedChecks[checkId];
    await saveBankLedger(rbLedger).catch(() => {});
    throw err;
  }
  return { account: acc, item };
}

async function execCashCheck({ actorUuid, itemId, toAccountId = "" }, userId) {
  const user = game.users.get(userId);
  const actor = resolveActor(actorUuid);
  const item = actor?.items?.get(itemId);
  const chk = item?.flags?.vedmak?.bankCheck;
  if (!user || !actor || !item || !chk || chk.cashed) {
    if (userId) notifyUser(userId, "Чек не найден или уже обналичен.", "warn");
    return null;
  }
  if (!userOwnsAny(userId, actor)) {
    notifyUser(userId, `Нет прав на персонажа «${actor.name}».`, "warn");
    return null;
  }

  const ledger = bankLedger();
  const issued = chk.id ? ledger.issuedChecks?.[chk.id] : null;
  if (!issued || issued.cashed) {
    notifyUser(userId, "Чек не числится в банковском реестре или уже обналичен.", "warn");
    return null;
  }
  const currency = issued.currency;
  const amount = Math.max(0, Math.floor(Number(issued.amount) || 0));
  if (!validCurrency(currency) || amount <= 0) {
    notifyUser(userId, "Некорректные данные чека в реестре.", "warn");
    return null;
  }

  let targetAcc = null;
  if (toAccountId) {
    targetAcc = ledger.accounts.find(a => a.id === toAccountId) ?? null;
    if (!targetAcc || !canUseAccount(targetAcc, user)) {
      notifyUser(userId, "Счёт для зачисления чека не найден или недоступен.", "warn");
      return null;
    }
  }

  const abbr = curAbbr(currency);
  // Атомарно помечаем чек обналиченным в реестре ведущего (защита от дюпа/подделки)
  issued.cashed = true;
  issued.cashedBy = actor.name;
  issued.cashedAt = game.time?.worldTime ?? 0;

  if (targetAcc) {
    targetAcc.balances[currency] = (Number(targetAcc.balances[currency]) || 0) + amount;
    targetAcc.depositedAfterTick ??= {};
    targetAcc.depositedAfterTick[currency] = (Number(targetAcc.depositedAfterTick[currency]) || 0) + amount;
    pushLog(targetAcc, `Зачислен чек #${issued.accountNumber} на ${amount} ${abbr} (${actor.name}).`, actor.name);
  }
  if (!(await saveBankLedger(ledger))) {
    notifyUser(userId, "Не удалось сохранить банковский реестр — обналичивание отменено.", "warn");
    return null;
  }

  if (!targetAcc) {
    try {
      await actor.update({ [`system.money.${currency}`]: (Number(actor.system?.money?.[currency]) || 0) + amount });
    } catch (err) {
      const rbLedger = bankLedger();
      const rbIssued = chk.id ? rbLedger.issuedChecks?.[chk.id] : null;
      if (rbIssued) {
        rbIssued.cashed = false;
        delete rbIssued.cashedBy;
        delete rbIssued.cashedAt;
        await saveBankLedger(rbLedger).catch(() => {});
      }
      throw err;
    }
  }

  await item.update({
    name: `${item.name} [Обналичен]`,
    "flags.vedmak.bankCheck.cashed": true,
    "flags.vedmak.bankCheck.cashedBy": actor.name,
    "flags.vedmak.bankCheck.cashedAt": issued.cashedAt
  });

  await utilPostCard(actor, "Обналичивание чека",
    `<p>${esc(actor.name)} обналичил чек на <b>${amount} ${esc(abbr)}</b>${targetAcc ? " (зачислено на банковский счёт)" : " (в кошелёк)"}.</p>`,
    { icon: "fa-solid fa-money-check-dollar" });
  return { amount, currency, toAccountId };
}

async function execAddCoOwner({ accountId, actorId, feeCurrency = "crowns", waiveFee = false }, userId) {
  const user = game.users.get(userId);
  if (!user) return null;
  if (!validCurrency(feeCurrency)) {
    notifyUser(userId, `Неизвестная валюта комиссии: ${feeCurrency}.`, "warn");
    return null;
  }
  const ledger = bankLedger();
  const acc = ledger.accounts.find(a => a.id === accountId);
  const actor = game.actors.get(actorId);
  if (!acc || !actor || !canUseAccount(acc, user) || (!user.isGM && !isValidPlayerCoOwner(actor, user))) {
    notifyUser(userId, "Нет доступа к счёту или персонаж не найден.", "warn");
    return null;
  }
  acc.owners = Array.isArray(acc.owners) ? acc.owners : [...(acc.ownerIds ?? [])];
  if (acc.owners.includes(actor.id)) return acc;

  const allowWaive = Boolean(waiveFee) && user.isGM;
  const fee = allowWaive ? 0 : crownsToCurrency(BANK_FEES.jointLaterCrowns, feeCurrency);
  if (fee > 0) {
    const bal = Number(acc.balances[feeCurrency]) || 0;
    if (bal < fee) {
      notifyUser(userId, `На счёте не хватает ${fee} ${curAbbr(feeCurrency)} на комиссию (40 кр. за поднятие архивов).`, "warn");
      return null;
    }
    acc.balances[feeCurrency] = bal - fee;
  }
  acc.owners.push(actor.id);
  pushLog(acc, `Добавлен совладелец: ${actor.name} (Кровавая печать${fee ? `, комиссия ${fee} ${curAbbr(feeCurrency)}` : ""}).`, user.name);
  if (!(await saveBankLedger(ledger))) {
    notifyUser(userId, "Не удалось сохранить банковский реестр.", "warn");
    return null;
  }
  return acc;
}

async function execTakeLoan({ accountId, currency = "crowns", principal = 1000, feePct, note = "", termDays = 90 }, userId) {
  const user = game.users.get(userId);
  if (!user) return null;
  if (!validCurrency(currency)) {
    notifyUser(userId, `Неизвестная валюта займа: ${currency}.`, "warn");
    return null;
  }
  const ledger = bankLedger();
  const acc = ledger.accounts.find(a => a.id === accountId);
  const p = Math.max(100, Math.floor(Number(principal) || 0));
  if (!acc || !canUseAccount(acc, user)) {
    notifyUser(userId, "Нет доступа к банковскому счёту.", "warn");
    return null;
  }
  if (!user.isGM) {
    const { capCrowns, unpaidCrowns, availCrowns } = aggregateLoanTotals(acc, ledger, user);
    const reqCrowns = Math.round(currencyToCrowns(p, currency));
    if (unpaidCrowns + reqCrowns > capCrowns) {
      notifyUser(
        userId,
        `Превышен общий кредитный лимит по вашим счетам: доступно ещё ${availCrowns.toLocaleString("ru-RU")} кр. (лимит ${capCrowns.toLocaleString("ru-RU")} кр., текущий долг ${unpaidCrowns.toLocaleString("ru-RU")} кр.). Крупные займы оформляет ведущий.`,
        "warn"
      );
      return null;
    }
  }
  const ownerMahakam = (acc.owners ?? acc.ownerIds ?? []).some(id => isMahakamAlly(game.actors?.get(id)));
  const defaultPct = (ownerMahakam && ["vivaldi", "cianfanelli"].includes(acc.bank)) ? 5 : BANK_FEES.loanFeePct;
  const pct = user.isGM && feePct !== undefined && feePct !== null && Number.isFinite(Number(feePct))
    ? Math.max(0, Math.min(50, Number(feePct)))
    : defaultPct;
  const totalDue = Math.round(p * (1 + pct / 100));
  const issuedAt = game.time?.worldTime ?? 0;
  const daysTerm = Math.max(7, Math.min(365, Math.round(Number(termDays) || 90)));
  const loan = {
    id: foundry.utils.randomID(),
    currency,
    principal: p,
    feePct: pct,
    totalDue,
    paid: 0,
    issuedAt,
    dueAt: issuedAt + daysTerm * 86400,
    note: String(note ?? "").trim()
  };
  acc.loans ??= [];
  acc.loans.push(loan);
  acc.balances[currency] = (Number(acc.balances[currency]) || 0) + p;
  pushLog(acc, `Оформлен займ: +${p} ${curAbbr(currency)} (к возврату ${totalDue} ${curAbbr(currency)}, +${pct}%).`, user.name);
  if (!(await saveBankLedger(ledger))) {
    notifyUser(userId, "Не удалось сохранить банковский реестр.", "warn");
    return null;
  }
  return loan;
}

async function execRepayLoan({ accountId, loanId, amount = 0 }, userId) {
  const user = game.users.get(userId);
  if (!user) return null;
  const ledger = bankLedger();
  const acc = ledger.accounts.find(a => a.id === accountId);
  const loan = acc?.loans?.find(l => l.id === loanId);
  if (!acc || !loan || !canUseAccount(acc, user)) {
    notifyUser(userId, "Нет доступа к счёту или займ не найден.", "warn");
    return null;
  }
  if (!validCurrency(loan.currency)) return null;
  const rem = Math.max(0, loan.totalDue - (loan.paid || 0));
  const pay = Math.min(rem, Math.max(0, Math.floor(Number(amount) || rem)));
  const bal = Number(acc.balances[loan.currency]) || 0;
  if (pay <= 0 || bal < pay) {
    notifyUser(userId, `На счёте недостаточно средств для погашения ${pay} ${curAbbr(loan.currency)}.`, "warn");
    return null;
  }
  acc.balances[loan.currency] = bal - pay;
  loan.paid = (loan.paid || 0) + pay;
  pushLog(acc, `Погашение займа: −${pay} ${curAbbr(loan.currency)} (остаток долга: ${loan.totalDue - loan.paid}).`, user.name);
  if (!(await saveBankLedger(ledger))) {
    notifyUser(userId, "Не удалось сохранить банковский реестр.", "warn");
    return null;
  }
  return loan;
}

async function execAddInvestment({ accountId, name, currency = "crowns", amount = 1000, note = "" }, userId) {
  const user = game.users.get(userId);
  if (!user) return null;
  if (!validCurrency(currency)) {
    notifyUser(userId, `Неизвестная валюта инвестиции: ${currency}.`, "warn");
    return null;
  }
  const ledger = bankLedger();
  const acc = ledger.accounts.find(a => a.id === accountId);
  const n = Math.max(100, Math.floor(Number(amount) || 0));
  if (!acc || !canUseAccount(acc, user)) {
    notifyUser(userId, "Нет доступа к банковскому счёту.", "warn");
    return null;
  }
  const bal = Number(acc.balances[currency]) || 0;
  if (bal < n) {
    notifyUser(userId, `На счёте недостаточно средств (${bal} ${curAbbr(currency)}).`, "warn");
    return null;
  }
  acc.balances[currency] = bal - n;
  const inv = {
    id: foundry.utils.randomID(),
    name: String(name || "Торговое предприятие").trim(),
    currency,
    amount: n,
    startedAt: game.time?.worldTime ?? 0,
    note: String(note ?? "").trim()
  };
  acc.investments ??= [];
  acc.investments.push(inv);
  pushLog(acc, `Инвестиция «${inv.name}»: −${n} ${curAbbr(currency)}.`, user.name);
  if (!(await saveBankLedger(ledger))) {
    notifyUser(userId, "Не удалось сохранить банковский реестр.", "warn");
    return null;
  }
  return inv;
}

async function execInvestmentDividend({ accountId, invId, outcomeKey = "good" }, userId) {
  const user = game.users.get(userId);
  if (!user?.isGM) return null;
  const ledger = bankLedger();
  const acc = ledger.accounts.find(a => a.id === accountId);
  const inv = acc?.investments?.find(x => x.id === invId);
  const out = INVESTMENT_OUTCOMES[outcomeKey] ?? INVESTMENT_OUTCOMES.good;
  if (!acc || !inv || !validCurrency(inv.currency)) return null;
  const delta = Math.round((inv.amount * out.pct) / 100);
  if (delta >= 0) {
    acc.balances[inv.currency] = (Number(acc.balances[inv.currency]) || 0) + delta;
  } else {
    inv.amount = Math.max(0, inv.amount + delta);
  }
  pushLog(acc, `Дивиденды «${inv.name}» (${out.label}): ${delta >= 0 ? `+${delta}` : delta} ${curAbbr(inv.currency)}.`, "Ведущий");
  if (!(await saveBankLedger(ledger))) {
    notifyUser(userId, "Не удалось сохранить банковский реестр.", "warn");
    return null;
  }
  return { inv, delta, outcome: out };
}

async function execPayEstate({ accountId, crowns = 0, estateName = "", onBehalfOfUserId = "" }, userId) {
  const caller = game.users.get(userId);
  const actorUser = (caller?.isGM && onBehalfOfUserId) ? (game.users.get(onBehalfOfUserId) ?? caller) : caller;
  const ledger = bankLedger();
  const acc = ledger.accounts.find(a => a.id === accountId);
  const n = Math.max(0, Math.floor(Number(crowns) || 0));
  if (!acc || n <= 0 || !canUseAccount(acc, actorUser)) {
    if (actorUser) notifyUser(actorUser.id, "Нет доступа к привязанному банковскому счёту.", "warn");
    return null;
  }
  const bal = Number(acc.balances.crowns) || 0;
  if (bal < n) {
    notifyUser(actorUser.id, `На счёте «${acc.number}» не хватает крон для оплаты содержания (${bal} из ${n} кр.).`, "warn");
    return null;
  }
  acc.balances.crowns = bal - n;
  pushLog(acc, `Оплата содержания владения «${estateName}»: −${n} кр.`, actorUser.name);
  if (!(await saveBankLedger(ledger))) {
    notifyUser(actorUser.id, "Не удалось сохранить банковский реестр.", "warn");
    return null;
  }
  return { paid: n, remaining: acc.balances.crowns };
}

/* --------------------- Публичный API --------------------- */

export async function openBankAccount(params) {
  return asGM("bankOp", { op: "open", params });
}
export async function depositToBank(params) {
  return asGM("bankOp", { op: "deposit", params });
}
export async function withdrawFromBank(params) {
  return asGM("bankOp", { op: "withdraw", params });
}
export async function writeBankCheck(params) {
  return asGM("bankOp", { op: "check", params });
}
export async function cashBankCheck(actor, item, { toAccountId = "" } = {}) {
  const params = { actorUuid: actor.uuid, itemId: item.id, toAccountId };
  return asGM("bankOp", { op: "cashCheck", params });
}
export async function addBankCoOwner(params) {
  return asGM("bankOp", { op: "coOwner", params });
}
export async function takeBankLoan(params) {
  return asGM("bankOp", { op: "loan", params });
}
export async function repayBankLoan(params) {
  return asGM("bankOp", { op: "repayLoan", params });
}
export async function addBankInvestment(params) {
  return asGM("bankOp", { op: "invest", params });
}
export async function applyInvestmentDividend(params) {
  return game.user.isGM ? asGM("bankOp", { op: "dividend", params }) : refuse("Начислять дивиденды может только ведущий.");
}
export async function payEstateFromBank(accountId, crowns, estateName, { onBehalfOfUserId = "" } = {}) {
  const params = { accountId, crowns, estateName, onBehalfOfUserId };
  return asGM("bankOp", { op: "payEstate", params });
}

async function computeMonthlyInterest({ apply = true } = {}) {
  const mode = bankInterestMode();
  const ledger = bankLedger();
  const now = game.time?.worldTime ?? 0;
  const rows = [];
  let totalCreditedCrowns = 0;

  for (const acc of ledger.accounts) {
    const gains = [];
    for (const cur of CURRENCY_KEYS) {
      const calc = monthlyInterestFor(acc, cur, mode);
      if (calc.interest > 0) {
        gains.push(calc);
        totalCreditedCrowns += Math.round(currencyToCrowns(calc.interest, cur));
        if (apply) {
          acc.balances[cur] = (Number(acc.balances[cur]) || 0) + calc.interest;
        }
      }
    }
    if (apply) {
      acc.depositedAfterTick = {};
      acc.lastInterestAt = now;
      if (gains.length) {
        const text = gains.map(g => `+${g.interest} ${curAbbr(g.currency)} (${g.ratePct}%)`).join(", ");
        pushLog(acc, `Начислены месячные проценты: ${text}.`, "Банк");
      }
    }
    rows.push({ accountId: acc.id, number: acc.number, bank: acc.bank, gains });
  }

  if (apply) {
    if (!(await saveBankLedger(ledger))) return null;
    const nonEmpty = rows.filter(r => r.gains.length);
    if (nonEmpty.length) {
      const html = nonEmpty.map(r => `<li><b>${esc(r.number)}</b>: ${r.gains.map(g => `+${g.interest} ${esc(curAbbr(g.currency))} (${g.ratePct}%)`).join(", ")}</li>`).join("");
      await utilPostCard(null, "Континентальный банк: проценты за месяц", `<ul>${html}</ul>`, { icon: "fa-solid fa-landmark" });
    }
  }
  return { mode, rows, totalCreditedCrowns };
}

async function execAccrueMonthlyInterest({ apply = true }, userId) {
  const user = game.users.get(userId);
  if (apply && !user?.isGM) return null;
  return computeMonthlyInterest({ apply: Boolean(apply) });
}

/**
 * Рассчитать (и при `apply = true` начислить) месячные проценты по всем счетам мира.
 * Исключает заёмные средства и суммы, внесённые внутри текущего месяца!
 */
export async function accrueMonthlyBankInterest({ apply = true } = {}) {
  if (!apply) return computeMonthlyInterest({ apply: false });
  if (!game.user.isGM) return refuse("Начислять месячные проценты может только ведущий.");
  return asGM("bankOp", { op: "accrueInterest", params: { apply: true } });
}

export async function handleBankOp({ op, params }, userId) {
  if (!ccEnabled("continentalBank")) {
    notifyUser(userId, "Модуль «Континентальный банк» выключен в настройках мира.", "warn");
    return null;
  }
  const handlers = {
    open: execOpenAccount,
    deposit: execDeposit,
    withdraw: execWithdraw,
    check: execWriteCheck,
    cashCheck: execCashCheck,
    coOwner: execAddCoOwner,
    loan: execTakeLoan,
    repayLoan: execRepayLoan,
    invest: execAddInvestment,
    dividend: execInvestmentDividend,
    payEstate: execPayEstate,
    accrueInterest: execAccrueMonthlyInterest
  };
  return handlers[op]?.(params ?? {}, userId) ?? null;
}

export { isMahakamAlly, accountSummary, accountTierFor, interestRateFor, monthlyInterestFor };
