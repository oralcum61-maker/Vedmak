// Окно «Осада владения» (SiegeApp, модуль #5 — Массовые сражения и осады, ApplicationV2 + Общий стол).
// Пошаговый мастер 3 фаз, отряды по 100 ПЗ, осадная техника, Вражеский командир (+2/+2, дуэль 1v1, массовое бегство СЛ 18),
// 4 Геройские роли (броски реальных навыков персонажей) и синхронизация потерь/повреждений обратно на актёр `estate`.

import { esc, refuse, partyActors, postCard as utilPostCard } from "../util.mjs";
import { rollD10 } from "../dice/check.mjs";
import { shareView, closeView, viewerContext, wireViewer, viewerClosed } from "./shared-view.mjs";
import {
  SIEGE_PHASES, SIEGE_ENGINES, HEROIC_ROLES,
  mobDiceCount, mobDamageFormula, trebuchetFiresThisRound, effectiveSquadStats,
  applySquadDamage, evaluateRoutRoll, createSiegeSquad, buildDefenseFromEstate, generateAssaultByRank
} from "../army/siege-rules.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class SiegeApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-siege",
    classes: ["vedmak", "vedmak-dialog", "vd-siege-app"],
    window: { title: "Осада владения", icon: "fa-solid fa-chess-rook", resizable: true },
    position: { width: 1040, height: 740 },
    actions: {
      nextPhase: SiegeApp.#onNextPhase,
      generateAssault: SiegeApp.#onGenerateAssault,
      loadEstate: SiegeApp.#onLoadEstate,
      addSquad: SiegeApp.#onAddSquad,
      squadAttack: SiegeApp.#onSquadAttack,
      squadDamage: SiegeApp.#onSquadDamage,
      squadRout: SiegeApp.#onSquadRout,
      engineAct: SiegeApp.#onEngineAct,
      engineCounter: SiegeApp.#onEngineCounter,
      triggerTraps: SiegeApp.#onTriggerTraps,
      commanderDuel: SiegeApp.#onCommanderDuel,
      commanderKill: SiegeApp.#onCommanderKill,
      heroRoleAct: SiegeApp.#onHeroRoleAct,
      finishSiege: SiegeApp.#onFinishSiege,
      showAll: SiegeApp.#onShowAll
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/siege.hbs", scrollable: [".vd-sg-scroll"] }
  };

  // ВАЖНО (Foundry v14): никогда не называть поле `this.state`!
  siegeState = null;
  viewer = false;
  snapshot = null;
  viewHost = "";
  canAct = false;
  showAll = false;
  session = "";
  #busy = false;
  #heroBusy = new Set();

  constructor(options = {}) {
    super(options);
    this.viewer = !!options.viewer;
    this.session = foundry.utils.randomID();
    if (!this.viewer) this.#resetState(null);
  }

  #resetState(estate = null) {
    if (this.rendered && !this.viewer && this.session) closeView("siege", this);
    this.session = foundry.utils.randomID();
    this.#heroBusy.clear();
    const def = buildDefenseFromEstate(estate);
    const assault = generateAssaultByRank(def.rank, { hasMoat: def.hasMoat });
    this.siegeState = {
      round: 1,
      phase: 1,
      pausedForDuel: false,
      wardsBonus: 0,
      estateUuid: def.estateUuid,
      estateName: def.estateName,
      rank: def.rank,
      sr: def.sr,
      wallSp: def.wallSp, wallHp: def.wallHp, wallMaxHp: def.wallMaxHp, wallFortId: def.wallFortId, wallLabel: def.wallLabel,
      doorsSp: def.doorsSp, doorsHp: def.doorsHp, doorsMaxHp: def.doorsMaxHp, doorsFortId: def.doorsFortId,
      hasPortcullis: def.hasPortcullis,
      hasMoat: def.hasMoat,
      hasWatchtowers: def.hasWatchtowers,
      hasMurderHoles: def.hasMurderHoles,
      hasScryingSanctum: def.hasScryingSanctum,
      hasInfirmary: def.hasInfirmary,
      traps: def.traps,
      initialGuards: def.initialGuards,
      commander: assault.commander,
      tierLabel: assault.tierLabel,
      attackers: assault.attackers,
      defenders: def.defenders,
      heroActed: {},
      log: [`Осада «${def.estateName}» началась (${assault.tierLabel}).`]
    };
  }

  static open(opts = {}) {
    if (!game.user.isGM && !opts.viewer) return refuse("Осаду владения ведёт только ведущий.");
    const { estateUuid = "" } = opts;
    const app = foundry.applications.instances.get("vedmak-siege") ?? new SiegeApp();
    if (estateUuid && !app.viewer) {
      const est = fromUuidSync(estateUuid);
      if (est?.type === "estate") app.#resetState(est);
    }
    if (!app.session && !app.viewer) app.session = foundry.utils.randomID();
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    if (this.viewer) {
      const ctx = viewerContext(this);
      if (Array.isArray(ctx.heroes)) {
        ctx.heroes = ctx.heroes.map(h => {
          const actor = game.actors.get(h.id) ?? (h.uuid ? fromUuidSync(h.uuid) : null);
          return { ...h, canActHero: !!ctx.viewCanAct && !!actor && (game.user.isGM || actor.isOwner) };
        });
      }
      return ctx;
    }
    const s = this.siegeState;
    const gm = game.user.isGM;
    const phaseCfg = SIEGE_PHASES.find(p => p.num === s.phase) ?? SIEGE_PHASES[0];
    const estates = game.actors.filter(a => a.type === "estate").map(e => ({ uuid: e.uuid, name: e.name, selected: e.uuid === s.estateUuid }));

    const enrichSquad = sq => {
      const eff = effectiveSquadStats(sq, {
        commanderAlive: s.commander.alive,
        defenseSr: s.sr,
        watchtowers: s.hasWatchtowers
      });
      const canTrebuchet = sq.engine?.key === "trebuchet" && !sq.engine.broken && trebuchetFiresThisRound(s.round);
      const canRam = sq.engine?.key === "ram" && !sq.engine.broken && !(sq.moatStuckRounds > 0);
      return {
        ...sq,
        hpPct: sq.maxHp > 0 ? Math.round((sq.hp / sq.maxHp) * 100) : 0,
        dice: mobDiceCount(sq.hp),
        dmgFormula: mobDamageFormula(sq.hp),
        effAtk: eff.attack,
        effDef: eff.defense,
        effWill: eff.will,
        lowMorale: !sq.routed && sq.hp > 0 && sq.hp < 50,
        engineCanFire: canTrebuchet || canRam
      };
    };

    const heroes = partyActors().map(h => ({
      uuid: h.uuid,
      id: h.id,
      name: h.name,
      img: h.img,
      acted: !!s.heroActed[h.id],
      canActHero: gm || h.isOwner
    }));

    const ctx = {
      viewer: false, gm, showAll: this.showAll,
      s, estates,
      phaseCfg,
      isPhase1: s.phase === 1,
      isPhase2: s.phase === 2,
      isPhase3: s.phase === 3,
      phases: SIEGE_PHASES.map(p => ({ ...p, active: p.num === s.phase })),
      attackers: s.attackers.map(enrichSquad),
      defenders: s.defenders.map(enrichSquad),
      trebuchetActiveRound: trebuchetFiresThisRound(s.round),
      armedTrapsCount: s.traps.filter(t => !t.triggered && t.damage).length,
      heroes,
      roles: Object.values(HEROIC_ROLES),
      log: s.log.slice(0, 20)
    };
    this.#broadcastContext = ctx;
    return ctx;
  }

  #broadcastContext = null;

  async _onRender(context, options) {
    await super._onRender(context, options);
    if (this.viewer) return wireViewer(this);
    if (game.user.isGM && this.#broadcastContext) {
      shareView("siege", this, {
        context: { ...this.#broadcastContext, gm: false },
        actors: partyActors(),
        showAll: this.showAll,
        title: `Осада: ${this.siegeState.estateName}`
      });
    }
  }

  async _onClose(options) {
    if (this.viewer) viewerClosed(this, options);
    else {
      closeView("siege", this);
      this.session = "";
    }
    this.#heroBusy.clear();
    this.#busy = false;
    return super._onClose(options);
  }

  #pushLog(line) {
    this.siegeState.log.unshift(`[Р${this.siegeState.round}·Ф${this.siegeState.phase}] ${line}`);
    this.siegeState.log = this.siegeState.log.slice(0, 40);
  }

  #findSquad(id) {
    return this.siegeState.attackers.find(x => x.id === id) ?? this.siegeState.defenders.find(x => x.id === id) ?? null;
  }

  static #onShowAll() {
    if (!game.user.isGM) return;
    this.showAll = !this.showAll;
    this.render();
  }

  static #onNextPhase() {
    if (!game.user.isGM) return;
    const s = this.siegeState;
    if (s.phase < 3) {
      s.phase += 1;
    } else {
      s.round += 1;
      s.phase = 1;
      s.heroActed = {};
      s.wardsBonus = 0;
      for (const sq of [...s.attackers, ...s.defenders]) {
        sq.tempAtkMod = 0;
        sq.tempDefMod = 0;
        if (sq.moatStuckRounds > 0) sq.moatStuckRounds -= 1;
      }
      this.#pushLog(`Начался раунд ${s.round}.${trebuchetFiresThisRound(s.round) ? " Требушеты готовы к залпу!" : ""}`);
    }
    this.render();
  }

  static #onLoadEstate(event, target) {
    if (!game.user.isGM) return;
    const uuid = this.element.querySelector('select[name="estateSelect"]')?.value || "";
    const est = uuid ? fromUuidSync(uuid) : null;
    this.#resetState(est);
    this.render();
  }

  static #onGenerateAssault() {
    if (!game.user.isGM) return;
    const s = this.siegeState;
    const gen = generateAssaultByRank(s.rank, { hasMoat: s.hasMoat });
    s.attackers = gen.attackers;
    s.commander = gen.commander;
    s.tierLabel = gen.tierLabel;
    this.#pushLog(`Сгенерирован штурм (${gen.tierLabel}).`);
    this.render();
  }

  static async #onAddSquad(event, target) {
    if (!game.user.isGM) return;
    const side = target.dataset.side === "defender" ? "defender" : "attacker";
    const engOpts = `<option value="">— без техники —</option>`
      + Object.values(SIEGE_ENGINES).map(e => `<option value="${esc(e.key)}">${esc(e.label)}</option>`).join("");
    const picked = await DialogV2.wait({
      window: { title: side === "attacker" ? "Новый отряд атакующих" : "Новый отряд защитников" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Название</label><input type="text" name="name" value="${side === "attacker" ? "Штурмовой отряд" : "Подкрепление гарнизона"}" autofocus></div>
        <div class="form-group"><label>ПЗ (стандарт 100)</label><input type="number" name="hp" value="100" min="10" max="200"></div>
        <div class="form-group"><label>ПБ</label><input type="number" name="sp" value="6" min="0" max="30"></div>
        ${side === "attacker" ? `<div class="form-group"><label>Осадная техника</label><select name="engine">${engOpts}</select></div>` : ""}
      </div>`,
      buttons: [
        { action: "ok", label: "Добавить", default: true,
          callback: (e, btn) => {
            const rawSp = btn.form.elements.sp.value;
            const parsedSp = Number(rawSp);
            return {
              name: btn.form.elements.name.value.trim() || "Отряд",
              hp: Number(btn.form.elements.hp.value) || 100,
              sp: rawSp !== "" && Number.isFinite(parsedSp) ? Math.max(0, parsedSp) : 5,
              engine: btn.form.elements.engine?.value || null
            };
          } },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const sq = createSiegeSquad({ ...picked, side, moatStuckRounds: side === "attacker" && this.siegeState.hasMoat ? 2 : 0 });
    this.siegeState[side === "attacker" ? "attackers" : "defenders"].push(sq);
    this.#pushLog(`Добавлен отряд «${sq.name}» (${sq.hp} ПЗ).`);
    this.render();
  }

  static async #onSquadAttack(event, target) {
    if (!game.user.isGM) return;
    const id = target.closest("[data-squad-id]")?.dataset.squadId;
    const sq = this.#findSquad(id);
    if (!sq || sq.routed || sq.hp <= 0) return;
    if (sq.moatStuckRounds > 0) {
      return ui.notifications.warn(`«${sq.name}» застрял во рву (ещё ${sq.moatStuckRounds} р.) — не может штурмовать стены!`);
    }
    const s = this.siegeState;
    const opp = (sq.side === "attacker" ? s.defenders : s.attackers).filter(x => !x.routed && x.hp > 0);
    if (!opp.length) return ui.notifications.info("Нет активных отрядов противника.");
    const showMagicWard = sq.side === "attacker" && s.wardsBonus > 0;
    const picked = await DialogV2.wait({
      window: { title: `Атака отряда: ${sq.name}` },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 420 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Урон толпы: <b>${mobDamageFormula(sq.hp)}</b> (${mobDiceCount(sq.hp)} костей d6).</p>
        <div class="form-group"><label>Цель</label><select name="targetId">${opp.map(o => `<option value="${esc(o.id)}">${esc(o.name)} (${o.hp} ПЗ, ПБ ${o.sp})</option>`).join("")}</select></div>
        <label class="vd-cb-chk"><input type="checkbox" name="aoe"> Атака по области (AoE ×2 урона!)</label>
        ${showMagicWard ? `<label class="vd-cb-chk"><input type="checkbox" name="magic"> Магическая атака (активны Обереги: −${s.wardsBonus} к урону)</label>` : ""}
      </div>`,
      buttons: [
        { action: "ok", label: "Атаковать", default: true,
          callback: (e, btn) => ({
            targetId: btn.form.elements.targetId.value,
            isAoE: !!btn.form.elements.aoe.checked,
            isMagic: !!btn.form.elements.magic?.checked
          }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return;
    const foe = this.#findSquad(picked.targetId);
    if (!foe) return;

    const formula = mobDamageFormula(sq.hp);
    const dmgRoll = formula !== "0" ? await new Roll(formula).evaluate() : { total: 0 };
    const wardRed = picked.isMagic && sq.side === "attacker" ? (s.wardsBonus || 0) : 0;
    const effectiveRaw = Math.max(0, dmgRoll.total - wardRed);
    const res = applySquadDamage(foe, effectiveRaw, { isAoE: picked.isAoE });
    Object.assign(foe, res.squad);
    this.#pushLog(`«${sq.name}» (${formula} = ${dmgRoll.total}${wardRed ? ` − ${wardRed} Обереги` : ""}${picked.isAoE ? " ×2 AoE" : ""}) → «${foe.name}»: −${res.netDamage} ПЗ (${res.prevHp} → ${res.nextHp})${res.needsRoutCheck ? " [НУЖНА ПРОВЕРКА БЕГСТВА СЛ 15!]" : ""}.`);
    this.render();
  }

  static async #onSquadDamage(event, target) {
    if (!game.user.isGM) return;
    const id = target.closest("[data-squad-id]")?.dataset.squadId;
    const sq = this.#findSquad(id);
    if (!sq) return;
    const picked = await DialogV2.wait({
      window: { title: `Нанести урон отряду: ${sq.name}` },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 380 },
      content: `<div class="vedmak-roll-dialog">
        <div class="form-group"><label>Урон (число или формула, напр. 4d6)</label><input type="text" name="dmg" value="20" autofocus></div>
        <label class="vd-cb-chk"><input type="checkbox" name="aoe"> Атака по области (AoE ×2!)</label>
        <label class="vd-cb-chk"><input type="checkbox" name="ignoreSp"> Игнорировать ПБ (${sq.sp})</label>
      </div>`,
      buttons: [
        { action: "ok", label: "Применить", default: true,
          callback: (e, btn) => ({ dmg: btn.form.elements.dmg.value.trim(), isAoE: !!btn.form.elements.aoe.checked, ignoreSp: !!btn.form.elements.ignoreSp.checked }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel" || !picked.dmg) return;
    let val;
    if (/^\d+$/.test(picked.dmg)) {
      val = Number(picked.dmg);
    } else {
      try {
        val = (await new Roll(picked.dmg).evaluate()).total;
      } catch {
        return ui.notifications.warn(`Некорректная формула урона: «${picked.dmg}».`);
      }
    }
    const res = applySquadDamage(sq, val, { isAoE: picked.isAoE, ignoreSp: picked.ignoreSp });
    Object.assign(sq, res.squad);
    this.#pushLog(`Урон по «${sq.name}»: ${res.rawDamage}${picked.isAoE ? " ×2 AoE" : ""} → −${res.netDamage} ПЗ (${res.prevHp} → ${res.nextHp})${res.needsRoutCheck ? " [Бегство СЛ 15!]" : ""}.`);
    this.render();
  }

  static async #onSquadRout(event, target) {
    if (!game.user.isGM) return;
    const id = target.closest("[data-squad-id]")?.dataset.squadId;
    const sq = this.#findSquad(id);
    if (!sq) return;
    const eff = effectiveSquadStats(sq, { commanderAlive: this.siegeState.commander.alive, defenseSr: this.siegeState.sr });
    const d = await rollD10();
    const res = evaluateRoutRoll(eff.will, d.fumble ? -d.fumbleValue : d.rollValue, 15);
    if (res.routed) sq.routed = true;
    this.#pushLog(`Проверка бегства «${sq.name}»: Воля ${eff.will} + d10 = ${res.total} vs СЛ 15 → ${res.routed ? "БЕЖИТ!" : "Держит строй."}`);
    this.render();
  }

  static async #onEngineAct(event, target) {
    if (!game.user.isGM) return;
    const id = target.closest("[data-squad-id]")?.dataset.squadId;
    const sq = this.#findSquad(id);
    const eng = sq?.engine;
    if (!eng || eng.broken || !eng.damage) return;
    const s = this.siegeState;
    if (eng.key === "ram" && sq.moatStuckRounds > 0) {
      return ui.notifications.warn(`«${sq.name}» с тараном застрял во рву (ещё ${sq.moatStuckRounds} р.) — не может бить по воротам!`);
    }
    if (eng.key === "trebuchet" && !trebuchetFiresThisRound(s.round)) {
      return ui.notifications.info("Требушет перезаряжается (стреляет раз в 2 раунда).");
    }
    const r = await new Roll(eng.damage).evaluate();
    const wardSp = Math.max(0, Number(s.wardsBonus) || 0);
    if (eng.key === "ram") {
      const effSp = s.doorsSp + wardSp;
      const net = Math.max(0, r.total - effSp);
      s.doorsHp = Math.max(0, s.doorsHp - net);
      this.#pushLog(`Крытый таран (${sq.name}): ${eng.damage} = ${r.total} − ${effSp} ПБ${wardSp ? ` (вкл. +${wardSp} Обереги)` : ""} → −${net} ПЗ дверям (осталось ${s.doorsHp}/${s.doorsMaxHp}).`);
    } else if (eng.key === "trebuchet") {
      const effSp = s.wallSp + wardSp;
      const net = Math.max(0, r.total - effSp);
      s.wallHp = Math.max(0, s.wallHp - net);
      const courtRoll = Math.floor(Math.random() * 100) + 1;
      const hitCourtyard = courtRoll <= 25;
      this.#pushLog(`Требушет (${sq.name}): ${eng.damage} = ${r.total} − ${effSp} ПБ${wardSp ? ` (вкл. +${wardSp} Обереги)` : ""} → −${net} ПЗ стене (${s.wallHp}/${s.wallMaxHp})${hitCourtyard ? " · СНАРЯД ПОВРЕДИЛ ПРИСТРОЙКУ ВО ДВОРЕ (25%)!" : ""}.`);
    }
    this.render();
  }

  static async #onEngineCounter(event, target) {
    if (!game.user.isGM) return refuse("Контрдействие против осадной техники запускает только ведущий.");
    const id = target.closest("[data-squad-id]")?.dataset.squadId;
    const sq = this.#findSquad(id);
    const eng = sq?.engine;
    if (!eng || eng.broken) return;
    const hero = partyActors()[0];
    let res;
    if (hero) {
      res = await hero.rollSkill(eng.counterSkill || "physique", { dc: eng.counterDc || 15, subtitle: `${eng.counterLabel} (${eng.label})` });
      if (!res) return;
    } else {
      const r = await new Roll("1d10+12").evaluate();
      res = { success: r.total > (eng.counterDc || 15), total: r.total };
    }
    if (res.success) {
      eng.broken = true;
      let extra = "";
      if (eng.counterDamage) {
        const fall = await new Roll(eng.counterDamage).evaluate();
        const dmg = applySquadDamage(sq, fall.total, { ignoreSp: true });
        Object.assign(sq, dmg.squad);
        extra = ` Отряд упал и потерял ${dmg.netDamage} ПЗ!`;
      }
      this.#pushLog(`Контрдействие против «${eng.label}» (${sq.name}) УСПЕШНО! Техника выведена из строя.${extra}`);
    } else {
      this.#pushLog(`Попытка вывести из строя «${eng.label}» не удалась.`);
    }
    this.render();
  }

  static async #onTriggerTraps() {
    if (!game.user.isGM || this.#busy) return;
    this.#busy = true;
    try {
      const s = this.siegeState;
      const armed = s.traps.filter(t => !t.triggered && t.damage);
      if (!armed.length || !s.attackers.some(a => !a.routed && a.hp > 0)) {
        return ui.notifications.info("Нет взведённых боевых ловушек или активных атакующих.");
      }
      for (const trap of armed) {
        const activeAtk = s.attackers.filter(a => !a.routed && a.hp > 0);
        if (!activeAtk.length) break;
        const targetSq = activeAtk[Math.floor(Math.random() * activeAtk.length)];
        const r = await new Roll(trap.damage).evaluate();
        const dmg = applySquadDamage(targetSq, r.total, { ignoreSp: true });
        Object.assign(targetSq, dmg.squad);
        trap.triggered = true;
        this.#pushLog(`Ловушка «${trap.label}» (${trap.damage} = ${r.total}) сработала по «${targetSq.name}» → ПЗ ${dmg.nextHp}!`);
      }
      this.render();
    } finally {
      this.#busy = false;
    }
  }

  static async #onCommanderDuel() {
    if (!game.user.isGM) return refuse("Дуэль с командиром запускает только ведущий.");
    const s = this.siegeState;
    s.pausedForDuel = !s.pausedForDuel;
    s.commander.inDuel = s.pausedForDuel;
    this.#pushLog(s.pausedForDuel
      ? `Обезглавливающий удар! Осада поставлена на паузу для дуэли 1v1 с «${s.commander.name}».`
      : "Осада возобновлена.");
    if (s.pausedForDuel) {
      await utilPostCard(null, "Обезглавливающий удар — Дуэль 1v1!",
        `<p>Герой вызывает вражеского командира <b>«${esc(s.commander.name)}»</b> на поединок 1 на 1! Осада поставлена на паузу до исхода дуэли в обычном бою Foundry.</p>`,
        { icon: "fa-solid fa-swords" });
    }
    this.render();
  }

  static async #onCommanderKill() {
    if (!game.user.isGM) return;
    const s = this.siegeState;
    s.commander.alive = false;
    s.commander.inDuel = false;
    s.pausedForDuel = false;
    let routedCount = 0;
    for (const sq of s.attackers) {
      if (sq.routed || sq.hp <= 0) continue;
      const eff = effectiveSquadStats(sq, { commanderAlive: false });
      const d = await rollD10();
      const res = evaluateRoutRoll(eff.will, d.fumble ? -d.fumbleValue : d.rollValue, 18);
      if (res.routed) { sq.routed = true; routedCount++; }
      this.#pushLog(`Паника после гибели командира — «${sq.name}»: ${res.total} vs СЛ 18 → ${res.routed ? "БЕЖИТ!" : "Устоял."}`);
    }
    await utilPostCard(null, "Командир пал — Снятие осады!",
      `<p><b>${esc(s.commander.name)}</b> повержен! Аура +2/+2 снята. Массовая проверка Воли СЛ 18: в бегство обратилось отрядов — <b>${routedCount}</b>.</p>`,
      { icon: "fa-solid fa-skull" });
    this.render();
  }

  static async #onHeroRoleAct(event, target) {
    const isRemote = target?.dataset?.vdRemote === "1";
    const heroId = target.closest("[data-hero-id]")?.dataset.heroId;
    const actKey = target.dataset.heroAct;
    const hero = game.actors.get(heroId);
    const s = this.siegeState;
    if (!hero || !actKey || !s) return;
    if (s.heroActed[hero.id] || this.#heroBusy.has(hero.id)) return;

    if (actKey === "duel") {
      if (!game.user.isGM) return refuse("Дуэль с командиром запускает только ведущий.");
      this.#heroBusy.add(hero.id);
      try {
        s.heroActed[hero.id] = true;
        return await SiegeApp.#onCommanderDuel.call(this);
      } finally {
        this.#heroBusy.delete(hero.id);
      }
    }

    const allActs = Object.values(HEROIC_ROLES).flatMap(r => r.actions);
    const act = allActs.find(a => a.key === actKey);
    if (!act) return;

    const startRound = s.round;
    this.#heroBusy.add(hero.id);
    try {
      const res = await hero.rollSkill(act.skill, {
        dc: act.dc || undefined,
        skipDialog: isRemote,
        subtitle: `Осада: ${act.label}`
      });
      if (!res) return;
      if (this.siegeState !== s || s.round !== startRound || s.heroActed[hero.id]) return;
      s.heroActed[hero.id] = true;

      if (actKey === "rally") {
        const fled = s.defenders.find(x => x.routed && x.hp > 0);
        if (res.success && fled) { fled.routed = false; this.#pushLog(`${hero.name} сплотил «${fled.name}»!`); }
        else this.#pushLog(`${hero.name} пытался сплотить строй (${res.total}).`);
      } else if (actKey === "formation") {
        const ally = s.defenders.find(x => !x.routed && x.hp > 0);
        if (res.success && ally) {
          ally.tempAtkMod += 3; ally.tempDefMod += 3;
          this.#pushLog(`${hero.name}: Тактическое построение — «${ally.name}» +3 Атаке и Защите!`);
        } else this.#pushLog(`${hero.name}: Тактика (${res.total} vs СЛ 15) — без эффекта.`);
      } else if (actKey === "cleave") {
        const foe = s.attackers.find(x => !x.routed && x.hp > 0);
        if (foe && res.success) {
          const hits = res.total >= 20 ? 3 : (res.total >= 17 ? 2 : 1);
          const dmg = applySquadDamage(foe, hits * 10, { ignoreSp: true });
          Object.assign(foe, dmg.squad);
          this.#pushLog(`${hero.name} прорубил путь сквозь «${foe.name}» (${hits} пробитий → −${dmg.netDamage} ПЗ, осталось ${dmg.nextHp})!`);
        } else this.#pushLog(`${hero.name}: Прорубить путь (${res.total}) — враги сдержали натиск.`);
      } else if (actKey === "repair") {
        if (res.success) {
          if (s.doorsHp < s.doorsMaxHp) { s.doorsHp = Math.min(s.doorsMaxHp, s.doorsHp + 10); this.#pushLog(`${hero.name} укрепил двери (+10 ПЗ → ${s.doorsHp}/${s.doorsMaxHp})!`); }
          else if (s.wallHp < s.wallMaxHp) { s.wallHp = Math.min(s.wallMaxHp, s.wallHp + 10); this.#pushLog(`${hero.name} залатал стену (+10 ПЗ → ${s.wallHp}/${s.wallMaxHp})!`); }
          else this.#pushLog(`${hero.name} проверил и укрепил баррикады.`);
        } else this.#pushLog(`${hero.name}: Экстренный ремонт провален (${res.total} ≤ 16).`);
      } else if (actKey === "artillery" || actKey === "barrage") {
        const foe = s.attackers.find(x => !x.routed && x.hp > 0);
        if (foe && res.success) {
          const r = await new Roll("4d6").evaluate();
          const dmg = applySquadDamage(foe, r.total, { isAoE: true });
          Object.assign(foe, dmg.squad);
          const sanctumNote = actKey === "barrage" && s.hasScryingSanctum ? " (+2 Энергии Святилища)" : "";
          this.#pushLog(`${hero.name}: ${act.label}${sanctumNote} (${r.total} ×2 AoE) по «${foe.name}» → −${dmg.netDamage} ПЗ (${dmg.nextHp})!`);
        } else this.#pushLog(`${hero.name}: ${act.label} промазал (${res.total}).`);
      } else if (actKey === "wards") {
        if (res.success) { s.wardsBonus = 5; this.#pushLog(`${hero.name} усилил обереги: +5 СЛ вражеских заклинаний и +5 ПБ оберегов до конца раунда!`); }
        else this.#pushLog(`${hero.name}: Укрепление оберегов не удалось (${res.total} ≤ 16).`);
      }
      this.render();
    } finally {
      this.#heroBusy.delete(hero.id);
    }
  }

  /** Итоги осады: подсчёт потерь гарнизона (100 кр. × бойцов) и запись повреждений на связанный `estate`. */
  static async #onFinishSiege() {
    if (!game.user.isGM) return refuse("Завершать осаду может только ведущий.");
    if (this.#busy) return;
    this.#busy = true;
    try {
      const s = this.siegeState;
      const remGuards = s.defenders.reduce((sum, sq) => sum + Math.ceil(Math.max(0, sq.hp) / 10), 0);
      const lostGuards = Math.max(0, (s.initialGuards || 0) - remGuards);
      const replaceCost = lostGuards * 100;

      const damagedNotes = [];
      if (s.estateUuid) {
        const est = await fromUuid(s.estateUuid);
        if (est?.type === "estate") {
          const forts = foundry.utils.deepClone(est.system.fortifications ?? []);
          let changed = false;
          for (const f of forts) {
            if (f.id === s.wallFortId && s.wallHp < s.wallMaxHp) {
              f.hp = s.wallHp;
              f.status = "damaged";
              damagedNotes.push(`Стена/частокол: ${s.wallHp}/${s.wallMaxHp} ПЗ`);
              changed = true;
            }
            if (f.id === s.doorsFortId && s.doorsHp < s.doorsMaxHp) {
              f.hp = s.doorsHp;
              f.status = "damaged";
              damagedNotes.push(`Двери: ${s.doorsHp}/${s.doorsMaxHp} ПЗ`);
              changed = true;
            }
          }
          const traps = foundry.utils.deepClone(est.system.traps ?? []);
          for (const t of traps) {
            const st = s.traps.find(x => x.id === t.id);
            if (st?.triggered) { t.armed = false; changed = true; }
          }
          if (changed) await est.update({ "system.fortifications": forts, "system.traps": traps });
        }
      }

      await utilPostCard(null, `Итоги осады: ${s.estateName}`,
        `<p>Осада завершена на <b>${s.round}-м раунде</b>.</p>`
        + `<p>Потери гарнизона: <b>${lostGuards}</b> бойцов · стоимость восполнения: <b>${replaceCost.toLocaleString("ru-RU")} кр.</b> (100 кр./боец).</p>`
        + (damagedNotes.length ? `<p><b>Состояние укреплений:</b> ${esc(damagedNotes.join("; "))}.</p>` : "")
        + (s.hasInfirmary ? `<p class="hint">Хирургическая медика активна: ускоренная стабилизация раненых (−2 СЛ) и +3 ПЗ/день!</p>` : ""),
        { icon: "fa-solid fa-chess-rook" });
      await this.close();
    } finally {
      this.#busy = false;
    }
  }
}
