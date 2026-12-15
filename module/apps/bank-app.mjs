// Окно «Континентальный банк» (ApplicationV2, стиль «Гравюра»).
// Доступно из кошелька персонажа (фильтр по счетам героя) и из шапки GmScreen (весь реестр счетов мира).

import { esc, refuse, partyActors } from "../util.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { CURRENCY_KEYS, currencies, moneySetting, worldCurrency } from "../config/money.mjs";
import {
  BANK_HOUSES, BANK_FEES, BANK_INTEREST_MODES, INVESTMENT_OUTCOMES, DEMIPLANE_HEIST_GUIDE,
  crownsToCurrency, currencyToCrowns, accountTierFor, interestRateFor, monthlyInterestFor, accountSummary
} from "../config/banking.mjs";
import {
  bankLedger, bankInterestMode, openBankAccount, depositToBank, withdrawFromBank,
  writeBankCheck, addBankCoOwner, takeBankLoan, repayBankLoan, addBankInvestment,
  applyInvestmentDividend, accrueMonthlyBankInterest, isMahakamAlly,
  maxPlayerLoanCrowns, availablePlayerLoanCrowns
} from "../campaign/banking.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

function selectableBankHeroes() {
  const all = partyActors();
  return game.user.isGM ? all : all.filter(a => a.isOwner);
}

export class BankApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-bank",
    classes: ["vedmak", "vedmak-dialog", "vd-bank-app"],
    window: { title: "Континентальный банк", icon: "fa-solid fa-landmark", resizable: true },
    position: { width: 920, height: 660 },
    actions: {
      pickAccount: BankApp.#onPickAccount,
      openAccount: BankApp.#onOpenAccount,
      deposit: BankApp.#onDeposit,
      withdraw: BankApp.#onWithdraw,
      writeCheck: BankApp.#onWriteCheck,
      addCoOwner: BankApp.#onAddCoOwner,
      takeLoan: BankApp.#onTakeLoan,
      repayLoan: BankApp.#onRepayLoan,
      addInvestment: BankApp.#onAddInvestment,
      dividends: BankApp.#onDividends,
      accrueMonth: BankApp.#onAccrueMonth,
      heistGuide: BankApp.#onHeistGuide
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/bank.hbs", scrollable: [".vd-bank-list", ".vd-bank-detail"] }
  };

  // ВАЖНО (Foundry v14): не использовать имя `this.state`!
  bankState = { selectedId: "", filterActorId: "" };

  static open({ actor = null, placeName = "", realmId = "" } = {}) {
    if (!ccEnabled("continentalBank")) return refuse("Модуль «Континентальный банк» выключен в настройках мира.");
    const app = foundry.applications.instances.get("vedmak-bank") ?? new BankApp();
    app.bankState.filterActorId = actor?.id ?? "";
    if (placeName || realmId) {
      const hint = `${placeName} ${realmId}`.toLowerCase();
      const prefBank = /туссент|боклер|toussaint|нильфгаард|nilfgaard|виковаро/.test(hint) ? "cianfanelli"
        : /махакам|аэдирн|венгерберг|mahakam|aedirn/.test(hint) ? "giancardi"
        : "vivaldi";
      const match = bankLedger().accounts.find(a => a.bank === prefBank);
      if (match) app.bankState.selectedId = match.id;
    }
    app.render({ force: true });
    return app;
  }

  static refresh() {
    foundry.applications.instances.get("vedmak-bank")?.render();
  }

  async _prepareContext() {
    const gm = game.user.isGM;
    const mode = bankInterestMode();
    const wCur = worldCurrency();
    const all = bankLedger().accounts;
    const visible = all.filter(acc => {
      const accOwners = acc.owners ?? acc.ownerIds ?? [];
      if (this.bankState.filterActorId && !accOwners.includes(this.bankState.filterActorId)) return false;
      if (gm) return true;
      return accOwners.some(id => game.actors.get(id)?.isOwner);
    });

    if (!visible.some(a => a.id === this.bankState.selectedId)) {
      this.bankState.selectedId = visible[0]?.id ?? "";
    }

    const accounts = visible.map(acc => {
      const house = BANK_HOUSES[acc.bank] ?? BANK_HOUSES.vivaldi;
      const sum = accountSummary(acc, mode);
      const inWorld = Math.round(sum.totalCrowns / (wCur.rate || 1));
      return {
        ...acc,
        houseLabel: house.label,
        houseIcon: house.icon,
        houseColor: house.color,
        tierLabel: sum.tier.label,
        ratePct: sum.ratePct,
        totalLabel: `${inWorld.toLocaleString("ru-RU")} ${wCur.abbr}`,
        selected: acc.id === this.bankState.selectedId
      };
    });

    const curRaw = visible.find(a => a.id === this.bankState.selectedId) ?? null;
    let current = null;
    if (curRaw) {
      const house = BANK_HOUSES[curRaw.bank] ?? BANK_HOUSES.vivaldi;
      const sum = accountSummary(curRaw, mode);
      const curList = currencies();
      const balances = curList.map(c => {
        const val = Number(curRaw.balances?.[c.key]) || 0;
        const balTier = accountTierFor(val, c.key);
        const balRate = interestRateFor(balTier, mode);
        const calc = monthlyInterestFor(curRaw, c.key, mode);
        return {
          key: c.key, label: c.label, abbr: c.abbr, value: val, valueText: val.toLocaleString("ru-RU"),
          tierLabel: balTier.label, ratePct: balRate, nextInterest: calc.interest,
          pendingMonth: val > 0 && calc.interest === 0 && calc.intraMonth > 0
        };
      });
      const owners = (curRaw.owners ?? curRaw.ownerIds ?? []).map(id => game.actors.get(id)?.name ?? id);
      const loans = (curRaw.loans ?? []).map(l => ({
        ...l,
        abbr: moneySetting().list?.[l.currency]?.abbr ?? "кр.",
        remaining: Math.max(0, l.totalDue - (l.paid || 0)),
        paidOff: (l.totalDue - (l.paid || 0)) <= 0
      }));
      const investments = (curRaw.investments ?? []).map(inv => ({
        ...inv,
        abbr: moneySetting().list?.[inv.currency]?.abbr ?? "кр."
      }));
      current = {
        ...curRaw,
        houseLabel: house.label,
        houseIcon: house.icon,
        houseColor: house.color,
        tierLabel: sum.tier.label,
        ratePct: sum.ratePct,
        totalCrowns: sum.totalCrowns.toLocaleString("ru-RU"),
        ownersText: owners.join(", ") || "—",
        balances,
        loans,
        investments,
        // Старые записи журнала: «вклад 5200 кр.» + точка фразы давали «кр..»
        log: (curRaw.log ?? []).map(l => ({ ...l, text: String(l.text ?? "").replace(/\.\.$/, ".") }))
      };
    }

    return {
      gm,
      modeLabel: BANK_INTEREST_MODES[mode]?.label ?? mode,
      mahakamAlly: (curRaw?.owners ?? curRaw?.ownerIds ?? []).some(id => isMahakamAlly(game.actors?.get(id))),
      filterActorName: this.bankState.filterActorId ? (game.actors.get(this.bankState.filterActorId)?.name ?? "") : "",
      accounts,
      current
    };
  }

  static #onPickAccount(event, target) {
    this.bankState.selectedId = target.closest("[data-account-id]")?.dataset.accountId ?? "";
    this.render();
  }

  static async #onOpenAccount() {
    const heroes = selectableBankHeroes();
    if (!heroes.length && !game.user.isGM) return refuse("Нет принадлежащего вам персонажа для открытия счёта.");
    const curOpts = currencies().map(c => `<option value="${esc(c.key)}">${esc(c.label)} (${esc(c.abbr)})</option>`).join("");
    const bankOpts = Object.values(BANK_HOUSES).map(b => `<option value="${esc(b.key)}">${esc(b.label)} (${esc(b.city)})</option>`).join("");
    const filterMatches = heroes.some(h => h.id === this.bankState.filterActorId);
    const ownerChks = heroes.map((h, idx) => `<label class="vd-cb-chk"><input type="checkbox" name="owner" value="${esc(h.id)}"${(filterMatches ? h.id === this.bankState.filterActorId : idx === 0) ? " checked" : ""}> ${esc(h.name)}</label>`).join("");

    const picked = await DialogV2.wait({
      window: { title: "Открыть банковский счёт", icon: "fa-solid fa-landmark" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 480 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Открытие: <b>50 кр.</b> · мин. остаток: <b>10 кр.</b> · совладелец при открытии: <b>+20 кр./чел.</b> Выдаётся Кровавая печать.</p>
        <div class="form-group"><label>Банковский дом</label><select name="bank">${bankOpts}</select></div>
        <div class="form-group"><label>Отделение (город)</label><input type="text" name="branch" placeholder="Новиград, Боклер, Горс Велен…"></div>
        <div class="form-group"><label>Валюта вклада</label><select name="currency">${curOpts}</select></div>
        <div class="form-group"><label>Начальный вклад</label><input type="number" name="deposit" value="100" min="10"></div>
        <div class="form-group"><label>Владельцы счёта</label><div style="display:flex;flex-wrap:wrap;gap:6px">${ownerChks || `<span class="hint">Нет героев партии</span>`}</div></div>
        ${game.user.isGM ? `<label class="vd-cb-chk"><input type="checkbox" name="waive"> Ведущий: открыть без списания с кошелька</label>` : ""}
      </div>`,
      buttons: [
        {
          action: "ok", label: "Открыть счёт", default: true,
          callback: (e, btn) => {
            const f = btn.form.elements;
            const ownerIds = [...btn.form.querySelectorAll('input[name="owner"]:checked')].map(el => el.value);
            return {
              bank: f.bank.value,
              branch: f.branch.value.trim(),
              currency: f.currency.value,
              initialDeposit: Number(f.deposit.value) || 10,
              ownerIds,
              payFromActorId: ownerIds[0] ?? "",
              waiveFees: !!f.waive?.checked
            };
          }
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const acc = await openBankAccount(picked);
    if (acc?.id) {
      this.bankState.selectedId = acc.id;
      this.render();
    }
  }

  static async #onDeposit() {
    if (!this.bankState.selectedId) return;
    const heroes = selectableBankHeroes();
    if (!heroes.length && !game.user.isGM) return refuse("Нет принадлежащего вам персонажа для внесения средств.");
    const curOpts = currencies().map(c => `<option value="${esc(c.key)}">${esc(c.label)} (${esc(c.abbr)})</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Внести средства на счёт", icon: "fa-solid fa-arrow-down" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Из кошелька персонажа</label><select name="actorId">${game.user.isGM ? `<option value="">— начислить напрямую (ГМ) —</option>` : ""}${heroes.map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`).join("")}</select></div>
        <div class="form-group"><label>Валюта</label><select name="currency">${curOpts}</select></div>
        <div class="form-group"><label>Сумма</label><input type="number" name="amount" value="100" min="1" autofocus></div>
      </div>`,
      buttons: [
        { action: "ok", label: "Внести", default: true,
          callback: (e, btn) => ({ actorId: btn.form.elements.actorId.value, currency: btn.form.elements.currency.value, amount: Number(btn.form.elements.amount.value) || 0 }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel" || !picked.amount) return;
    await depositToBank({ accountId: this.bankState.selectedId, ...picked });
    this.render();
  }

  static async #onWithdraw() {
    if (!this.bankState.selectedId) return;
    const heroes = selectableBankHeroes();
    if (!heroes.length && !game.user.isGM) return refuse("Нет принадлежащего вам персонажа для снятия наличных.");
    const curOpts = currencies().map(c => `<option value="${esc(c.key)}">${esc(c.label)} (${esc(c.abbr)})</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Снять наличные со счёта", icon: "fa-solid fa-arrow-up" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 430 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">При снятии от <b>500 крон</b> требуется доставка из Демиплана-хранилища. На счёте должен остаться минимум <b>10 крон</b>.</p>
        <div class="form-group"><label>В кошелёк персонажа</label><select name="actorId">${heroes.map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`).join("")}${game.user.isGM ? `<option value="">— без кошелька (списать) —</option>` : ""}</select></div>
        <div class="form-group"><label>Валюта</label><select name="currency">${curOpts}</select></div>
        <div class="form-group"><label>Сумма</label><input type="number" name="amount" value="100" min="1" autofocus></div>
      </div>`,
      buttons: [
        { action: "ok", label: "Снять", default: true,
          callback: (e, btn) => ({ actorId: btn.form.elements.actorId.value, currency: btn.form.elements.currency.value, amount: Number(btn.form.elements.amount.value) || 0 }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel" || !picked.amount) return;
    await withdrawFromBank({ accountId: this.bankState.selectedId, ...picked });
    this.render();
  }

  static async #onWriteCheck() {
    if (!this.bankState.selectedId) return;
    const heroes = selectableBankHeroes();
    if (!heroes.length) return refuse("Нет персонажа для получения предмета «Чек банка».");
    const curOpts = currencies().map(c => `<option value="${esc(c.key)}">${esc(c.label)} (${esc(c.abbr)})</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Выписать банковский чек", icon: "fa-solid fa-money-check-dollar" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Сумма списывается со счёта; в инвентарь добавляется реальный предмет <b>«Чек банка»</b> (0,01 кг), который можно передать или обналичить.</p>
        <div class="form-group"><label>Кто выписывает (получит предмет)</label><select name="actorId">${heroes.map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`).join("")}</select></div>
        <div class="form-group"><label>Валюта</label><select name="currency">${curOpts}</select></div>
        <div class="form-group"><label>Сумма чека</label><input type="number" name="amount" value="500" min="1" autofocus></div>
        <div class="form-group"><label>Получатель (необязательно)</label><input type="text" name="payableTo" placeholder="На предъявителя / имя НИП"></div>
      </div>`,
      buttons: [
        { action: "ok", label: "Выписать чек", default: true,
          callback: (e, btn) => ({
            actorId: btn.form.elements.actorId.value,
            currency: btn.form.elements.currency.value,
            amount: Number(btn.form.elements.amount.value) || 0,
            payableTo: btn.form.elements.payableTo.value.trim()
          }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel" || !picked.amount) return;
    await writeBankCheck({ accountId: this.bankState.selectedId, ...picked });
    this.render();
  }

  static async #onAddCoOwner() {
    if (!this.bankState.selectedId) return;
    const acc = bankLedger().accounts.find(a => a.id === this.bankState.selectedId);
    const accOwners = acc?.owners ?? acc?.ownerIds ?? [];
    const pool = partyActors().filter(h => !accOwners.includes(h.id));
    if (!pool.length) return ui.notifications.info("Все герои партии уже являются совладельцами этого счёта.");
    const picked = await DialogV2.wait({
      window: { title: "Добавить совладельца (40 кр.)", icon: "fa-solid fa-user-plus" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Добавление совладельца после открытия стоит <b>40 крон</b> (поднятие архивов Кровавой печати).</p>
        <div class="form-group"><label>Новый совладелец</label><select name="actorId">${pool.map(h => `<option value="${esc(h.id)}">${esc(h.name)}</option>`).join("")}</select></div>
      </div>`,
      buttons: [
        { action: "ok", label: "Добавить (40 кр.)", default: true, callback: (e, btn) => btn.form.elements.actorId.value },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    await addBankCoOwner({ accountId: this.bankState.selectedId, actorId: picked });
    this.render();
  }

  static async #onTakeLoan() {
    if (!this.bankState.selectedId) return;
    const acc = bankLedger().accounts.find(a => a.id === this.bankState.selectedId);
    const mahakam = (acc?.owners ?? acc?.ownerIds ?? []).some(id => isMahakamAlly(game.actors?.get(id)));
    const curOpts = currencies().map(c => `<option value="${esc(c.key)}">${esc(c.label)} (${esc(c.abbr)})</option>`).join("");
    const limitHint = !game.user.isGM && acc
      ? `<p class="hint">Доступный кредитный лимит счёта: <b>${availablePlayerLoanCrowns(acc).toLocaleString("ru-RU")} кр.</b> из ${maxPlayerLoanCrowns(acc).toLocaleString("ru-RU")} кр. (более крупные займы оформляет ведущий).</p>`
      : "";
    const picked = await DialogV2.wait({
      window: { title: "Оформить банковский займ", icon: "fa-solid fa-file-signature" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 450 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Займы кратны <b>100 / 1 000 / 10 000</b>. Стандартная ставка: <b>+10%</b>. Заёмные средства <b>не приносят проценты</b> по вкладу!</p>
        ${limitHint}
        ${mahakam ? `<p class="vd-ok-pill">Союзник Махакама (+11): доступна льготная ставка в банках Вивальди / Чианфанелли!</p>` : ""}
        <div class="form-group"><label>Валюта</label><select name="currency">${curOpts}</select></div>
        <div class="form-group"><label>Сумма займа</label><input type="number" name="principal" value="1000" min="100" step="100"></div>
        <div class="form-group"><label>Процент займа (%)</label><input type="number" name="feePct" value="${mahakam ? 5 : 10}" min="0" max="50"${game.user.isGM ? "" : " readonly"}></div>
        <div class="form-group"><label>Цель / примечание</label><input type="text" name="note" placeholder="Покупка дома, снаряжение…"></div>
      </div>`,
      buttons: [
        { action: "ok", label: "Оформить займ", default: true,
          callback: (e, btn) => ({
            currency: btn.form.elements.currency.value,
            principal: Number(btn.form.elements.principal.value) || 1000,
            feePct: Number(btn.form.elements.feePct.value) ?? 10,
            note: btn.form.elements.note.value.trim()
          }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    await takeBankLoan({ accountId: this.bankState.selectedId, ...picked });
    this.render();
  }

  static async #onRepayLoan(event, target) {
    const loanId = target.closest("[data-loan-id]")?.dataset.loanId;
    if (!this.bankState.selectedId || !loanId) return;
    await repayBankLoan({ accountId: this.bankState.selectedId, loanId });
    this.render();
  }

  static async #onAddInvestment() {
    if (!this.bankState.selectedId) return;
    const curOpts = currencies().map(c => `<option value="${esc(c.key)}">${esc(c.label)} (${esc(c.abbr)})</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: "Инвестиция в предприятие", icon: "fa-solid fa-chart-line" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Предприятие / дело</label><input type="text" name="name" placeholder="Винодельня Туссента / Новиградская верфь…" required autofocus></div>
        <div class="form-group"><label>Валюта</label><select name="currency">${curOpts}</select></div>
        <div class="form-group"><label>Сумма вложения (100 / 1 000 / 10 000)</label><input type="number" name="amount" value="1000" min="100" step="100"></div>
      </div>`,
      buttons: [
        { action: "ok", label: "Вложить", default: true,
          callback: (e, btn) => ({ name: btn.form.elements.name.value.trim(), currency: btn.form.elements.currency.value, amount: Number(btn.form.elements.amount.value) || 1000 }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel" || !picked.name) return;
    await addBankInvestment({ accountId: this.bankState.selectedId, ...picked });
    this.render();
  }

  static async #onDividends(event, target) {
    if (!game.user.isGM) return;
    const invId = target.closest("[data-inv-id]")?.dataset.invId;
    if (!this.bankState.selectedId || !invId) return;
    const opts = Object.values(INVESTMENT_OUTCOMES).map(o => `<option value="${esc(o.key)}">${esc(o.label)}</option>`).join("");
    const outcomeKey = await DialogV2.prompt({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Исход месяца для предприятия", icon: "fa-solid fa-coins" },
      content: `<div class="form-group"><label>Результат месяца</label><select name="out">${opts}</select></div>`,
      ok: { label: "Начислить", callback: (e, btn) => btn.form.elements.out.value },
      rejectClose: false
    });
    if (!outcomeKey) return;
    await applyInvestmentDividend({ accountId: this.bankState.selectedId, invId, outcomeKey });
    this.render();
  }

  static async #onAccrueMonth() {
    if (!game.user.isGM) return;
    await accrueMonthlyBankInterest({ apply: true });
    this.render();
  }

  static async #onHeistGuide() {
    if (!game.user?.isGM) return refuse("Шпаргалка по ограблению банка доступна только ведущему.");
    const html = DEMIPLANE_HEIST_GUIDE.map(s => `<div class="vd-cb-box"><b>${esc(s.title)}</b><p class="vd-cb-text">${esc(s.text)}</p></div>`).join("");
    await DialogV2.wait({
      window: { title: "Шпаргалка ГМа: Ограбление и Демиплан-хранилище", icon: "fa-solid fa-vault" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 540 },
      content: `<div style="display:flex;flex-direction:column;gap:8px">${html}</div>`,
      buttons: [{ action: "ok", label: "Понятно", default: true }],
      rejectClose: false
    });
  }
}
