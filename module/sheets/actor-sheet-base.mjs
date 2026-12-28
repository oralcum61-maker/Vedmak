// Общая основа листов актора: действия с предметами, эффектами и бросками.

import { DERIVED, SKILL_STATS, STATS } from "../config/stats.mjs";
import { skillsByStat } from "../config/skills.mjs";
import { balanceColumns } from "../util.mjs";
import { setDuelResolve } from "../combat/verbal.mjs";
import { markLockedActions, guardLockedActions } from "./view-only.mjs";
import { bindItemMenu, closeItemMenu } from "./item-menu.mjs";
import { animateTab, animateVitals } from "../fx/sheet-motion.mjs";
import { prepareEffectsContext } from "./base/effects-context.mjs";
import { putInto, takeOut, chooseContainer } from "../character/containers.mjs";
import { isAway } from "../config/containers.mjs";
import { postCard } from "../core/cards.mjs";
import { exchangeDialog } from "../character/money.mjs";
import { prepareCombatContext } from "./base/combat-context.mjs";
import { prepareGearContext, prepareMagicContext, applySignPick, applySignCost } from "./base/gear-magic-context.mjs";
import {
  prepareCraftContext, applyRecipeFilter, applyCraftFilter, applyCraftSearch,
  onCraftRecipe, onToggleMemorized, onUseAlchemical, onDrawBlood, onOpenHunting,
  onForage, onMapForage, onAttachEnhancement, onHandCannon, onRepairItem,
  onDisassembleItem, onEndAlchemyEffect, onApplyTattoo, onImplant, onTomeProcedure
} from "./character/craft-context.mjs";
import {
  updateCritWoundState,
  onRollSkill, onRollStat,
  onItemCreate, onItemEdit, onItemDelete, onItemToggleEquip, onItemToggleStored, onItemPost,
  onDetachEnhancement, onDetachCrossbowMod, onToggleLight, onOpenBank, onCashBankCheck,
  onEffectCreate, onEffectEdit, onEffectDelete, onEffectToggle,
  onOpenMedicsLedger, onDiagnoseDisease, onToggleStatus,
  onCritCreate, onCritStabilize, onCritTreat,
  onAttack, onReloadWeapon,
  onSetAdrenaline, onAdjustAdrenaline, onOpenAdrenaline,
  onStunSave, onDeathSave, onResetSaves, onRestTurn, onAimTurn, onRestDays, onManualDamage,
  onControlCheck, onRam, onGrappleManeuver, onEscapeGrapple,
  onVerbalAction, onDuelReset, onDuelIndulgence,
  onCtSpendReaction, onCtTrainTechnique, onCtUseReaction, onCtRollMishap,
  onCtOpenCatalog, onOpenCatalog, onCtToggleArmorLimb, onCtToggleArmorVisor,
  onCastSpell, onOpenRitualMaster, onEndMaintained, onRemoveHex,
  onDimeritiumTouch, onDimeritiumEnd,
  onChaosLeyLine, onChaosLeyDisconnect, onChaosGift, onChaosGiftUse, onChaosGoetia
} from "./base/item-helpers.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;
const TextEditor = foundry.applications.ux.TextEditor.implementation;

/** Шаблон листа для тех, у кого право «Ограниченный»: только то, что видно со стороны. */
const LIMITED_TEMPLATE = "systems/vedmak/templates/actor/limited.hbs";

/**
 * Действия, которые остаются у того, кто лист только смотрит (наблюдатель, закрытый компендиум):
 * вкладки, просмотр предмета и эффекта, карточка в чат, монеты из добычи в свой кошелёк.
 */
const VIEW_ACTIONS = new Set(["tab", "itemEdit", "effectEdit", "itemPost", "abilityPost", "lootCoins",
  "toggleTrainedOnly", "toggleCombatView", "showPortrait", "readTome"]);

/**
 * Действия на строках, которые сами что-то показывают (основа проверки, надето ли, включён ли эффект, какие
 * состояния висят): без права правки строка остаётся, но не нажимается. Остальные кнопки правки прячутся.
 */
const INERT_ACTIONS = new Set(["rollSkill", "rollStat", "rollDefining", "rollAbility", "attack", "verbalAction",
  "stunSave", "deathSave", "toggleStatus", "itemToggleEquip", "effectToggle", "toggleMemorized", "editImage", "setAdrenaline"]);

/**
 * Тихая прокрутка (PLAN 4.344): во время прокрутки вкладки ей ставится класс `vd-scrolling` (стиль снимает наведение у
 * содержимого), через 150 мс после последнего сдвига — снимается. Слушатель один на окно: элемент окна живёт между
 * перерисовками, а `scroll` не всплывает — ловим на погружении.
 */
/** Firefox обновляет наведение и во время прокрутки — там класс окупается; Chromium (и приложение Foundry) — нет, а смена
    класса пересчитывает стили всего содержимого вкладки: рывок 40–60 мс в начале прокрутки «Навыков» (PLAN 4.349). */
const QUIET_TAB = globalThis.CSS?.supports?.("-moz-appearance", "none") ?? false;

function bindScrollQuiet(root) {
  if (!root || root.dataset.vdScrollQuiet) return;
  root.dataset.vdScrollQuiet = "1";
  const timers = new WeakMap();
  root.addEventListener("scroll", event => {
    const el = event.target;
    if (!(el instanceof HTMLElement) || !el.classList.contains("tab")) return;
    if (!timers.has(el)) {
      if (QUIET_TAB) el.classList.add("vd-scrolling");
      // Анимации экрана паузы на это время замирают (PLAN 4.347): за окном их не видно, а видеокарта не размывает
      // заново фон под окном на каждом кадре прокрутки
      document.getElementById("pause")?.classList.add("vd-hold");
    }
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => {
      timers.delete(el);
      if (QUIET_TAB) el.classList.remove("vd-scrolling");
      document.getElementById("pause")?.classList.remove("vd-hold");
    }, 150));
  }, { capture: true, passive: true });
}

export class VedmakActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {

  static DEFAULT_OPTIONS = {
    classes: ["vedmak", "sheet", "actor"],
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      rollSkill: onRollSkill,
      rollStat: onRollStat,
      itemCreate: onItemCreate,
      itemEdit: onItemEdit,
      itemDelete: onItemDelete,
      itemToggleEquip: onItemToggleEquip,
      itemToggleStored: onItemToggleStored,
      // Контейнеры (PLAN 4.313): «Положить в…», «Достать» и быстрое использование расходуемого из носимой сумки
      containerPut: async function (_e, t) { const it = this.actor.items.get(t.closest("[data-item-id]")?.dataset.itemId); if (it) await chooseContainer(this.actor, it); },
      containerTakeOut: async function (_e, t) { const it = this.actor.items.get(t.closest("[data-item-id]")?.dataset.itemId); if (it) await takeOut(this.actor, it); },
      useBagConsumable: VedmakActorSheet.#onUseBagConsumable,
      readTome: VedmakActorSheet.#onReadTome,
      openVerbalDuel: VedmakActorSheet.#onOpenVerbalDuel,
      itemPost: onItemPost,
      effectCreate: onEffectCreate,
      effectEdit: onEffectEdit,
      effectDelete: onEffectDelete,
      effectToggle: onEffectToggle,
      toggleTrainedOnly: VedmakActorSheet.#onToggleTrainedOnly,
      attack: onAttack,
      reloadWeapon: onReloadWeapon,
      setAdrenaline: onSetAdrenaline,
      adjustAdrenaline: onAdjustAdrenaline,
      openAdrenaline: onOpenAdrenaline,
      stunSave: onStunSave,
      deathSave: onDeathSave,
      resetSaves: onResetSaves,
      toggleStatus: onToggleStatus,
      critCreate: onCritCreate,
      critStabilize: onCritStabilize,
      critTreat: onCritTreat,
      restTurn: onRestTurn,
      aimTurn: onAimTurn,
      restDays: VedmakActorSheet.#onRestDays,
      manualDamage: onManualDamage,
      controlCheck: onControlCheck,
      ram: onRam,
      grappleManeuver: onGrappleManeuver,
      escapeGrapple: onEscapeGrapple,
      castSpell: onCastSpell,
      openRitualMaster: onOpenRitualMaster,
      endMaintained: onEndMaintained,
      removeHex: onRemoveHex,
      toggleLight: onToggleLight,
      dimeritiumTouch: onDimeritiumTouch,
      dimeritiumEnd: onDimeritiumEnd,
      chaosLeyLine: onChaosLeyLine,
      chaosLeyDisconnect: onChaosLeyDisconnect,
      chaosGift: onChaosGift,
      chaosGiftUse: onChaosGiftUse,
      chaosGoetia: onChaosGoetia,
      profileSheet: VedmakActorSheet.#onProfileSheet,
      verbalAction: onVerbalAction,
      duelReset: onDuelReset,
      duelIndulgence: onDuelIndulgence,
      detachEnhancement: onDetachEnhancement,
      detachCrossbowMod: onDetachCrossbowMod,
      showPortrait: VedmakActorSheet.#onShowPortrait,
      ctSpendReaction: onCtSpendReaction,
      ctTrainTechnique: onCtTrainTechnique,
      ctUseReaction: onCtUseReaction,
      ctRollMishap: onCtRollMishap,
      ctOpenCatalog: onCtOpenCatalog,
      openCatalog: onOpenCatalog,
      ctToggleArmorLimb: onCtToggleArmorLimb,
      ctToggleArmorVisor: onCtToggleArmorVisor,
      openBank: onOpenBank,
      // Обмен у менялы — у персонажа и НИП-гуманоида (PLAN 4.358)
      moneyExchange: async function () { await exchangeDialog(this.actor); },
      // Ремесло, починка, разборка, татуировки, вживление — у персонажа и НИП-гуманоида (PLAN 4.358)
      craftRecipe: onCraftRecipe,
      toggleMemorized: onToggleMemorized,
      useAlchemical: onUseAlchemical,
      drawBlood: onDrawBlood,
      openHunting: onOpenHunting,
      forage: onForage,
      mapForage: onMapForage,
      attachEnhancement: onAttachEnhancement,
      repairItem: onRepairItem,
      handCannon: onHandCannon,
      disassembleItem: onDisassembleItem,
      endAlchemyEffect: onEndAlchemyEffect,
      applyTattoo: onApplyTattoo,
      implant: onImplant,
      tomeProcedure: onTomeProcedure,
      cashBankCheck: onCashBankCheck,
      openMedicsLedger: onOpenMedicsLedger,
      diagnoseDisease: onDiagnoseDisease
    }
  };

  /* ------------------------- Ограниченный доступ ------------------------- */

  /**
   * Право ниже «Наблюдателя»: Foundry открывает лист уже с «Ограниченного» (viewPermission), и игрок видел бы
   * всё — у чудовища заметки ведущего, знания, которые по правилам открывает проверка, добычу и параметры.
   * Такому зрителю — один короткий лист: имя, портрет и то, что видно со стороны.
   */
  get limitedView() {
    return !this.document.testUserPermission(game.user, "OBSERVER");
  }

  /**
   * Имя для короткого листа — с токена, если лист открыт с несвязанного токена: ведущий мог назвать токен
   * «Тварь из болота», чтобы не выдать, кто это.
   */
  get limitedName() {
    return this.token?.name || this.actor.name;
  }

  /** Заголовок окна короткого листа — тем же именем, без вида актора. */
  get title() {
    return this.document && this.limitedView ? this.limitedName : super.title;
  }

  /** Какой вид листа нарисован сейчас: права могут смениться при открытом листе. */
  #limited = false;

  /** Размер окна для вида листа: короткий — узкий и по высоте содержимого, полный — как в DEFAULT_OPTIONS класса. */
  #viewPosition(limited) {
    if (limited) return { width: 480, height: "auto" };
    const position = {};
    // DEFAULT_OPTIONS есть у каждого класса цепочки: от общего предка к листу, поздние перекрывают ранние
    const chain = [...this.constructor.inheritanceChain()].reverse();
    for (const cls of chain) {
      if (Object.hasOwn(cls, "DEFAULT_OPTIONS")) Object.assign(position, cls.DEFAULT_OPTIONS.position);
    }
    return this._scalePosition(position);
  }

  /** Масштаб содержимого листа (лист персонажа — настройка, PLAN 4.214); окно по умолчанию — в том же масштабе. */
  get sheetScale() { return 1; }
  _scalePosition(position) {
    const k = this.sheetScale;
    if (k === 1) return position;
    const out = { ...position };
    for (const key of ["width", "height"]) if (typeof out[key] === "number") out[key] = Math.round(out[key] * k);
    return out;
  }
  /** Окно полного листа по умолчанию — для смены масштаба на открытом листе. */
  scaledPosition() { return this.#viewPosition(this.#limited); }

  /** Короткий лист — узким окном по высоте содержимого. */
  _initializeApplicationOptions(options) {
    options = super._initializeApplicationOptions(options);
    if (!options.document.testUserPermission(game.user, "OBSERVER")) {
      options.position = { ...options.position, width: 480, height: "auto" };
      options.classes.push("limited");
    } else options.position = this._scalePosition(options.position);
    return options;
  }

  /** Вместо вкладок — одна часть «limited» (так же Foundry меняет набор частей в своих листах). */
  _configureRenderParts(options) {
    if (!this.#limited) return super._configureRenderParts(options);
    return { limited: { template: LIMITED_TEMPLATE, templates: [] } };
  }

  /** Сменился вид листа — старые части убрать целиком, иначе новые встанут рядом с ними. */
  _replaceHTML(result, content, options) {
    if (options.vedmakResetParts) content.replaceChildren();
    super._replaceHTML(result, content, options);
    // Ненарисованным вкладкам — пустое место в своём порядке: когда их откроют, Foundry заменит его на месте,
    // а не допишет вкладку в конец окна
    if (this.#limited) return;
    let prev = null;
    for (const id of Object.keys(this.constructor.PARTS)) {
      let el = content.querySelector(`:scope > [data-application-part="${id}"]`);
      if (!el && this.#staleParts.has(id)) {
        el = document.createElement("section");
        el.className = "tab";
        el.dataset.group = "primary";
        el.dataset.tab = id;
        el.dataset.applicationPart = id;
        if (prev) prev.after(el);
        else content.prepend(el);
      }
      if (el) prev = el;
    }
  }

  static #onShowPortrait() {
    const actor = this.actor;
    new foundry.applications.apps.ImagePopout({ src: actor.img, uuid: actor.uuid, window: { title: this.limitedName } })
      .render({ force: true });
  }

  /** В меню «…» заголовка — замер скорости листа (module/apps/perf.mjs): цифры с компьютера игрока. */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if (!this.#limited) controls.push({ label: "Замер скорости листа", action: "profileSheet" });
    return controls;
  }

  static async #onProfileSheet() {
    const { profileSheet } = await import("../apps/perf.mjs");
    await profileSheet(this);
  }

  static async #onRestDays() {
    if (game.vedmak?.camp?.open) {
      return game.vedmak.camp.open({ actors: [this.actor] });
    }
    return onRestDays.call(this);
  }

  static #onToggleTrainedOnly() {
    this.trainedOnly = !this.trainedOnly;
    this.render();
  }

  /* ------------------------- Чужие правки во время набора ------------------------- */

  /** Перерисовка отложена до выхода из поля (PLAN 4.258). */
  #typingHold = false;

  /** Поле листа, где сейчас набирают текст, или null. */
  #typingField() {
    const el = document.activeElement;
    if (!el || !this.element?.contains(el)) return null;
    if (el.matches?.('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select') || el.isContentEditable) return el;
    return null;
  }

  /**
   * Другой человек поменял этого персонажа, пока здесь набирают текст в поле, — перерисовать после выхода из поля:
   * раньше лист перерисовывался сразу, и набранное пропадало (поле возвращалось к прежнему значению).
   */
  render(options = {}, _options = {}) {
    const force = typeof options === "boolean" ? options : !!options?.force;
    const renderContext = options?.renderContext ?? _options?.renderContext;
    // Смена хода в Foundry зовёт Combat#updateCombatantActors -> actor.render(false, { renderContext: "updateCombat" })
    // у всех участников боя. Листы актёра не показывают очередь ходов (кроме длительности эффектов на вкладке effects).
    if (this.rendered && !force && renderContext === "updateCombat" && this.tabGroups?.primary !== "effects") {
      return Promise.resolve(this);
    }
    const field = this.rendered && !force ? this.#typingField() : null;
    if (field && Date.now() - (this.actor?._vdRemoteAt ?? 0) < 2000) {
      if (!this.#typingHold) {
        this.#typingHold = true;
        field.addEventListener("focusout", () => setTimeout(() => {
          this.#typingHold = false;
          if (this.rendered) this.render();
        }, 0), { once: true });
      }
      return Promise.resolve(this);
    }
    return super.render(options, _options);
  }

  /**
   * Пока перерисовка отложена, форма листа хранит прежние значения других полей — отправить всю форму значило бы
   * откатить чужую правку. Поэтому отправляется только изменённое поле.
   */
  async _onChangeForm(formConfig, event) {
    const el = event.target;
    if (this.#typingHold && el?.name && el.form === this.form) {
      const data = new foundry.applications.ux.FormDataExtended(this.form).object;
      if (el.name in data) {
        await this.document.update({ [el.name]: data[el.name] });
        return;
      }
    }
    return super._onChangeForm(formConfig, event);
  }

  /** Показывать только изученные навыки (состояние окна, не документа). */
  trainedOnly = false;
  /** Строка поиска навыка (PLAN 4.275): переживает перерисовку листа */
  skillFind = "";

  /* ------------------------- Контейнеры (PLAN 4.313) ------------------------- */

  /**
   * Вещь брошена на контейнер — положить (чужую сначала получить, потом положить); вещь из контейнера брошена на
   * свободное место вкладки «Снаряжение» — достать.
   */
  /** Подсветка контейнера под перетаскиваемой вещью; гаснет, когда тащить перестали (dragover идёт непрерывно). */
  _onDragOver(event) {
    super._onDragOver?.(event);
    const bag = event.target?.closest?.("[data-container-id]") ?? null;
    if (bag !== this.#dropBag) {
      this.#dropBag?.classList.remove("drop-on");
      bag?.classList.add("drop-on");
      this.#dropBag = bag;
    }
    clearTimeout(this.#dropBagTimer);
    this.#dropBagTimer = setTimeout(() => this.#clearDropBag(), 180);
  }

  #dropBag = null;
  #dropBagTimer = null;
  #clearDropBag() {
    clearTimeout(this.#dropBagTimer);
    this.#dropBag?.classList.remove("drop-on");
    this.#dropBag = null;
  }

  async _onDropItem(event, item) {
    this.#clearDropBag();
    if (!this.actor.isOwner) return super._onDropItem(event, item);
    const bag = event.target?.closest?.("[data-container-id]");
    const c = bag ? this.actor.items.get(bag.dataset.containerId) : null;
    if (item?.parent === this.actor) {
      if (c && c.id !== item.id) { await putInto(this.actor, item, c); return null; }
      if (!bag && item.system?.inside && event.target?.closest?.(".gear-tab")) { await takeOut(this.actor, item); return null; }
      return super._onDropItem(event, item);
    }
    const result = await super._onDropItem(event, item);
    if (c && result instanceof Item && result.parent === this.actor && result.id !== c.id) await putInto(this.actor, result, c);
    return result;
  }

  /* ------------------------- Перерисовка видимого ------------------------- */

  /** Вкладки, которые изменились, пока были скрыты: дорисуются, когда их откроют. */
  #staleParts = new Set();

  /**
   * Повторная перерисовка без явного списка частей (изменился актор, его предмет или эффект, действие листа)
   * рисует только шапку, полосу вкладок и открытую вкладку. Остальные вкладки помечаются устаревшими:
   * раньше каждое изменение поля перестраивало все семь-девять вкладок, и лист подвисал на каждой правке.
   */
  _configureRenderOptions(options) {
    const firstRender = options.isFirstRender ?? !this.rendered;
    // Права сменились при открытом листе (дали «Наблюдателя» или отняли) — другой вид, рисуем всё заново
    const limited = this.limitedView;
    const modeChanged = !firstRender && limited !== this.#limited;
    this.#limited = limited;
    if (modeChanged) {
      options.parts = undefined;
      options.vedmakResetParts = true;
      this.#staleParts.clear();
      // Размер короткого листа («auto» по высоте) записан в options.position, а ApplicationV2 после каждой
      // отрисовки применяет его снова — позже _onRender, и setPosition оттуда перебивался бы. Поэтому меняем сами
      // параметры окна, до super: тогда и автоподбор размера не вернётся, и после смены размер правильный.
      Object.assign(this.options.position, this.#viewPosition(limited));
    }
    // Первое открытие — тоже только открытая вкладка: остальные дорисует changeTab (PLAN 4.73). Раньше лист при
    // открытии строил все семь-девять вкладок разом — одна задача на 180–280 мс
    const lazy = !modeChanged && !options.parts;
    super._configureRenderOptions(options);
    // Заголовок окна Foundry обновляет, только когда у документа сменилось имя; у короткого листа заголовок —
    // имя с токена, у полного — с видом актора, так что при смене вида обновляем его принудительно
    if (modeChanged && this.hasFrame) options.window = Object.assign(options.window ?? {}, { title: this.title });
    if (this.#limited) {
      options.parts = ["limited"];
      return;
    }
    const parts = options.parts ??= Object.keys(this.constructor.PARTS);
    if (!lazy) {
      for (const p of parts) this.#staleParts.delete(p);
      return;
    }
    const tabIds = new Set(this.constructor.TABS?.primary?.tabs?.map(t => t.id) ?? []);
    // До первой отрисовки tabGroups ещё пуст — открытой будет начальная вкладка
    const primary = this.constructor.TABS?.primary;
    const active = this.tabGroups.primary ?? primary?.initial ?? primary?.tabs?.[0]?.id;
    if (!active) return;
    options.parts = parts.filter(p => {
      if (!tabIds.has(p) || p === active) {
        this.#staleParts.delete(p);
        return true;
      }
      this.#staleParts.add(p);
      return false;
    });
  }

  /** «Ремесло»: подвкладки, уже отрисованные в DOM (остальные подгружаются при первом переключении). */
  _loadedCraftPanes = new Set(["alchemy"]);
  /** «Ремесло» → «Компоненты»: отбор по субстанции (ключ или ""); живёт в окне, без перерисовки листа. */
  craftFilter = "";
  /** «Ремесло» → «Чертежи и формулы»: показывать только рецепты, для которых есть всё нужное. */
  craftReadyOnly = false;
  /** «Ремесло»: раскрытые по щелчку карточки (переживают перерисовку, PLAN 4.323). */
  _craftOpen = new Set();

  /** Открыли вкладку, которая менялась в скрытом виде, — дорисовать её. */
  changeTab(tab, group, options = {}) {
    super.changeTab(tab, group, options);
    if (group === "craft") {
      if (!this._loadedCraftPanes.has(tab)) {
        this._loadedCraftPanes.add(tab);
        this.render({ parts: ["craft"] });
      } else if ((this._tabSearch?.craft ?? "").trim()) {
        applyCraftSearch(this);
      }
    }
    if (group === "primary" && this.#staleParts.has(tab)) {
      this.#staleParts.delete(tab);
      // Вкладка рисуется впервые — проявить уже нарисованную, а не пустое место под неё
      this.render({ parts: [tab] }).then(() => animateTab(this.element, group, tab));
      return;
    }
    animateTab(this.element, group, tab);
  }

  /**
   * Привести вкладки к текущему состоянию `tabGroups`. Отрисовка идёт долго (контекст готовится асинхронно), и если
   * за это время переключили вкладку, перерисованная часть приходит с классом `active` по старому состоянию, а новая
   * вкладка уже получила его от changeTab: открытыми оказываются две. Поэтому после каждой отрисовки класс
   * расставляется заново — только у вкладки из `tabGroups`.
   */
  #syncTabs() {
    if (this.#limited) return;
    for (const [group, tab] of Object.entries(this.tabGroups)) {
      if (!tab) continue;
      const sections = this.element.querySelectorAll(`.tab[data-group="${group}"]`);
      // Нужной вкладки в разметке нет (часть ещё не нарисована) — ничего не гасим, иначе не останется ни одной
      if (!Array.from(sections).some(s => s.dataset.tab === tab)) continue;
      for (const section of sections) section.classList.toggle("active", section.dataset.tab === tab);
      for (const nav of this.element.querySelectorAll(`.tabs [data-group="${group}"]`)) {
        const on = nav.dataset.tab === tab;
        nav.classList.toggle("active", on);
        if (nav.localName === "button") nav.ariaPressed = `${on}`;
      }
    }
  }

  /** Какие слушатели уже висят на элементе: элементы вкладок, которые не перерисовывались, второй не получают. */
  #bound = new WeakMap();

  /**
   * Повесить слушатель на элементы листа по селектору — по одному разу на элемент.
   * @param {string} selector
   * @param {string} type — событие
   * @param {(event: Event, el: HTMLElement) => any} handler
   */
  _listen(selector, type, handler) {
    const key = `${type} ${selector}`;
    for (const el of this.element.querySelectorAll(selector)) {
      let keys = this.#bound.get(el);
      if (!keys) this.#bound.set(el, keys = new Set());
      if (keys.has(key)) continue;
      keys.add(key);
      el.addEventListener(type, event => handler(event, el));
    }
  }

  /* --------------------------- Подготовка контекста --------------------------- */

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    const system = actor.system;
    Object.assign(context, {
      actor, system,
      systemFields: system.schema.fields,
      editable: this.isEditable,
      owner: actor.isOwner,
      isGM: game.user.isGM,
      config: CONFIG.VEDMAK,
      isCharacter: actor.type === "character",
      // НИП-гуманоид (PLAN 4.358): снаряжение как у персонажа — кошелёк, нагрузка, обмен, боевые приёмы
      isHumanoidNpc: actor.type === "monster" && !!system.isHumanoid,
      fullInventory: actor.type === "character" || (actor.type === "monster" && !!system.isHumanoid),
      trainedOnly: this.trainedOnly,
      limited: this.#limited
    });
    // Короткому листу хватает имени и портрета; что ещё видно со стороны — добавляют листы персонажа и чудовища
    if (this.#limited) {
      context.limitedName = this.limitedName;
      return context;
    }

    context.stats = Object.entries(system.stats).map(([key, s]) => ({ key, ...s, rollable: key !== "luck" }));

    // Полосы ПЗ, Вын и Токсичности в шапке
    const d = system.derived;
    const pct = (v, m) => (m > 0 ? Math.max(0, Math.min(100, Math.round((v / m) * 100))) : 0);
    const hpTemp = actor.type === "character" ? Math.max(0, Number(system.adrenaline?.tempHp ?? 0)) : 0;
    const hpPct = pct(system.hp.value, system.hp.max);
    const hpTempPct = hpTemp > 0 ? Math.min(100 - hpPct, pct(hpTemp, system.hp.max)) : 0;
    const hpState = [d.dying ? "dying" : d.wounded ? "wounded" : "", hpTemp > 0 ? "has-temp" : ""].filter(Boolean).join(" ");
    const hpBaseHint = d.dying ? "При смерти: все параметры ⅓, нужны испытания против смерти"
      : `Порог ранения ${d.woundThreshold}: ниже него Реа, Лвк, Инт и Воля вдвое`;
    context.vitals = [
      {
        key: "hp", label: "ПЗ", full: "ПЗ", name: "system.hp.value", value: system.hp.value, max: system.hp.max,
        pct: hpPct, extraPct: hpTempPct,
        extra: hpTemp > 0 ? `+${hpTemp}` : "",
        extraHint: hpTemp > 0 ? `Временные ПЗ от адреналина: +${hpTemp} (поглощают урон первыми, сгорают в конце боя)` : "",
        notch: pct(d.woundThreshold, system.hp.max),
        state: hpState,
        hint: hpTemp > 0 ? `${hpBaseHint} · Временных ПЗ от адреналина: +${hpTemp}` : hpBaseHint
      },
      {
        key: "sta", label: "Вын", full: "ВЫНОСЛИВОСТЬ", name: "system.sta.value", value: system.sta.value, max: system.sta.max,
        pct: pct(system.sta.value, system.sta.max),
        hint: `Отдых восстанавливает ${d.rec} за ход`
      }
    ];
    if (system.toxicity) {
      const tox = system.toxicity;
      context.vitals.push({
        key: "tox", label: "Токс", full: "ТОКСИЧНОСТЬ", name: "system.toxicity.value", value: tox.value, max: tox.max, suffix: "%",
        notch: 50, notchHint: "Выше половины — дурнота",
        pct: pct(tox.value, tox.max), extraPct: pct(tox.active, tox.max), state: tox.over ? "over" : "",
        hint: tox.active ? `Своё ${tox.value}% + эликсиры и отвары ${tox.active}% = ${tox.total}% из ${tox.max}%`
          : `Сверх ${tox.max}% — отравление и испытание Стойкости`
      });
    }

    // Производные — порядок как на листе книги
    context.derived = [
      { key: "vigor", value: d.vigor },
      { key: "stun", value: d.stun },
      { key: "run", value: d.run, unit: "м" },
      { key: "leap", value: d.leap, unit: "м" },
      { key: "enc", value: d.enc, unit: "кг" },
      { key: "rec", value: d.rec },
      { key: "woundThreshold", value: d.woundThreshold },
      { key: "resolve", value: d.resolve }
    ].map(x => ({ ...DERIVED[x.key], ...x }));

    return context;
  }

  /** Контекст вкладок собирается лениво — только для реально перерисовываемой части (ускорение открытия листа). */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (context.tabs?.[partId]) context.tab = context.tabs[partId];
    if (this.#limited) return context;
    if (partId === "skills") this.#prepareSkillsContext(context);
    else if (partId === "gear") prepareGearContext(this.actor, context);
    else if (partId === "craft" && this.constructor.PARTS?.craft && context.fullInventory) {
      context.craftTabs = this._prepareTabs("craft");
      context.craft = prepareCraftContext(this.actor, {
        activeCraft: this.tabGroups.craft ?? "alchemy",
        loadedPanes: this._loadedCraftPanes,
        filter: this.craftFilter,
        readyOnly: this.craftReadyOnly
      });
    }
    else if (partId === "magic") prepareMagicContext(this.actor, context);
    else if (partId === "combat") this.#prepareCombatContext(context);
    else if (partId === "effects") prepareEffectsContext(this.actor, context);
    return context;
  }

  #prepareSkillsContext(context) {
    const system = this.actor.system;
    const groups = skillsByStat();
    context.skillGroups = SKILL_STATS.map(stat => ({
      stat,
      label: STATS[stat].label,
      abbr: STATS[stat].abbr,
      value: system.stats[stat].effective,
      skills: groups[stat]
        .map(def => ({ ...def, ...system.skills[def.key], key: def.key }))
        .filter(s => !this.trainedOnly || s.trained || s.profession)
    }));
    context.hasSkills = context.skillGroups.some(g => g.skills.length);
    context.skillCols = balanceColumns(context.skillGroups.filter(g => g.skills.length), g => g.skills.length + 2)
      .filter(col => col.length);
  }

  #prepareCombatContext(context) {
    prepareCombatContext(this.actor, context);
    if (this.constructor.TABS?.combat) {
      if (this.tabGroups.combat === "techniques" && !context.showCombatTechniques) this.tabGroups.combat = "fight";
      if (this.tabGroups.combat === "social" && !context.showSocialCombat) this.tabGroups.combat = "fight";
      context.combatTabs = this._prepareTabs("combat");
    }
  }

  /** Обогатить HTML-поле для просмотра в редакторе (с кэшем по строке и правам, чтобы не перепарсивать @UUID на каждой перерисовке). */
  #enrichCache = new Map();
  async enrich(html) {
    const raw = String(html ?? "");
    if (!raw) return "";
    const secrets = Boolean(this.document.isOwner);
    const key = `${secrets ? 1 : 0}:${raw}`;
    if (this.#enrichCache.has(key)) return this.#enrichCache.get(key);
    const out = await TextEditor.enrichHTML(raw, { secrets, relativeTo: this.document });
    if (this.#enrichCache.size >= 32) this.#enrichCache.clear();
    this.#enrichCache.set(key, out);
    return out;
  }

  /* ------------------------------ Отрисовка DOM ------------------------------ */

  /** Выбранный знак (id предмета) и вложенная Вын по знакам. */
  signPick = "";
  signCost = {};

  /** Применить строку поиска навыка к уже отрисованному списку. */
  #applySkillFind() {
    const q = (this.skillFind ?? "").trim().toLowerCase();
    for (const group of this.element.querySelectorAll(".skill-group")) {
      const whole = !q || group.querySelector(".group-head .bronze-tag")?.textContent.toLowerCase().includes(q);
      let any = false;
      for (const line of group.querySelectorAll(".skill-line")) {
        const hit = whole || line.querySelector(".hit .name")?.textContent.toLowerCase().includes(q);
        line.style.display = hit ? "" : "none";
        any ||= hit;
      }
      group.style.display = any ? "" : "none";
    }
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    this.#typingHold = false;
    closeItemMenu();
    if (options.vedmakResetParts) {
      this.element.classList.toggle("limited", this.#limited);
      this.setPosition(this.#viewPosition(this.#limited));
    }
    const parts = Array.isArray(options?.parts) ? options.parts : null;
    const hasPart = id => !parts || parts.includes(id);
    // Наблюдатель: кнопки правки спрятаны, строки с проверками и переключателями видны, но не нажимаются
    markLockedActions(this, { view: VIEW_ACTIONS, inert: INERT_ACTIONS });
    // Редкие кнопки предметов — в меню по правой кнопке (PLAN 4.258)
    bindItemMenu(this);
    // Прокрутка вкладки (PLAN 4.344): пока крутят, у содержимого нет наведения — строки под курсором не пересчитывают
    // стили и не перерисовываются каждый кадр (в Firefox это было главной ценой прокрутки вместе с тенями)
    bindScrollQuiet(this.element);
    // Поиск навыка (PLAN 4.275): прячет строки не по запросу и пустые группы; запрос по названию параметра оставляет группу целиком
    if (hasPart("skills")) {
      for (const input of this.element.querySelectorAll("input.skill-find:not([data-sheet-search])")) input.value = this.skillFind;
      if ((this.skillFind ?? "").trim()) this.#applySkillFind();
    }
    // Сворачиваемые блоки (особенности расы в «Дневнике», сопротивления чудовища): запоминаем выбор в браузере
    const foldNodes = parts
      ? parts.flatMap(p => [...this.element.querySelectorAll(`[data-application-part="${p}"] details[data-fold-key]`)])
      : this.element.querySelectorAll("details[data-fold-key]");
    for (const det of foldNodes) {
      const key = `vedmak.fold.${det.dataset.foldKey}`;
      try {
        const saved = localStorage.getItem(key);
        if (saved === "0" && det.open) det.open = false;
        else if (saved === "1" && !det.open) det.open = true;
      } catch { /* хранилище недоступно */ }
    }
    // Устаревшие скрытые вкладки держат прежние значения, а форма листа отправляется целиком: их поля ушли бы
    // вместе с правкой на открытой вкладке и откатили бы чужие изменения (кроны от ведущего, навыки из мастера).
    // Отключённые поля в форму не попадают; вкладку перерисует changeTab, когда её откроют.
    for (const part of this.#staleParts) {
      for (const el of this.element.querySelectorAll(`[data-application-part="${part}"] :is(input, select, textarea, prose-mirror, multi-checkbox, multi-select)`)) {
        el.disabled = true;
        el.setAttribute("disabled", "");
      }
    }
    // Наблюдатель: после DocumentSheetV2._toggleDisabled(true) возвращаем безопасные поля поиска и кнопки просмотра
    if (!this.isEditable) {
      for (const el of this.element.querySelectorAll(
        "input[data-sheet-search], input.skill-find, button[data-sign-pick], button.sub-filter, button.recipe-ready-filter, button[data-action]"
      )) {
        const part = el.closest("[data-application-part]")?.dataset.applicationPart;
        if (part && this.#staleParts.has(part)) continue;
        if (el.matches("button[data-action]") && !VIEW_ACTIONS.has(el.dataset.action)) continue;
        if (el.dataset.semDisabled === "1" || el.classList.contains("vd-locked") || el.classList.contains("vd-inert")) continue;
        el.disabled = false;
        el.removeAttribute("disabled");
      }
    }
    this.#syncTabs();
    // Шкалы ПЗ/Вын/Токсичности доезжают от прежнего значения к новому (PLAN 4.67)
    if (!parts || parts.some(p => p === "rail" || p === "header" || p === "combat" || p === "gear" || p === "body")) {
      animateVitals(this, this.element, this.actor.id);
    }
    if (hasPart("magic")) applySignPick(this);
    if (hasPart("craft")) {
      if (this.craftFilter) applyCraftFilter(this);
      if (this.craftReadyOnly) applyRecipeFilter(this);
      // Раскрытые карточки «Ремесла» остаются раскрытыми после перерисовки (PLAN 4.323)
      for (const id of this._craftOpen ?? []) {
        this.element.querySelector(`.craft-tab :is(.alch-card, .recipe-card, .enh-card)[data-item-id="${id}"]`)?.classList.add("open");
      }
    }
  }

  /** Перехват щелчков по кнопкам правки без права правки (view-only.mjs) и единые делегированные слушатели листа. */
  _attachFrameListeners() {
    super._attachFrameListeners();
    guardLockedActions(this, VIEW_ACTIONS);
    if (this.element.dataset.vdBaseDelegated) return;
    this.element.dataset.vdBaseDelegated = "1";
    // Поиск навыка: ввод фильтрует на месте без перерисовки
    this.element.addEventListener("input", event => {
      const input = event.target;
      if (!(input instanceof Element) || !input.matches("input.skill-find:not([data-sheet-search])")) return;
      this.skillFind = input.value;
      this.#applySkillFind();
    });
    // Сворачиваемые блоки: toggle не всплывает, ловим на погружении
    this.element.addEventListener("toggle", event => {
      const det = event.target;
      if (!(det instanceof Element) || det.tagName !== "DETAILS" || !det.dataset.foldKey) return;
      try { localStorage.setItem(`vedmak.fold.${det.dataset.foldKey}`, det.open ? "1" : "0"); } catch {}
    }, true);
    // Поля вне формы листа перехватываем на погружении — до _onChangeForm на корне формы
    this.element.addEventListener("change", async event => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.matches("input.skill-find, input[data-sheet-search]")) {
        // Строка поиска — не поле актёра: форму листа не отправляет
        event.stopPropagation();
        return;
      }
      if (target.matches("input.duel-resolve-value")) {
        // Решительность в дуэли — не поле формы: форма писала бы текущий максимум во флаг при каждом сохранении,
        // и после смены Воли или Инт Решительность не была бы полной («нет флага — максимум», verbal.mjs)
        event.stopPropagation();
        if (!(await setDuelResolve(this.actor, target.value))) this.render();
        return;
      }
      if (target.matches("input.shield-value")) {
        // Магический щит (Квен и т. п.) правится прямо на вкладке «Магия»; максимум не меньше значения (PLAN 4.261)
        event.stopPropagation();
        const v = Math.max(0, Math.round(Number(target.value) || 0));
        await this.actor.update({ "system.shield.value": v, "system.shield.max": Math.max(v, this.actor.system.shield?.max ?? 0) });
        return;
      }
      if (target.matches("input.item-field")) {
        // Поля предметов прямо в списках (количество и др.): пишем в предмет, а не в актора
        event.stopPropagation();
        const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
        if (item) {
          const field = String(target.dataset.field ?? "");
          let val = Number(target.value);
          if (!Number.isFinite(val)) val = 0;
          const minAttr = target.getAttribute("min");
          const maxAttr = target.getAttribute("max");
          const nonNegField = /(?:^|\.)(quantity|sp|max|reliability|weight|cost)(?:\.|$)/.test(field);
          if (minAttr !== null && minAttr !== "" && Number.isFinite(Number(minAttr))) {
            val = Math.max(Number(minAttr), val);
          } else if (nonNegField) {
            val = Math.max(0, val);
          }
          if (maxAttr !== null && maxAttr !== "" && Number.isFinite(Number(maxAttr))) {
            val = Math.min(Number(maxAttr), val);
          }
          if (String(val) !== String(target.value)) target.value = String(val);
          await item.update({ [field]: val });
        }
        return;
      }
      if (target.matches("select.crit-state")) {
        // Состояние критического ранения меняется прямо в списке — не даём форме листа сделать повторный submit
        event.stopPropagation();
        const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
        if (item) await updateCritWoundState(this.actor, item, target.value);
        return;
      }
    }, true);
    // «Магия»: выбор знака, его формы и Вын ступенькой — без перерисовки листа, выбор живёт в окне
    this.element.addEventListener("click", event => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const signBtn = target.closest("button[data-sign-pick]");
      if (signBtn) {
        event.preventDefault();
        this.signPick = signBtn.dataset.signPick;
        applySignPick(this);
        return;
      }
      const stepBtn = target.closest("button.cost-step");
      if (stepBtn) {
        event.preventDefault();
        const detail = stepBtn.closest(".sign-detail");
        if (!detail) return;
        this.signCost[detail.dataset.itemId] = (Number(detail.dataset.cost) || 1) + Number(stepBtn.dataset.step);
        applySignCost(this, detail);
        return;
      }
      // «Ремесло»: отбор по субстанции, «только готовые» рецепты и раскрытие карточки по щелчку
      const subBtn = target.closest("button.sub-filter");
      if (subBtn) {
        event.preventDefault();
        const sub = subBtn.dataset.substance ?? "";
        const onComponents = this.tabGroups.craft === "components";
        if (!onComponents) {
          this.craftFilter = sub;
          const alreadyLoaded = this._loadedCraftPanes.has("components");
          this.changeTab("components", "craft");
          if (alreadyLoaded) {
            applyCraftFilter(this);
            if ((this._tabSearch?.craft ?? "").trim()) applyCraftSearch(this);
          }
          return;
        }
        this.craftFilter = this.craftFilter === sub ? "" : sub;
        applyCraftFilter(this);
        if ((this._tabSearch?.craft ?? "").trim()) applyCraftSearch(this);
        return;
      }
      const readyBtn = target.closest("button.recipe-ready-filter");
      if (readyBtn) {
        event.preventDefault();
        this.craftReadyOnly = !this.craftReadyOnly;
        applyRecipeFilter(this);
        if ((this._tabSearch?.craft ?? "").trim()) applyCraftSearch(this);
        return;
      }
      const card = target.closest(".craft-tab :is(.alch-card, .recipe-card, .enh-card)");
      if (card && !target.closest("a, button, input, select, textarea, label, [data-action], .need, .target")) {
        const open = card.classList.toggle("open");
        this._craftOpen ??= new Set();
        if (open) this._craftOpen.add(card.dataset.itemId); else this._craftOpen.delete(card.dataset.itemId);
      }
    });
  }

  /** Открыть общий трекер словесной дуэли с текущим актёром (PLAN 4.366). */
  static #onOpenVerbalDuel() {
    return game.vedmak?.verbalDuel?.open?.({ actor: this.actor });
  }

  /** Быстрое использование расходуемого снаряжения (еда, напитки, бинты) прямо из носимой сумки (персонаж и НИП-гуманоид). */
  static async #onUseBagConsumable(_event, target) {
    if (!this.actor.isOwner && !game.user?.isGM) return;
    const id = target.closest("[data-item-id]")?.dataset.itemId;
    const item = id ? this.actor.items.get(id) : null;
    if (!item) return;
    if (isAway(item, this.actor)) return ui.notifications.warn(`«${item.name}» лежит не при себе — сначала заберите контейнер.`);
    const qty = Number(item.system?.quantity ?? 1);
    if (qty <= 0) return ui.notifications.warn(`«${item.name}» закончилось.`);
    const left = qty - 1;
    const effect = String(item.system?.effect ?? "").trim();
    const name = item.name;
    if (left <= 0) await item.delete();
    else await item.update({ "system.quantity": left });
    await postCard(this.actor, name,
      `<p>Использовано из сумки${left > 0 ? ` (осталось ${left})` : " (последнее)"}.</p>${effect ? `<p class="hint">${foundry.utils.escapeHTML(effect)}</p>` : ""}`,
      { icon: "fa-solid fa-utensils", cls: "item" });
  }

  /** Открыть привязанный к предмету снаряжения фолиант / свиток / табличку (PLAN 4.367). */
  static async #onReadTome(_event, target) {
    const id = target.closest("[data-item-id]")?.dataset.itemId;
    const item = id ? this.actor.items.get(id) : null;
    if (!item) return;
    return game.vedmak?.tomes?.openFromItem?.(item);
  }

  _onClose(options) {
    this.#typingHold = false;
    closeItemMenu();
    return super._onClose?.(options);
  }
}
