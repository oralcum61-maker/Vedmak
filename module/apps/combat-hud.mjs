// Худ «Медальон на цепи» (PLAN 4.163; макет — design/12-hud-medallion): внизу по центру, без сплошной плиты. В центре —
// портрет токена в кованом ободе с дугами ПЗ и Вын, медальон стоит на подставке с выбитыми числами; по верхней дуге —
// камешки состояний. По цепи — два гнезда (удар или заклинание) и ярлыки «Действия», «Защита», «Магия», «Алхимия»:
// щелчок открывает список над медальоном. В бою: игроку — его персонаж, мастеру — выделенный токен или тот, чей ход.
// Вне боя — актор выделенного своего токена (настройка клиента «Худ вне боя»).
// Состояние, сборка контекста, DOM-слушатели и обработчики действий вынесены в module/apps/hud/{state,context,bindings,actions}.mjs.

import { setting } from "../util.mjs";
import { hudMotion } from "../fx/hud-motion.mjs";
import {
  MIN_SCALE, resolveHudActor, resolveOwnerActor, isHudCollapsed, fitHudElement, patchHudVitals
} from "./hud/state.mjs";
import { buildHudContext } from "./hud/context.mjs";
import { handleOutsideClick, handleHudKeydown, bindHudListeners } from "./hud/bindings.mjs";
import {
  onTogglePop, onAttack, onReloadWeapon, onSpendAdrenaline, onSocket, onRollSkill,
  onCastSpell, onEndMaintained, onUseAlchemical, onRestTurn, onAimTurn, onTrueForm,
  onBearForm, onIgniSlime, onManualDamage, onControlCheck, onRam, onGrappleManeuver,
  onEscapeGrapple, onFlipToken, onVerbal, onStunSave, onDeathSave, onToggleStatus,
  onNextTurn, onToggleCollapse, onMagicKind, onEndZone, onBuffClick, onUseMonsterAbility,
  onTargetEnemy, onAskMonsterLore, onHarvestMonster, onSpendReaction, onUseCtReaction,
  onRollMishap
} from "./hud/actions.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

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
      rollMishap: onRollMishap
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
    return resolveHudActor();
  }

  /** Показать, спрятать или перерисовать худ по текущему состоянию. */
  static refresh() {
    if (!game.ready) return;
    const hud = CombatHud.instance;
    const actor = setting("combatHud", true) ? CombatHud.actorFor() : null;
    if (!actor) {
      // Элемент живёт не в body, а в нижней панели: убираем его сами, чтобы полоса не осталась висеть
      const el = document.getElementById(CombatHud.DEFAULT_OPTIONS.id);
      // Без анимации: закрытие с ней ждёт кадров, а в фоновой вкладке их нет — полоса оставалась висеть
      if (hud.rendered) hud.close({ animate: false }).finally(() => el?.remove());
      else el?.remove();
      document.body.classList.remove("vd-hud", "vd-hud-open");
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
    for (const hook of ["ready", "createCombat", "deleteCombat", "updateCombat", "createCombatant",
      "deleteCombatant", "updateCombatant", "controlToken", "createRegion", "deleteRegion"]) Hooks.on(hook, refresh);
    Hooks.on("updateActor", (doc, changes) => CombatHud.refreshFor(doc, changes));
    for (const hook of ["createItem", "updateItem", "deleteItem",
      "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) Hooks.on(hook, doc => CombatHud.refreshFor(doc));
    // Клавиши и щелчок мимо — на документе, один раз: список закрывается, гримуар слушает «/» и 1–5
    document.addEventListener("pointerdown", event => {
      if (CombatHud.#instance) handleOutsideClick(CombatHud.#instance, event);
    }, true);
    document.addEventListener("keydown", event => {
      if (CombatHud.#instance) handleHudKeydown(CombatHud.#instance, event);
    });
    // Узкий экран (PLAN 4.177): места между панелями стало меньше — худ ужимается, медальон остаётся по центру
    let resizeTimer = null;
    const refit = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => CombatHud.#instance?.fit(), 120); };
    window.addEventListener("resize", refit);
    Hooks.on("collapseSidebar", refit);
  }

  /** Актор, показанный в последней отрисовке. */
  actor = null;
  /** Открытый список: act, def, magic, alc, more, tactics — или ничего. Переживает перерисовки. */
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

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    // Класс на body вместо :has() в стилях: :has() перепроверялся при каждой правке внутри худа
    document.body.classList.add("vd-hud");
    document.body.classList.toggle("vd-hud-open", !this.collapsed);
    this.fit();
    const justOpened = this.popIn ? this.pop : null;
    this.popIn = false;
    if (this.actor) hudMotion(this, root, {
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
