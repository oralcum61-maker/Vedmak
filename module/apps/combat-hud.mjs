// Худ «Медальон на цепи» (PLAN 4.163; макет — design/12-hud-medallion): внизу по центру, без сплошной плиты. В центре —
// портрет токена в кованом ободе с дугами ПЗ и Вын, медальон стоит на подставке с выбитыми числами; по верхней дуге —
// камешки состояний. По цепи — два гнезда (удар или заклинание) и ярлыки «Действия», «Защита», «Магия», «Алхимия»:
// щелчок открывает список над медальоном. В бою: игроку — его персонаж, мастеру — выделенный токен или тот, чей ход.
// Вне боя — актор выделенного своего токена (настройка клиента «Худ вне боя»).
// Состояние, сборка контекста, DOM-слушатели и обработчики действий вынесены в module/apps/hud/{state,context,bindings,actions}.mjs.

import { setting } from "../util.mjs";
import { hudMotion } from "../fx/hud-motion.mjs";
import {
  MIN_SCALE, resolveHudActor, resolveOwnerActor, isHudCollapsed, fitHudElement, invalidateHudRoom, patchHudVitals,
  registerHudChatHooks
} from "./hud/state.mjs";
import { buildHudContext } from "./hud/context.mjs";
import { handleOutsideClick, handleHudKeydown, bindHudListeners } from "./hud/bindings.mjs";
import {
  onTogglePop, onAttack, onReloadWeapon, onSpendAdrenaline, onSocket, onRollSkill,
  onCastSpell, onEndMaintained, onUseAlchemical, onRestTurn, onAimTurn, onTrueForm,
  onBearForm, onIgniSlime, onManualDamage, onControlCheck, onRam, onGrappleManeuver,
  onEscapeGrapple, onFlipToken, onVerbal, onStunSave, onDeathSave, onResetSaves, onToggleStatus,
  onNextTurn, onToggleCollapse, onMagicKind, onEndZone, onBuffClick, onUseMonsterAbility,
  onTargetEnemy, onAskMonsterLore, onHarvestMonster, onSpendReaction, onUseCtReaction,
  onRollMishap, onSwapWeapon, onSocketSet, onDefendIncoming, onTogglePinHud, onFocusTurnActor,
  onDropTokenFall, onPlanMovement
} from "./hud/actions.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const HUD_IGNORED_SYS_KEYS = new Set(["notes", "biography", "lifepath", "wanted", "factionStandings", "details"]);
const HUD_RELEVANT_SYS_KEYS = new Set([
  "hp", "sta", "luck", "toxicity", "adrenaline", "shield", "blood", "beast", "stats", "skills", "bonus", "fx", "deathSaves"
]);

function isHudActorChangeRelevant(changes) {
  if (!changes || typeof changes !== "object") return true;
  if ("name" in changes || "img" in changes || "ownership" in changes || "prototypeToken" in changes) return true;
  const sys = changes.system;
  if (sys && typeof sys === "object") {
    for (const k of Object.keys(sys)) {
      if (HUD_RELEVANT_SYS_KEYS.has(k) || !HUD_IGNORED_SYS_KEYS.has(k)) return true;
    }
  }
  const vf = changes.flags?.vedmak;
  if (vf && typeof vf === "object") {
    for (const k of Object.keys(vf)) {
      if (!k.startsWith("ipLog") && k !== "packEdit") return true;
    }
  }
  for (const k of Object.keys(changes)) {
    if (k.startsWith("system.")) {
      const sub = k.split(".")[1];
      if (HUD_RELEVANT_SYS_KEYS.has(sub) || !HUD_IGNORED_SYS_KEYS.has(sub)) return true;
    } else if (k.startsWith("flags.vedmak.")) {
      const sub = k.split(".")[2] ?? "";
      if (sub !== "ipLog" && sub !== "packEdit") return true;
    }
  }
  return false;
}

export class CombatHud extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-combat-hud",
    classes: ["vedmak", "vedmak-hud"],
    window: { frame: false, positioned: false },
    actions: {
      togglePop: onTogglePop,
      attack: onAttack,
      reloadWeapon: onReloadWeapon,
      spendAdrenaline: onSpendAdrenaline,
      socket: onSocket,
      rollSkill: onRollSkill,
      castSpell: onCastSpell,
      endMaintained: onEndMaintained,
      useAlchemical: onUseAlchemical,
      restTurn: onRestTurn,
      aimTurn: onAimTurn,
      trueForm: onTrueForm,
      bearForm: onBearForm,
      igniSlime: onIgniSlime,
      manualDamage: onManualDamage,
      controlCheck: onControlCheck,
      ram: onRam,
      grappleManeuver: onGrappleManeuver,
      escapeGrapple: onEscapeGrapple,
      flipToken: onFlipToken,
      verbal: onVerbal,
      stunSave: onStunSave,
      deathSave: onDeathSave,
      resetSaves: onResetSaves,
      toggleStatus: onToggleStatus,
      nextTurn: onNextTurn,
      toggleCollapse: onToggleCollapse,
      magicKind: onMagicKind,
      endZone: onEndZone,
      buffClick: onBuffClick,
      useMonsterAbility: onUseMonsterAbility,
      targetEnemy: onTargetEnemy,
      askMonsterLore: onAskMonsterLore,
      harvestMonster: onHarvestMonster,
      spendReaction: onSpendReaction,
      useCtReaction: onUseCtReaction,
      rollMishap: onRollMishap,
      swapWeapon: onSwapWeapon,
      socketSet: onSocketSet,
      defendIncoming: onDefendIncoming,
      togglePinHud: onTogglePinHud,
      focusTurnActor: onFocusTurnActor,
      dropTokenFall: onDropTokenFall,
      planMovement: onPlanMovement,
      openBestiaryHint: (_ev, target) => game.vedmak?.bestiary?.open?.({ key: target?.dataset?.key || "" })
    }
  };

  static PARTS = {
    hud: { template: "systems/vedmak/templates/hud/combat-hud.hbs" }
  };

  /** Наименьший масштаб худа на узком экране: меньше — бирки и числа уже не читаются. */
  static MIN_SCALE = MIN_SCALE;

  static #instance = null;
  static #timer = null;

  static get instance() {
    return CombatHud.#instance ??= new CombatHud();
  }

  /** Актор, чьи кнопки показывать (только боевые типы: персонажи и чудовища). */
  static actorFor() {
    return resolveHudActor(CombatHud.#instance);
  }

  /** Показать, спрятать или перерисовать худ по текущему состоянию. */
  static refresh() {
    if (!game.ready) return;
    const hud = CombatHud.instance;
    if (hud.pinnedActorUuid && !fromUuidSync(hud.pinnedActorUuid)) {
      hud.pinnedActorUuid = null;
    }
    const actor = setting("combatHud", true) ? CombatHud.actorFor() : null;
    if (!actor) {
      hud.actor = null;
      // Элемент живёт не в body, а в нижней панели: убираем его сами, чтобы полоса не осталась висеть
      const el = document.getElementById(CombatHud.DEFAULT_OPTIONS.id);
      // Без анимации: закрытие с ней ждёт кадров, а в фоновой вкладке их нет — полоса оставалась висеть
      if (hud.rendered) hud.close({ animate: false }).finally(() => el?.remove());
      else el?.remove();
      if (document.body.classList.contains("vd-hud") || document.body.classList.contains("vd-hud-open")) {
        document.body.classList.remove("vd-hud", "vd-hud-open");
      }
      return;
    }
    hud.render({ force: true });
  }

  /**
   * Перерисовать, если изменился показанный сейчас актор, его предмет или эффект — и эффект на предмете:
   * у него родитель — предмет, а актор — родитель предмета, поэтому актор ищется вверх по родителям.
   */
  static refreshFor(doc, changes) {
    const actor = resolveOwnerActor(doc);
    if (!CombatHud.#instance?.rendered) return;
    if (!actor) return;
    if (CombatHud.#instance.actor && actor.uuid !== CombatHud.#instance.actor.uuid) return;
    if (doc === actor && changes && !isHudActorChangeRelevant(changes)) return;
    // Удар, лечение, Выносливость, Удача — правка чисел и дуг на месте, без перерисовки всего худа
    if (doc === actor && changes && !CombatHud.#timer && patchHudVitals(CombatHud.#instance, changes)) return;
    CombatHud.schedule();
  }

  /** Перерисовать одним разом после пачки изменений (удар — это ПЗ, эффект состояния и смена хода). */
  static schedule(delay = 50) {
    clearTimeout(CombatHud.#timer);
    CombatHud.#timer = setTimeout(() => {
      CombatHud.#timer = null;
      CombatHud.refresh();
    }, delay);
  }

  static registerHooks() {
    const refresh = () => CombatHud.schedule();
    for (const hook of ["ready", "createCombat", "canvasReady"]) Hooks.on(hook, refresh);
    Hooks.on("updateCombat", (combat, changes) => {
      if (game.user?.isGM && combat?.started && ("turn" in changes || "round" in changes)) {
        const hud = CombatHud.instance;
        if (!hud.pinnedActorUuid) hud.gmFollowTurn = true;
      }
      CombatHud.schedule();
    });
    Hooks.on("deleteCombat", () => {
      const hud = CombatHud.#instance;
      if (hud) {
        hud.gmFollowTurn = false;
        hud.pinnedActorUuid = null;
      }
      CombatHud.schedule();
    });
    for (const hook of ["createCombatant", "deleteCombatant"]) {
      Hooks.on(hook, () => { if (game.combat?.started) CombatHud.schedule(); });
    }
    Hooks.on("updateCombatant", (combatant, changes) => {
      if (!game.combat?.started) return;
      const hud = CombatHud.#instance;
      if (hud?.rendered && hud.actor && combatant?.actor !== hud.actor) {
        if (!changes || !("initiative" in changes || "defeated" in changes || "hidden" in changes)) return;
      }
      CombatHud.schedule();
    });
    Hooks.on("controlToken", (_token, controlled) => {
      const hud = CombatHud.#instance;
      if (game.user?.isGM && controlled && hud && !hud.pinnedActorUuid) {
        hud.gmFollowTurn = false;
      }
      const next = setting("combatHud", true) ? resolveHudActor(hud) : null;
      if (hud?.rendered ? next === hud.actor : !next) return;
      CombatHud.schedule();
    });
    registerHudChatHooks(
      () => { if (CombatHud.#instance?.rendered) CombatHud.schedule(60); },
      () => CombatHud.#instance?.actor ?? null
    );
    const onRegion = region => {
      const hud = CombatHud.#instance;
      if (!hud?.rendered || !hud.actor) return;
      const z = region?.flags?.vedmak?.zone;
      if (!z || z.actorUuid !== hud.actor.uuid) return;
      CombatHud.schedule();
    };
    Hooks.on("createRegion", onRegion);
    Hooks.on("deleteRegion", onRegion);
    Hooks.on("updateActor", (doc, changes) => CombatHud.refreshFor(doc, changes));
    Hooks.on("deleteActor", actor => {
      const hud = CombatHud.#instance;
      if (!hud || !actor) return;
      const pinHit = Boolean(hud.pinnedActorUuid && (hud.pinnedActorUuid === actor.uuid || hud.pinnedActorUuid.endsWith(`.${actor.id}`)));
      const curHit = Boolean(hud.actor && (hud.actor.uuid === actor.uuid || hud.actor.id === actor.id));
      if (pinHit) hud.pinnedActorUuid = null;
      if (curHit) { hud.actor = null; hud.pop = null; }
      if (pinHit || curHit || hud.rendered) CombatHud.schedule();
    });
    Hooks.on("deleteToken", token => {
      const hud = CombatHud.#instance;
      if (!hud || !token) return;
      const actorUuid = token.actor?.uuid ?? null;
      const pinHit = Boolean(hud.pinnedActorUuid && (hud.pinnedActorUuid === token.uuid || (actorUuid && hud.pinnedActorUuid === actorUuid)));
      const curHit = Boolean(hud.actor && (hud.actor.token?.uuid === token.uuid || (actorUuid && hud.actor.uuid === actorUuid)));
      if (pinHit) hud.pinnedActorUuid = null;
      if (curHit) { hud.actor = null; hud.pop = null; }
      if (pinHit || curHit) CombatHud.schedule();
    });
    Hooks.on("updateToken", (doc, changes) => {
      if (!changes || !("level" in changes || "elevation" in changes)) return;
      const hud = CombatHud.#instance;
      if (hud?.rendered && hud.actor && doc?.actor?.uuid === hud.actor.uuid) CombatHud.schedule();
    });
    for (const hook of ["createItem", "updateItem", "deleteItem",
      "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(hook, doc => CombatHud.refreshFor(doc));
    // Клавиши и щелчок мимо — на документе, один раз: список закрывается, гримуар слушает «/» и 1–5
    document.addEventListener("pointerdown", event => {
      if (CombatHud.#instance) handleOutsideClick(CombatHud.#instance, event);
    }, true);
    document.addEventListener("keydown", event => {
      if (CombatHud.#instance) handleHudKeydown(CombatHud.#instance, event);
    });
    // Узкий экран (PLAN 4.177): кэш ширины панелей сбрасывается только при resize / collapseSidebar / ResizeObserver
    let resizeTimer = null;
    const refit = () => {
      invalidateHudRoom();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => CombatHud.#instance?.fit(), 120);
    };
    window.addEventListener("resize", refit);
    Hooks.on("collapseSidebar", refit);
    Hooks.once("ready", () => {
      if (typeof ResizeObserver !== "function") return;
      const ro = new ResizeObserver(refit);
      for (const id of ["sidebar", "players", "scene-controls"]) {
        const el = document.getElementById(id);
        if (el) ro.observe(el);
      }
    });
  }

  /** Актор, показанный в последней отрисовке. */
  actor = null;
  /** Ручной замок ведущего: UUID актёра/токена, на котором закреплён HUD (отключает автоследование за ходом). */
  pinnedActorUuid = null;
  /** Умный режим ведущего: при смене хода HUD автоматически следует за активным бойцом до клика по другому токену. */
  gmFollowTurn = false;
  /** Открытый список: act, def, magic, alc, more, weapons, tactics — или ничего. Переживает перерисовки. */
  pop = null;
  /** Список только что открыт — проиграть появление (обычные перерисовки — без него). */
  popIn = false;
  /** Гримуар: вид, строка поиска, стихия и выбранное заклинание — живут, пока открыт клиент. */
  magicKind = "all";
  magicQuery = "";
  magicElement = "";
  magicSel = "";

  get collapsed() {
    return isHudCollapsed();
  }

  /** Уместить худ между панелями интерфейса на узком экране. */
  fit() {
    fitHudElement(this.element, CombatHud.MIN_SCALE);
  }

  /** Открыть или закрыть выпадающий список худа. */
  setPop(id) {
    if (!this.actor) {
      this.pop = null;
      this.popIn = false;
      return;
    }
    this.pop = id;
    this.popIn = !!id;
    this.render();
  }

  /** Худ живёт в нижней панели интерфейса, над макросами. */
  _insertElement(element) {
    const bottom = document.getElementById("ui-bottom");
    const hotbar = document.getElementById("hotbar");
    if (hotbar?.parentElement === bottom) bottom.insertBefore(element, hotbar);
    else if (bottom) bottom.prepend(element);
    else document.body.append(element);
    return element;
  }

  async _prepareContext(options) {
    const actor = this.actor = CombatHud.actorFor();
    const context = await super._prepareContext(options);
    if (!actor) return context;
    return buildHudContext(this, actor, context);
  }

  /** Аудит R3 (PERF-5): отложенная подгонка размера не должна срабатывать после закрытия худа. */
  _onClose(options) {
    if (this._fitRaf) { cancelAnimationFrame(this._fitRaf); this._fitRaf = 0; }
    super._onClose?.(options);
  }

  async _onRender(context, options) {
    await super._onRender?.(context, options);
    const root = this.element;
    if (!this.actor || !root) {
      if (document.body.classList.contains("vd-hud") || document.body.classList.contains("vd-hud-open")) {
        document.body.classList.remove("vd-hud", "vd-hud-open");
      }
      if (this.rendered) this.close({ animate: false }).finally(() => root?.remove());
      else root?.remove();
      return;
    }
    // Класс на body вместо :has() в стилях: меняем только при реальном отличии
    if (!document.body.classList.contains("vd-hud")) document.body.classList.add("vd-hud");
    const wantOpen = !this.collapsed;
    if (document.body.classList.contains("vd-hud-open") !== wantOpen) document.body.classList.toggle("vd-hud-open", wantOpen);
    if (this._fitRaf) cancelAnimationFrame(this._fitRaf);
    this._fitRaf = requestAnimationFrame(() => {
      this._fitRaf = 0;
      if (this.element?.isConnected) this.fit();
    });
    const justOpened = this.popIn ? this.pop : null;
    this.popIn = false;
    hudMotion(this, root, {
      id: this.actor.uuid,
      hp: context.hp?.value,
      hpPct: context.hp?.pct,
      sta: context.sta?.value,
      staPct: context.sta?.pct,
      en: context.energy?.left ?? null,
      enPct: context.energy?.pct ?? null,
      luck: context.luck?.value ?? null,
      turn: !!(context.isCurrent && context.inCombat),
      stones: (context.stones ?? []).map(s => s.key).filter(Boolean),
      popIn: justOpened
    });
    bindHudListeners(this, root, justOpened);
  }
}
