// Худ «Медальон на цепи» (PLAN 4.163; макет — design/12-hud-medallion): внизу по центру, без сплошной плиты. В центре —
// портрет токена в кованом ободе с дугами ПЗ и Вын, медальон стоит на подставке с выбитыми числами; по верхней дуге —
// камешки состояний. По цепи — два гнезда (удар или заклинание) и ярлыки «Действия», «Защита», «Магия», «Алхимия»:
// щелчок открывает список над медальоном. В бою: игроку — его персонаж, мастеру — выделенный токен или тот, чей ход.
// Вне боя — актор выделенного своего токена (настройка клиента «Худ вне боя»).

import { SYSTEM_ID, compareRu, setting, esc } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import { STATUS_EFFECTS, STATUS_HINTS } from "../combat/statuses.mjs";
import { attackSources, isWeaponUnloaded, reloadWeapon } from "../combat/attack.mjs";
import { adrenalineState, openAdrenalineDialog } from "../combat/adrenaline.mjs";
import { combatantFor } from "../combat/common.mjs";
import { manualDamage, restTurn, aimTurn, aimBonus } from "../combat/manual.mjs";
import { controlCheck } from "../combat/mounted.mjs";
import { MOUNTS, GRAPPLE_MANEUVERS } from "../config/combat.mjs";
import { escapeGrapple } from "../combat/saves.mjs";
import { verbalAction, activeVerbalGroups } from "../combat/verbal.mjs";
import { voEnabled, VO_HUD_QUICK } from "../config/verbal-overhaul.mjs";
import { castSpell, vigorUsed, maintainedSpells } from "../magic/cast.mjs";
import { endMaintained, extendOptionalSpell } from "../magic/effects.mjs";
import { useAlchemical } from "../crafting/alchemy.mjs";
import { flipToken, canFlip } from "./token-flip.mjs";
import { transform, extendForm, endForm, regainControl, trueFormState } from "../character/true-form.mjs";
import { bearFormState, bearTransform, bearRevert, MARDREM } from "../character/bear-form.mjs";
import { isSnail, igniSlime, applyIgniSlime } from "../character/snail-school.mjs";
import { hudMotion } from "../fx/hud-motion.mjs";
import { bindVolumeSlider } from "../fx/volume.mjs";
import { levelLabel } from "../config/magic.mjs";
import { describeChanges } from "../config/effects.mjs";
import { removeZones } from "../combat/zones.mjs";
import { analyzeMonsterTactics, triggerMonsterAbility, promptMonsterKnowledge, harvestMonsterLoot } from "../combat/tactics.mjs";
import { ctOpt } from "../config/combat-techniques.mjs";
import { reactionState, openReactionDialog, reactionTechniques, useTechniqueReaction, rollMishap } from "../combat/combat-techniques.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Словесные действия на худе — самые ходовые; остальные — на вкладке «Социальный бой» листа. */
const VERBAL_QUICK = ["persuade", "seduce", "deceive", "intimidate", "ignore", "changeSubject"];
// Защиты (стр. 151–153): что делает и каким навыком — так же, как в окне защиты (DEFENSE_TYPES)
const HUD_DEFENSES = [
  { key: "dodge", label: "Уклонение", sub: "от удара и выстрела", hint: "Уклонение/Изворотливость: уйти от удара или выстрела" },
  { key: "athletics", label: "Смена позиции", sub: "Атлетика · ½ Скор", hint: "При успехе можно сместиться на ½ Скор" },
  { key: "melee", label: "Блок оружием", sub: "Ближний бой · парир. −3", hint: "Блок оружием тратит 1 надёжности; парирование −3, атакующий ошеломлён" },
  { key: "brawling", label: "Блок рукой", sub: "Борьба · урон в руку", hint: "Удар приходится в подставленную руку, броня работает" }
];
/** Глагол флакона: что сделает щелчок. Группы списка «Алхимия». */
const ALCH_VERB = { drink: "выпить", apply: "применить", mutagen: "принять", oil: "нанести", throw: "бросить", trap: "поставить" };
const ALCH_GROUPS = [
  { id: "drink", label: "Эликсиры и отвары", match: f => ["elixir", "decoction", "mutagen"].includes(f.kind) || ["drink", "mutagen"].includes(f.action) },
  { id: "oil", label: "Масла", match: f => f.kind === "oil" || f.action === "oil" },
  { id: "throw", label: "Бомбы, яды и прочее", match: f => !(["elixir", "decoction", "mutagen", "oil"].includes(f.kind) || ["drink", "mutagen", "oil"].includes(f.action)) }
];
/** Порядок тонов в полосе активных эффектов: формы/щиты → магия → алхимия → позитив → негатив. */
const TONE_ORDER = { gold: 0, arcane: 1, alch: 2, good: 3, bad: 4 };

/** Срок действия эффекта: короткий бейдж (3 р. / 15 м / ∞) и полная подпись для тултипа. */
function effectTimer(effect, combat = null) {
  const f = effect.flags?.vedmak ?? {};
  if (f.maintain || f.spellBuff?.maintain || f.spellLink?.maintain || f.trueForm?.frenzy) {
    return { badge: "∞", long: f.trueForm?.frenzy ? "до возврата разума" : "поддерживается" };
  }
  const rounds = f.timed?.rounds > 0 ? f.timed.rounds : (f.statusRounds > 0 ? f.statusRounds : 0);
  if (rounds > 0) return { badge: `${rounds} р.`, long: `${rounds} р.` };
  // Аура зоны на цели (Ирден): срок берём у самой области сцены, если она активна
  if (f.zoneAura) {
    const z = canvas?.scene?.regions?.get(f.zoneAura)?.flags?.vedmak?.zone;
    if (z?.maintain) return { badge: "∞", long: "пока поддерживается" };
    if (z?.until && combat) {
      const left = Math.max(0, z.until - combat.round);
      if (left > 0) return { badge: `${left} р.`, long: `${left} р.` };
    }
    if (z?.expiresAt > (game.time.worldTime ?? 0)) {
      const sec = z.expiresAt - game.time.worldTime;
      if (sec < 60) {
        const r = Math.max(1, Math.ceil(sec / (CONFIG.time.roundTime || 3)));
        return { badge: `${r} р.`, long: `${r} р.` };
      }
      const mins = Math.ceil(sec / 60);
      return { badge: `${mins} м`, long: `${mins} мин.` };
    }
  }
  const raw = Number.isFinite(effect.duration?.secondsRemaining)
    ? effect.duration.secondsRemaining
    : (effect.isTemporary ? effect.updateDuration?.().remaining : null);
  if (Number.isFinite(raw) && raw > 0) {
    if (raw < 60) {
      const r = Math.max(1, Math.ceil(raw / (CONFIG.time.roundTime || 3)));
      return { badge: `${r} р.`, long: `${r} р.` };
    }
    const mins = Math.ceil(raw / 60);
    if (mins < 60) return { badge: `${mins} м`, long: `${mins} мин.` };
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return { badge: `${hrs} ч`, long: mins % 60 ? `${hrs} ч ${mins % 60} мин.` : `${hrs} ч` };
    const days = Math.ceil(hrs / 24);
    return { badge: `${days} д`, long: `${days} дн.` };
  }
  return { badge: "", long: "" };
}

/** Убрать HTML-теги из короткого описания эффекта для тултипа. */
const plainText = html => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** Тон подсветки значка в полосе активных эффектов: gold | arcane | alch | good | bad. */
function effectTone(effect, statusId) {
  const f = effect.flags?.vedmak ?? {};
  if (f.trueForm || f.bearForm || f.timed?.key === "shield" || f.maintain?.shield || /^Щит:/i.test(effect.name)) return "gold";
  if (f.alchemy || f.disinfected) return "alch";
  if (f.maintain || f.zoneAura || f.spellBuff || f.spellLink || f.snailSlime || String(f.timed?.key ?? "").startsWith("regen:")) return "arcane";
  if (statusId) return GOOD_STATUSES.includes(statusId) ? "good" : "bad";
  if (f.toxicPoison || f.berserk || f.glue || (f.rollMods?.all ?? 0) < 0) return "bad";
  const changes = effect.system?.changes ?? effect.changes ?? [];
  if (changes.length && changes.every(c => Number(c.value) < 0)) return "bad";
  return "arcane";
}

/** Описание модификаторов бросков (rollMods) одной строкой. */
function rollModsText(mods) {
  if (!mods) return "";
  if (mods.all) return `${mods.all > 0 ? `+${mods.all}` : `−${Math.abs(mods.all)}`} ко всем броскам`;
  return [["attack", "атаке"], ["defense", "защите"], ["skill", "проверкам"]]
    .filter(([k]) => mods[k])
    .map(([k, l]) => `${mods[k] > 0 ? `+${mods[k]}` : `−${Math.abs(mods[k])}`} к ${l}`)
    .join(" · ");
}

/** Иконка по умолчанию, если у эффекта пустой img. */
function fallbackIcon(tone, statusId) {
  if (statusId) return STATUS_EFFECTS.find(s => s.id === statusId)?.img || "icons/svg/hazard.svg";
  if (tone === "gold") return "icons/svg/shield.svg";
  if (tone === "alch") return "icons/svg/regen.svg";
  if (tone === "bad") return "icons/svg/hazard.svg";
  return "icons/svg/aura.svg";
}

/** Собрать тултип для значка полосы активных эффектов. */
function buildBuffTip(name, { timer = "", lines = [], hint = "" } = {}) {
  const out = [`<b>${esc(name)}</b>${timer ? ` — ${esc(timer)}` : ""}`];
  for (const l of lines) if (l) out.push(esc(l));
  if (hint) out.push(`<i>${esc(hint)}</i>`);
  return out.join("<br>");
}
/** Полезные состояния — зелёная эмаль, остальные — киноварь. */
const GOOD_STATUSES = ["activeDodge", "invisible"];
/** Виды магии в гримуаре — порядок и подписи; уровни — порядок внутри вида. */
const MAGIC_ORDER = ["sign", "spell", "invocation", "ritual", "hex", "gift", "vampire"];
const MAGIC_GROUP_LABELS = { sign: "Знаки", spell: "Заклинания", invocation: "Инвокации", ritual: "Ритуалы", hex: "Порчи", gift: "Дары", vampire: "Вампирская" };
const LEVEL_ORDER = ["novice", "journeyman", "master", "archPriest"];
const ELEMENT_ORDER = ["fire", "water", "air", "earth", "mixed"];

/* Геометрия медальона: SVG 240×210, центр кольца (75, 75) в координатах рисунка = (120, 105) в пикселях */
const CX = 120, CY = 105, R_GROOVE = 57;
const P = (r, a) => [CX + r * Math.sin(a * Math.PI / 180), CY - r * Math.cos(a * Math.PI / 180)];
const arc = (r, a1, a2, sweep) => {
  const [x1, y1] = P(r, a1), [x2, y2] = P(r, a2);
  const large = Math.abs(a2 - a1) > 180 ? 1 : 0;
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
};
/** Пути дуг: ПЗ — слева снизу вверх, Вын — справа снизу вверх, Энергия — внутри, через верх. */
const ARCS = {
  hp: arc(R_GROOVE, 205, 358, 1),
  sta: arc(R_GROOVE, 155, 2, 0),
  en: arc(49.6, 208, 512, 1)
};
/** Насечки обода: каждые 10°, у сторон света длиннее. */
const TICKS = Array.from({ length: 36 }, (_, i) => {
  const a = i * 10, long = a % 90 === 0, [x1, y1] = P(long ? 63 : 67.5, a), [x2, y2] = P(71, a);
  return { x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1), w: long ? 1.3 : .8 };
});
/** Места камешков на ободе: сначала ближе к верху, потом ниже. */
const STONE_ANGLES = [-40, 40, -57, 57, -73, 73];

export class CombatHud extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-combat-hud",
    classes: ["vedmak", "vedmak-hud"],
    window: { frame: false, positioned: false },
    actions: {
      togglePop: CombatHud.#onTogglePop,
      attack: CombatHud.#onAttack,
      reloadWeapon: CombatHud.#onReloadWeapon,
      spendAdrenaline: CombatHud.#onSpendAdrenaline,
      socket: CombatHud.#onSocket,
      rollSkill: CombatHud.#onRollSkill,
      castSpell: CombatHud.#onCastSpell,
      endMaintained: CombatHud.#onEndMaintained,
      useAlchemical: CombatHud.#onUseAlchemical,
      restTurn: CombatHud.#onRestTurn,
      aimTurn: CombatHud.#onAimTurn,
      trueForm: CombatHud.#onTrueForm,
      bearForm: CombatHud.#onBearForm,
      igniSlime: CombatHud.#onIgniSlime,
      manualDamage: CombatHud.#onManualDamage,
      controlCheck: CombatHud.#onControlCheck,
      ram: CombatHud.#onRam,
      grappleManeuver: CombatHud.#onGrappleManeuver,
      escapeGrapple: CombatHud.#onEscapeGrapple,
      flipToken: CombatHud.#onFlipToken,
      verbal: CombatHud.#onVerbal,
      stunSave: CombatHud.#onStunSave,
      deathSave: CombatHud.#onDeathSave,
      toggleStatus: CombatHud.#onToggleStatus,
      nextTurn: CombatHud.#onNextTurn,
      toggleCollapse: CombatHud.#onToggleCollapse,
      magicKind: CombatHud.#onMagicKind,
      endZone: CombatHud.#onEndZone,
      buffClick: CombatHud.#onBuffClick,
      useMonsterAbility: CombatHud.#onUseMonsterAbility,
      targetEnemy: CombatHud.#onTargetEnemy,
      askMonsterLore: CombatHud.#onAskMonsterLore,
      harvestMonster: CombatHud.#onHarvestMonster,
      spendReaction: CombatHud.#onSpendReaction,
      useCtReaction: CombatHud.#onUseCtReaction,
      rollMishap: CombatHud.#onRollMishap
    }
  };

  static PARTS = {
    hud: { template: "systems/vedmak/templates/hud/combat-hud.hbs" }
  };

  static #instance = null;

  static get instance() {
    return CombatHud.#instance ??= new CombatHud();
  }

  /** Актор, чьи кнопки показывать (только боевые типы: персонажи и чудовища). */
  static actorFor() {
    const first = canvas?.tokens?.controlled?.[0]?.actor ?? null;
    const controlled = (first?.type === "character" || first?.type === "monster") ? first : null;
    if (!game.combat?.started) {
      return setting("hudOutOfCombat", true) && controlled?.isOwner ? controlled : null;
    }
    const current = game.combat.combatant?.actor ?? null;
    if (game.user.isGM) return controlled ?? current;
    // Игроку нужен свой лист и на чужом ходу — он защищается
    if (controlled?.isOwner) return controlled;
    if (game.user.character?.isOwner) return game.user.character;
    return current?.isOwner ? current : null;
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
    let actor = doc;
    while (actor && actor.documentName !== "Actor") actor = actor.parent;
    if (!CombatHud.#instance?.rendered) return;
    if (!actor) return;
    if (CombatHud.#instance.actor && actor.uuid !== CombatHud.#instance.actor.uuid) return;
    // Удар, лечение, Выносливость, Удача — правка чисел и дуг на месте, без перерисовки всего худа
    if (doc === actor && changes && !CombatHud.#timer && CombatHud.#instance.#patchVitals(changes)) return;
    CombatHud.schedule();
  }

  /** Поля актора, которые худ умеет обновить без перерисовки. */
  static #LIGHT = new Set(["system.hp.value", "system.sta.value", "system.luck.value"]);

  /**
   * Числа, дуги и монеты — прямо в готовом худе (PLAN 4.163): полная перерисовка на каждый удар стоила ~80 мс
   * пересчёта стилей. Возвращает false, если изменилось что-то ещё — тогда худ перерисуется целиком.
   */
  #patchVitals(changes) {
    const keys = Object.keys(foundry.utils.flattenObject(changes)).filter(k => !k.startsWith("_stats"));
    if (!keys.length || !keys.every(k => CombatHud.#LIGHT.has(k))) return false;
    // В открытом гримуаре и алхимии от Выносливости зависят пометки «не хватает» — там честная перерисовка
    if (this.pop === "magic" || this.pop === "alc") return false;
    const root = this.element, actor = this.actor, sys = actor.system;
    const medal = root?.querySelector(".hm-medal");
    if (!medal) return false;
    // Если герой с адреналином перешёл границу 0 ПЗ, нужна полная перерисовка: загорается «Второе дыхание»
    if (actor.type === "character" && (sys.adrenaline?.value ?? 0) > 0) {
      const wasBad = medal.querySelector(".hm-num.hp")?.classList.contains("bad");
      if ((sys.hp.value <= 0) !== !!wasBad) return false;
    }
    const pct = (v, m) => +(100 * (m > 0 ? Math.max(0, Math.min(1, v / m)) : 0)).toFixed(2);
    const hp = { value: sys.hp.value, pct: pct(sys.hp.value, sys.hp.max) }, sta = { value: sys.sta.value, pct: pct(sys.sta.value, sys.sta.max) };
    for (const path of medal.querySelectorAll(".hm-arc.hp, .hm-trail")) path.style.strokeDasharray = `${hp.pct} 100`;
    for (const path of medal.querySelectorAll(".hm-arc.sta")) path.style.strokeDasharray = `${sta.pct} 100`;
    const hpNum = medal.querySelector(".hm-num.hp");
    hpNum.querySelector("b").textContent = String(hp.value);
    hpNum.classList.toggle("hurt", hp.value < sys.hp.max);
    hpNum.classList.toggle("bad", hp.value <= 0);
    medal.querySelector(".hm-num.sta b").textContent = String(sta.value);
    const luck = sys.luck?.value ?? null;
    medal.querySelectorAll(".hm-coin").forEach((c, k, all) => { if (all.length > 1 || !medal.querySelector(".hm-coins em")) c.classList.toggle("spent", k >= luck); });
    const em = medal.querySelector(".hm-coins em");
    if (em) em.textContent = String(luck);
    const prev = this._hmPrev;
    hudMotion(this, root, { ...prev, hp: hp.value, hpPct: hp.pct, sta: sta.value, staPct: sta.pct, luck: medal.querySelector(".hm-coins") ? luck : null, popIn: null });
    return true;
  }

  static #timer = null;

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
    document.addEventListener("pointerdown", event => CombatHud.#instance?.#onOutside(event), true);
    document.addEventListener("keydown", event => CombatHud.#instance?.#onKey(event));
    // Узкий экран (PLAN 4.177): места между панелями стало меньше — худ ужимается, медальон остаётся по центру
    let resizeTimer = null;
    const refit = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => CombatHud.#instance?.fit(), 120); };
    window.addEventListener("resize", refit);
    Hooks.on("collapseSidebar", refit);
  }

  /** Наименьший масштаб худа на узком экране: меньше — бирки и числа уже не читаются. */
  static MIN_SCALE = 0.6;

  /**
   * Уместить худ между панелями интерфейса. Он стоит по центру экрана, поэтому места хватает на два одинаковых
   * полукрыла: до правого края инструментов сцены и списка игроков слева и до левого края боковой панели справа.
   * Не хватает — весь худ уменьшается (zoom: вместе с ним сжимается и его место), но не меньше MIN_SCALE.
   */
  fit() {
    const hm = this.element?.querySelector(".hm");
    if (!hm) return;
    const center = window.innerWidth / 2;
    const leftEdge = Math.max(0, ...["scene-controls", "players"].map(id => document.getElementById(id)?.getBoundingClientRect().right ?? 0));
    const sidebar = document.getElementById("sidebar")?.getBoundingClientRect();
    const rightEdge = sidebar?.width ? sidebar.left : window.innerWidth;
    const room = 2 * (Math.min(center - leftEdge, rightEdge - center) - 12);
    // Сначала — полный вид; не влез — плотнее (бирки, промежутки), и только остаток — масштабом
    hm.style.zoom = "";
    hm.classList.remove("hm-squeezed");
    if (hm.offsetWidth <= room) return;
    hm.classList.add("hm-squeezed");
    const scale = Math.max(CombatHud.MIN_SCALE, Math.min(1, room / hm.offsetWidth));
    if (scale < 0.999) hm.style.zoom = scale.toFixed(3);
  }


  /** Актор, показанный в последней отрисовке. */
  actor = null;
  /** Открытый список: act, def, magic, alc, more — или ничего. Переживает перерисовки. */
  pop = null;
  /** Список только что открыт — проиграть появление (обычные перерисовки — без него). */
  popIn = false;
  /** Гримуар: вид, строка поиска, стихия и выбранное заклинание — живут, пока открыт клиент. */
  magicKind = "all";
  magicQuery = "";
  magicElement = "";
  magicSel = "";

  get collapsed() {
    return !!setting("combatHudCollapsed", false);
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

  /* ------------------------------ Данные ------------------------------ */

  /** Ключ удара для гнезда: «вид:предмет». */
  static #attackKey(src) { return `attack:${src.kind}:${src.item?.id ?? ""}`; }

  async _prepareContext(options) {
    const actor = this.actor = CombatHud.actorFor();
    const context = await super._prepareContext(options);
    if (!actor) return context;
    const system = actor.system;
    const d = system.derived;
    const combat = game.combat?.started ? game.combat : null;
    const isCurrent = !!combat?.combatant && combat.combatant.actor === actor;
    const isCharacter = actor.type === "character";
    const frac = (v, m) => (m > 0 ? Math.max(0, Math.min(1, v / m)) : 0);
    const pct = (v, m) => +(100 * frac(v, m)).toFixed(2);

    // Медальон: дуги, насечка порога ранения, Энергия, Удача
    const hp = { value: system.hp.value, max: system.hp.max, pct: pct(system.hp.value, system.hp.max), hurt: system.hp.value < system.hp.max,
      bad: system.hp.value <= 0 };
    const sta = { value: system.sta.value, max: system.sta.max, pct: pct(system.sta.value, system.sta.max) };
    const woundA = 205 + 153 * frac(d.woundThreshold ?? 0, system.hp.max);
    const [w1x, w1y] = P(R_GROOVE - 7, woundA), [w2x, w2y] = P(R_GROOVE + 7, woundA);
    const wound = (d.woundThreshold ?? 0) > 0 ? { x1: w1x.toFixed(1), y1: w1y.toFixed(1), x2: w2x.toFixed(1), y2: w2y.toFixed(1) } : null;
    const vigor = d.vigor ?? 0;
    const used = vigor ? vigorUsed(actor).used : 0;
    const energy = vigor ? { left: Math.max(0, vigor - used), max: vigor, pct: pct(vigor - used, vigor) } : null;
    const luckMax = isCharacter ? system.luck?.max ?? 0 : 0, luckValue = system.luck?.value ?? 0;
    // Монеты в нижнем зазоре — пока их до пяти; больше — одна монета с числом
    const luck = luckMax ? (luckMax <= 5
      ? { coins: Array.from({ length: luckMax }, (_, k) => ({ on: k < luckValue, x: (k - (luckMax - 1) / 2) * 11 })), value: luckValue, max: luckMax }
      : { many: true, value: luckValue, max: luckMax }) : null;
    const tox = system.toxicity ? { value: system.toxicity.total, max: system.toxicity.max, pct: pct(system.toxicity.total, system.toxicity.max) } : null;

    // Удары: только то, что в руках (isReadyWeapon); два — в гнёздах, остальное — за «+N»
    const sources = attackSources(actor);
    const attack = src => {
      const oil = src.item?.system.activeOil?.name ?? "";
      const unloaded = src.kind === "weapon" && isWeaponUnloaded(src.item);
      return {
        key: CombatHud.#attackKey(src), type: "attack", kind: src.kind, itemId: src.item?.id ?? "", label: src.label, img: src.img,
        base: (system.skills[src.skill]?.base ?? 0) + (src.accuracy || 0),
        damage: src.weapon.punch !== undefined ? `${src.weapon.punch} / ${src.weapon.kick}` : src.weapon.damage,
        verb: src.isRanged ? "выстрел" : "атака",
        unloaded,
        tip: [src.label, unloaded ? "РАЗРЯЖЕН (щелчок — перезарядить)" : "", SKILLS[src.skill]?.label, `урон ${src.weapon.punch !== undefined ? `${src.weapon.punch} / ${src.weapon.kick}` : src.weapon.damage}`,
          oil ? `масло: ${oil}` : "", src.isRanged ? `дистанция ${src.weapon.range}` : ""].filter(Boolean).map(esc).join(" · ")
      };
    };
    const attacks = sources.map(attack);
    const spells = actor.itemTypes.spell;
    const resolve = key => {
      if (!key) return null;
      if (key.startsWith("spell:")) {
        const item = spells.find(i => i.id === key.slice(6));
        return item ? { key, type: "spell", itemId: item.id, label: item.name, img: item.img,
          base: item.system.variableCost ? "1+" : item.system.staCost ?? 0, tip: `${esc(item.name)} · ${item.system.staCost ?? 0} Вын`, spell: true } : null;
      }
      return attacks.find(a => a.key === key) ?? null;
    };
    const saved = actor.getFlag(SYSTEM_ID, "hudSockets") ?? [];
    const sockets = [0, 1].map(i => resolve(saved[i]) ?? null);
    // Пустое или пропавшее гнездо — первый удар, которого ещё нет в гнёздах
    for (const i of [0, 1]) {
      if (sockets[i]) continue;
      sockets[i] = attacks.find(a => !sockets.some(s => s?.key === a.key)) ?? null;
    }
    const more = attacks.filter(a => !sockets.some(s => s?.key === a.key));

    // Камешки: щит, поддержание, зоны, состояния и эффекты; что не влезло — «+N»
    const maintained = maintainedSpells(actor);
    const maintainedIds = new Set(maintained.map(e => e.id));
    const stoneList = [];
    if (system.shield?.value) stoneList.push({ kind: "steel", img: "icons/svg/shield.svg", num: system.shield.value, tip: `Щит — ${system.shield.value} ПЗ` });
    for (const e of maintained) stoneList.push({ kind: "arcane", img: e.img, key: `m:${e.id}`,
      tip: `${esc(e.name.replace(/^Поддержание:\s*/, ""))} · ${e.flags.vedmak.maintain.cost} Вын за раунд`, close: { action: "endMaintained", attr: "data-effect-id", id: e.id, tip: "Снять поддержание" } });
    for (const r of canvas?.scene?.regions ?? []) {
      const z = r.flags?.vedmak?.zone;
      if (z?.actorUuid !== actor.uuid) continue;
      const left = z.until && combat ? Math.max(0, z.until - combat.round) : null;
      stoneList.push({ kind: "arcane", img: "icons/svg/target.svg", key: `z:${r.id}`, tip: `Зона «${esc(r.name)}»${left !== null ? ` · ${left} р.` : z.maintain ? " · поддерживается" : ""}`,
        close: { action: "endZone", attr: "data-region-id", id: r.id, tip: "Убрать зону со сцены" } });
    }
    for (const e of actor.appliedEffects) {
      if (maintainedIds.has(e.id) || !(e.isTemporary || e.statuses.size)) continue;
      const status = [...e.statuses][0];
      const rounds = e.flags?.vedmak?.timed?.rounds || e.flags?.vedmak?.statusRounds || 0;
      const left = rounds ? `${rounds} р.` : (e.isTemporary ? e.duration.label : "");
      stoneList.push({ kind: GOOD_STATUSES.includes(status) ? "good" : "bad", img: e.img || fallbackIcon(GOOD_STATUSES.includes(status) ? "good" : "bad", status), key: `e:${e.id}`, left,
        tip: `${esc(e.name)}${left ? ` — ${esc(left)}` : ""}${status && STATUS_HINTS[status] ? `<br>${esc(STATUS_HINTS[status])}` : ""}`,
        close: status ? { action: "toggleStatus", attr: "data-status", id: status, tip: "Снять состояние" } : null });
    }
    const shown = stoneList.length > STONE_ANGLES.length ? STONE_ANGLES.length - 1 : stoneList.length;
    const stones = stoneList.slice(0, shown).map((s, i) => {
      const [x, y] = P(72, STONE_ANGLES[i]);
      return { ...s, x: x.toFixed(1), y: y.toFixed(1) };
    });
    const extraStones = stoneList.length - shown;
    const extraAt = extraStones > 0 ? (([x, y]) => ({ x: x.toFixed(1), y: y.toFixed(1) }))(P(72, STONE_ANGLES[shown])) : null;

    // Полоса активных баффов, эффектов, состояний и таймеров над HUD
    const buffs = [];
    const seenBuffIds = new Set();
    const seenStatuses = new Set();
    const pushEffectBuff = e => {
      if (!e || seenBuffIds.has(e.id) || !e.active || e.disabled) return;
      seenBuffIds.add(e.id);
      const f = e.flags?.vedmak ?? {};
      const statusId = [...(e.statuses ?? [])][0] ?? "";
      for (const st of e.statuses ?? []) seenStatuses.add(st);
      const isMaintain = !!f.maintain;
      const isOptMaintain = !!f.maintainOptional;
      const tone = effectTone(e, statusId);
      const timer = effectTimer(e, combat);
      const label = isMaintain ? e.name.replace(/^Поддержание:\s*/, "")
        : isOptMaintain ? e.name.replace(/^Продление:\s*/, "") : e.name;
      const lines = [];
      if (isMaintain) lines.push(`Поддержание: ${f.maintain.cost ?? 0} Вын за раунд`);
      if (isOptMaintain) lines.push(`Продление: ${f.maintainOptional.cost ?? 0} Вын за раунд`);
      if (statusId && STATUS_HINTS[statusId]) lines.push(STATUS_HINTS[statusId]);
      const chText = describeChanges(e.system?.changes ?? e.changes);
      if (chText) lines.push(chText);
      const rmText = rollModsText(f.rollMods);
      if (rmText) lines.push(rmText);
      if (f.regen) lines.push(`Регенерация: +${f.regen} ПЗ/ход`);
      if (f.alchemy?.toxicity) lines.push(`Токсичность: +${f.alchemy.toxicity}%`);
      if (f.immune?.length) {
        const names = f.immune.map(id => STATUS_EFFECTS.find(s => s.id === id)?.name ?? id).join(", ");
        lines.push(`Невосприимчивость: ${names}`);
      }
      if (!lines.length && e.description) {
        const desc = plainText(e.description);
        if (desc) lines.push(desc.length > 160 ? `${desc.slice(0, 157)}…` : desc);
      }
      const kind = isMaintain ? "maintain" : isOptMaintain ? "optMaintain" : statusId ? "status" : "effect";
      const hint = isMaintain ? "Щелчок — прекратить · ПКМ — открыть"
        : isOptMaintain ? `Щелчок — продлить на 1 раунд (−${f.maintainOptional.cost ?? 0} Вын) · ПКМ — снять`
        : statusId ? "Щелчок — «Состояния» · ПКМ — снять"
        : "Щелчок — открыть эффект";
      buffs.push({
        key: `${kind}:${e.id}`, kind, tone, effectId: e.id, status: statusId, regionId: "",
        name: label, img: e.img || fallbackIcon(tone, statusId), badge: timer.badge,
        tip: buildBuffTip(label, { timer: timer.long, lines, hint })
      });
    };
    for (const e of maintained) pushEffectBuff(e);
    for (const e of actor.effects) pushEffectBuff(e);
    for (const e of actor.appliedEffects) {
      if (seenBuffIds.has(e.id) || !e.active || e.disabled) continue;
      const f = e.flags?.vedmak ?? {};
      if (e.isTemporary || e.statuses?.size || f.zoneAura || f.spellBuff || f.alchemy || f.timed?.rounds > 0 || f.statusRounds > 0) {
        pushEffectBuff(e);
      }
    }
    for (const statusId of actor.statuses ?? []) {
      if (seenStatuses.has(statusId)) continue;
      const st = STATUS_EFFECTS.find(s => s.id === statusId);
      const tone = GOOD_STATUSES.includes(statusId) ? "good" : "bad";
      const name = st?.name ?? statusId;
      buffs.push({
        key: `status:${statusId}`, kind: "status", tone, effectId: "", status: statusId, regionId: "",
        name, img: st?.img || fallbackIcon(tone, statusId), badge: "",
        tip: buildBuffTip(name, { lines: [STATUS_HINTS[statusId] ?? ""], hint: "Щелчок — «Состояния» · ПКМ — снять" })
      });
    }
    for (const r of canvas?.scene?.regions ?? []) {
      const z = r.flags?.vedmak?.zone;
      if (z?.actorUuid !== actor.uuid) continue;
      const left = z.until && combat ? Math.max(0, z.until - combat.round) : null;
      const badge = left !== null && left > 0 ? `${left} р.` : (z.maintain ? "∞" : "");
      const long = left !== null ? `${left} р.` : (z.maintain ? "поддерживается" : "");
      buffs.push({
        key: `zone:${r.id}`, kind: "zone", tone: "arcane", effectId: "", status: "", regionId: r.id,
        name: r.name, img: z.aura?.img || "icons/svg/target.svg", badge,
        tip: buildBuffTip(`Зона: ${r.name}`, { timer: long, lines: [z.aura?.text ?? ""], hint: "Щелчок — убрать зону со сцены" })
      });
    }
    buffs.sort((a, b) => (TONE_ORDER[a.tone] ?? 9) - (TONE_ORDER[b.tone] ?? 9));

    // Компактные индикаторы: экономика раунда (защиты, Энергия, прицел, перезарядка), Щит (Квен) и ОК / Зверь
    const combatant = combat ? combatantFor(actor) : null;
    const defFlag = combatant?.getFlag("vedmak", "defenses") ?? {};
    const defensesUsed = combat && defFlag.round === combat.round ? (defFlag.count ?? 0) : 0;
    const defenseMeter = combat ? {
      count: defensesUsed,
      warn: defensesUsed >= 1,
      hot: defensesUsed >= 2,
      tip: defensesUsed === 0
        ? "Защиты в этом раунде: 0 — первая защита бесплатна"
        : `Защиты в этом раунде: ${defensesUsed} — следующая защита стоит 1 Вын`
    } : null;
    const vigorMeter = combat && energy ? {
      left: energy.left, max: energy.max, used,
      warn: energy.left <= 0,
      tip: `Энергия раунда: осталось ${energy.left} из ${energy.max} (влито ${used})`
    } : null;
    const aimNow = aimBonus(actor, null);
    const aimMeter = aimNow > 0 ? {
      value: aimNow,
      tip: `Прицеливание: +${aimNow} к следующей атаке (сбросится после атаки)`
    } : null;
    const unloadedWeapons = sources
      .filter(s => s.kind === "weapon" && isWeaponUnloaded(s.item))
      .map(s => ({
        id: s.item.id, name: s.item.name,
        short: s.item.name.length > 14 ? `${s.item.name.slice(0, 13)}…` : s.item.name
      }));
    const shieldVal = system.shield?.value ?? 0;
    const shieldMax = system.shield?.max ?? 0;
    const shieldMeter = shieldVal > 0 ? {
      value: shieldVal, max: shieldMax,
      tip: `Магический щит (Квен): ${shieldVal}${shieldMax ? ` из ${shieldMax}` : ""} ПЗ`
    } : null;
    const vampireMeter = isCharacter && system.blood?.enabled ? (() => {
      const bv = system.blood?.value ?? 0, bm = system.blood?.max ?? 0;
      const beast = system.beast?.value ?? 0;
      const tf = !!system.derived?.trueForm;
      return {
        blood: bv, bloodMax: bm, beast, trueForm: tf, warn: beast >= 8, hungry: beast >= 5 && beast < 8,
        bloodTip: `Очки Крови: ${bv} из ${bm}${system.blood?.threshold ? ` (порог ${system.blood.threshold})` : ""}`,
        beastTip: `Шкала Зверя: ${beast} из 10${tf ? " · Истинная форма активна" : beast >= 8 ? " · на грани Срыва (−2 соц.)" : beast >= 5 ? " · голод (−1 Харизма/Убеждение/Соблазнение)" : ""}`
      };
    })() : null;
    const isGrappled = !!(actor.statuses?.has("grappled") || actor.statuses?.has("immobilized"));
    const grappledMeter = isGrappled ? {
      tip: "Персонаж в захвате — нажмите, чтобы вырваться (Борьба или Атлетика)"
    } : null;
    const adren = adrenalineState(actor);
    const adrenalineMeter = adren.enabled && (combat || adren.value > 0 || adren.tempHp > 0) ? {
      value: adren.value,
      max: adren.max,
      tempHp: adren.tempHp,
      hot: adren.value > 0,
      urgent: adren.canSurvive,
      canSpend: adren.canSpend,
      tip: adren.canSurvive
        ? `Адреналин: ${adren.value} из ${adren.max} — нажмите для «Второго дыхания» (+1d6 ПЗ за кость, −10 Вын; Shift — сразу 1 кость)`
        : `Адреналин: ${adren.value} из ${adren.max} кост. d6${adren.tempHp ? ` · Врем. ПЗ +${adren.tempHp}` : ""}${adren.doubled ? " · Лес Марибора ×2" : ""}${adren.canSpend ? " — нажмите, чтобы потратить (−10 Вын/кость; Shift — сразу 1 кость)" : " (копится за критические попадания)"}`
    } : null;
    const reactSt = reactionState(actor);
    const reactionMeter = reactSt.enabled && combat ? {
      ready: reactSt.freeAvailable,
      used: reactSt.used,
      canReact: reactSt.canReact,
      refSpent: reactSt.refSpent,
      tip: reactSt.freeAvailable
        ? "Реакция раунда: доступна (1/1) — нажмите, чтобы потратить или оплатить доп. реакцию"
        : `Реакция раунда потрачена (${reactSt.used})${reactSt.canReact ? " — нажмите для оплаты доп. реакции (Реа / Адреналин / Удача)" : " — нет доступных ресурсов"}`
    } : null;
    const hasMeters = !!(defenseMeter || vigorMeter || aimMeter || unloadedWeapons.length || shieldMeter || vampireMeter || grappledMeter || adrenalineMeter || reactionMeter);
    const hasTray = buffs.length > 0 || hasMeters;

    // Алхимия: лёгкий подсчёт всегда; подробные карточки — только когда открыт попап алхимии
    const usableAlch = (actor.itemTypes.alchemical ?? [])
      .filter(i => i.system.quantity > 0 && i.system.use?.action && !i.system.applied && !i.flags?.vedmak?.implant);
    const flaskCount = usableAlch.reduce((n, i) => n + i.system.quantity, 0);
    const abilityCount = !isCharacter ? (system.abilities?.length ?? 0) : 0;
    const pops = { act: true, def: true, magic: spells.length > 0, alc: isCharacter || usableAlch.length > 0, more: more.length > 0, tactics: !isCharacter };
    if (this.pop && !pops[this.pop]) this.pop = null;
    const tactics = this.pop === "tactics" && !isCharacter ? analyzeMonsterTactics(actor) : null;

    // Защита и испытания — только при открытой «Защите»
    const defenses = this.pop === "def" ? HUD_DEFENSES.map(def => ({ ...def, base: system.skills[def.key]?.base ?? 0 })) : [];
    const deathThreshold = (d.stun ?? 0) - (system.deathSaves?.penalty ?? 0);

    // Магия: строим только при открытом гримуаре (и один проход O(N) вместо O(35*N²))
    let allSpells = [], levelGroups = [], favorites = [], magicKinds = [], elements = [];
    if (this.pop === "magic" && spells.length) {
      const favIds = actor.getFlag(SYSTEM_ID, "hudFavorites") ?? [];
      const favSet = new Set(favIds);
      const staNow = system.sta?.value ?? 0, blood = system.blood?.value ?? 0;
      const byId = new Map();
      const byKindCount = new Map();
      const buckets = new Map();
      const elemSet = new Set();
      allSpells = spells.slice().sort((a, b) => compareRu(a.name, b.name)).map(i => {
        const sy = i.system;
        const need = sy.variableCost ? 1 : sy.staCost ?? 0;
        const short = sy.kind === "vampire" ? (sy.resource === "sta" ? staNow < need : blood < need && staNow < need) : staNow < need;
        const element = sy.element || "mixed";
        const elementLabel = (sy.kind === "spell" || sy.kind === "sign") ? (CONFIG.VEDMAK.MAGIC_ELEMENTS?.[element] ?? "") : "";
        const level = sy.level ?? "";
        const row = {
          id: i.id, name: i.name, img: i.img, kind: sy.kind, level, element, need, short, fav: favSet.has(i.id),
          cost: sy.variableCost ? "1+" : String(sy.staCost ?? 0), search: i.name.toLowerCase(),
          sub: [levelLabel(sy.kind, sy.level), elementLabel].filter(Boolean).join(" · "),
          range: sy.range ?? "", duration: sy.duration ?? "",
          resource: sy.kind === "vampire" ? (sy.resource === "sta" ? "Вын" : "ОК") : "Вын"
        };
        byId.set(i.id, row);
        byKindCount.set(sy.kind, (byKindCount.get(sy.kind) ?? 0) + 1);
        const bk = `${sy.kind}|${level}`;
        let list = buckets.get(bk);
        if (!list) { list = []; buckets.set(bk, list); }
        list.push(row);
        if (sy.kind === "spell" || sy.kind === "sign") elemSet.add(element);
        return row;
      });
      for (const kind of MAGIC_ORDER) for (const level of [...LEVEL_ORDER, ""]) {
        const rows = buckets.get(`${kind}|${level}`);
        if (!rows?.length) continue;
        const li = LEVEL_ORDER.indexOf(level);
        levelGroups.push({ kind, rows, label: `${MAGIC_GROUP_LABELS[kind] ?? kind}${level ? ` · ${levelLabel(kind, level)}` : ""}`,
          diamonds: kind === "spell" && li >= 0 ? "◆".repeat(li + 1) + "◇".repeat(Math.max(0, 2 - li)) : "" });
      }
      const favRows = favIds.map(id => byId.get(id)).filter(Boolean);
      favorites = favRows.slice(0, 5).map((sp, n) => ({ ...sp, hotkey: n + 1 }));
      magicKinds = [
        { id: "all", label: "Все", count: allSpells.length },
        ...(favorites.length ? [{ id: "fav", label: "★", count: favRows.length }] : []),
        ...MAGIC_ORDER.filter(k => byKindCount.has(k)).map(k => ({ id: k, label: MAGIC_GROUP_LABELS[k], count: byKindCount.get(k) }))
      ];
      if (!magicKinds.some(k => k.id === this.magicKind)) this.magicKind = "all";
      for (const k of magicKinds) k.active = k.id === this.magicKind;
      elements = ELEMENT_ORDER.filter(e => elemSet.has(e))
        .map(e => ({ id: e, label: CONFIG.VEDMAK.MAGIC_ELEMENTS?.[e] ?? e }));
    }

    // Алхимия: группы строим только при открытой «Алхимии»
    let alchemy = [];
    if (this.pop === "alc" && usableAlch.length) {
      const oiled = new Set(actor.itemTypes.weapon.map(w => w.system.activeOil?.name).filter(Boolean));
      const flasks = usableAlch.slice().sort((a, b) => compareRu(a.name, b.name)).map(i => ({
        id: i.id, name: i.name, img: i.img, kind: i.system.kind, quantity: i.system.quantity, action: i.system.use.action,
        verb: ALCH_VERB[i.system.use.action] ?? "применить", tox: i.system.toxicity || 0,
        onBlade: i.system.use.action === "oil" && oiled.has(i.name),
        tip: [i.name, i.system.toxicity ? `токсичность ${i.system.toxicity}%` : "", i.system.duration, i.system.effect].filter(Boolean).map(esc).join(" · ")
      }));
      alchemy = ALCH_GROUPS.map(g => ({ id: g.id, label: g.label, flasks: flasks.filter(g.match) })).filter(g => g.flasks.length);
    }

    // Действия — только при открытых «Действиях»
    let verbal = [], quickSkills = [], statusList = [], skillOptions = [], grappleManeuvers = [];
    let aim = 0, canFlipNow = false, escapeBase = 0;
    if (this.pop === "act") {
      const quickKeys = voEnabled() ? VO_HUD_QUICK : VERBAL_QUICK;
      verbal = activeVerbalGroups().flatMap(g => g.actions).filter(a => quickKeys.includes(a.key))
        .map(a => ({ key: a.key, label: a.label, base: system.skills?.[a.skill]?.base ?? 0 }));
      const brawlBase = system.skills?.brawling?.base ?? 0;
      const athBase = system.skills?.athletics?.base ?? 0;
      escapeBase = Math.max(brawlBase, athBase);
      grappleManeuvers = GRAPPLE_MANEUVERS.map(m => ({
        ...m,
        base: m.key === "pin" ? Math.max(brawlBase, athBase) : brawlBase
      }));
      quickSkills = ["awareness", "stealth"].map(key => ({ key, label: SKILLS[key].label.split("/")[0], base: system.skills?.[key]?.base ?? 0 }));
      const token = actor.token ?? canvas?.tokens?.controlled?.find(t => t.actor === actor)?.document ?? null;
      canFlipNow = !!token && token.isOwner && canFlip(token);
      aim = aimBonus(actor, null);
      const leftOf = id => {
        const e = actor.appliedEffects.find(x => x.statuses.has(id) && (x.flags?.vedmak?.timed?.rounds || x.flags?.vedmak?.statusRounds || x.isTemporary));
        const r = e?.flags?.vedmak?.timed?.rounds || e?.flags?.vedmak?.statusRounds;
        return r ? `${r}` : "";
      };
      statusList = STATUS_EFFECTS.map(s => {
        const on = actor.statuses.has(s.id);
        return { id: s.id, name: s.name, img: s.img, on, good: on && GOOD_STATUSES.includes(s.id), left: on ? leftOf(s.id) : "", hint: STATUS_HINTS[s.id] ?? s.name };
      });
      skillOptions = Object.entries(SKILLS).filter(([k]) => system.skills?.[k]).map(([, s]) => s.label);
    }
    const volume = Number(setting("fxVolume", 0.7));

    return Object.assign(context, {
      actor, actorTip: esc(actor.name), hp, sta, energy, luck, tox, wound, arcs: ARCS, ticks: TICKS,
      sockets, more, stones, extraStones, extraAt, buffs,
      defenseMeter, vigorMeter, aimMeter, unloadedWeapons, shieldMeter, vampireMeter, grappledMeter, adrenalineMeter, hasMeters, hasTray,
      defenses, stun: d.stun, deathThreshold, dying: d.dying,
      allSpells, spellCount: spells.length, levelGroups, favorites, magicKinds, elements, magicQuery: this.magicQuery, alchemy, flaskCount,
      tactics, abilityCount, monsterDead: !isCharacter && (system.hp?.value ?? 1) <= 0,
      verbal, grappleManeuvers, isGrappled, escapeBase, quickSkills, statusList, rec: d.rec, aim, aimPips: [1, 2, 3].map(n => n <= aim),
      canFlip: canFlipNow,
      // Высший вампир: Истинная форма одной кнопкой (превратиться / вернуть разум / выйти)
      trueForm: actor.system.race?.system.power?.("trueForm") ? (() => {
        const st = trueFormState(actor);
        if (!st.active) return { action: "go", label: "Истинная форма", hint: st.cooldown ? `Откат: ещё ${st.cooldown}` : st.blocked
          ? "Провал — до следующей сцены" : "Превращение: Воля + Превращение + d10 против СЛ 14, 20 ОК", off: !!st.cooldown || st.blocked };
        if (st.frenzy) return { action: "regain", label: `Вернуть разум ${st.streak}/3`, hint: "Сопротивление Жажде крови СЛ 14: 3 успеха, не обязательно подряд", bad: true };
        return { action: "end", label: `Выйти из формы${st.rounds ? ` · ${st.rounds} р.` : ""}`, hint: st.extended ? "Форму уже продлевали" : "Shift — продлить на 1d6 раундов за 10 ОК (один раз)" };
      })() : null,
      // Берсерк: медвежья форма одной кнопкой
      bearForm: isCharacter ? (() => {
        const st = bearFormState(actor);
        if (!st.available) return null;
        if (st.active) return { action: "end", label: `Снова человек${st.hours ? ` · ${st.hours} ч` : ""}`, hint: `Самоконтроль в бою — СЛ ${st.dc}. ПЗ при возврате вдвое меньше` };
        return { action: "go", label: "Медвежья форма", hint: st.mardrem ? `Съесть ${MARDREM} (есть ${st.mardrem})` : `Нет грибов «${MARDREM}»`, off: !st.mardrem };
      })() : null,
      // Школа Улитки: слизь Игни на руках (1 Вын)
      snailSlime: isSnail(actor) ? { on: !!igniSlime(actor) } : null,
      adrenalineRule: adren.enabled,
      adrenaline: adren.value,
      adrenalineState: adren,
      adrenalineTemp: adren.tempHp,
      reactionMeter,
      ctMishapEnabled: !!ctOpt("mishapRoll"),
      ctReactions: this.pop === "act" && ctOpt("reactions")
        ? reactionTechniques(actor).map(t => ({ id: t.id, name: t.name, staCost: t.system.staCost || 0, trigger: t.system.trigger || "" }))
        : [],
      skillOptions,
      pops, pop: this.pop, popIn: this.popIn, collapsed: this.collapsed, isCurrent, isCharacter, inCombat: !!combat,
      canAdvance: !!combat && (isCurrent || game.user.isGM),
      volume, volPct: Math.round(volume * 100)
    });
  }

  /* ------------------------------ Отрисовка ------------------------------ */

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
      id: this.actor.uuid, hp: context.hp?.value, hpPct: context.hp?.pct, sta: context.sta?.value, staPct: context.sta?.pct,
      en: context.energy?.left ?? null, enPct: context.energy?.pct ?? null,
      luck: context.luck?.value ?? null, turn: !!(context.isCurrent && context.inCombat),
      stones: (context.stones ?? []).map(s => s.key).filter(Boolean), popIn: justOpened
    });
    // Двойной щелчок по портрету — лист персонажа
    root.querySelector(".hm-face")?.addEventListener("dblclick", () => this.actor?.sheet.render(true));
    bindVolumeSlider(root.querySelector(".hm-vol input"));
    this.#bindMagic(justOpened === "magic");
    this.#bindSkill();
    this.#bindAlchemy();
    this.#bindSockets();
    this.#bindTray();
  }

  /** Щелчок мимо худа закрывает список (но не по окнам, которые список открыл, — они поверх). */
  #onOutside(event) {
    if (!this.pop || !this.rendered) return;
    if (this.element.contains(event.target)) return;
    if (event.target.closest?.(".application, .dialog, #tooltip, .locked-tooltip, #context-menu")) return;
    this.#setPop(null);
  }

  /** Esc закрывает список; в открытом гримуаре «/» — к поиску, 1–5 — избранное. */
  #onKey(event) {
    if (!this.pop || !this.rendered) return;
    const typing = event.target.closest?.("input, textarea, [contenteditable]");
    if (event.key === "Escape" && !typing) { this.#setPop(null); return; }
    if (this.pop !== "magic" || typing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === "/") {
      event.preventDefault();
      this.element.querySelector(".hm-grim .hm-find")?.focus();
      return;
    }
    const fav = this.element.querySelector(`.hm-fav[data-hotkey="${event.key}"]`);
    if (fav) {
      event.preventDefault();
      const item = this.actor?.items.get(fav.dataset.itemId);
      if (item) castSpell(this.actor, item, { skipDialog: event.shiftKey });
    }
  }

  #setPop(id) {
    this.pop = id;
    this.popIn = !!id;
    this.render();
  }

  /**
   * Гримуар: вид, поиск и стихия прячут строки без перерисовки (фокус остаётся в поле); стрелки двигают выбор,
   * Enter — сотворить, правый щелчок — в избранное. Карточка слева показывает выбранное.
   */
  #bindMagic(justOpened = false) {
    const grim = this.element.querySelector(".hm-grim");
    if (!grim) return;
    const input = grim.querySelector(".hm-find");
    const list = grim.querySelector(".hm-glist");
    const rows = [...grim.querySelectorAll(".hm-sp")];
    const groups = [...grim.querySelectorAll(".hm-lvl")];
    const els = [...grim.querySelectorAll(".hm-el")];
    const empty = grim.querySelector(".hm-gempty");
    const card = grim.querySelector(".hm-gcard");
    const left = Number(grim.dataset.energy ?? 0);
    const show = row => {
      for (const r of rows) r.classList.toggle("sel", r === row);
      if (!row) { card.hidden = true; return; }
      this.magicSel = row.dataset.itemId;
      const ds = row.dataset, need = Number(ds.need) || 0, over = grim.dataset.energy !== "" ? need - left : 0;
      card.hidden = false;
      card.querySelector("img").src = row.querySelector("img").src;
      card.querySelector(".hm-gn").textContent = ds.name;
      card.querySelector(".hm-gs").textContent = ds.sub;
      card.querySelector(".hm-gcost").textContent = `${ds.cost} ${ds.resource}`;
      const en = card.querySelector(".hm-gen");
      en.textContent = grim.dataset.energy === "" ? "—" : over > 0 ? `перегрузка на ${over}` : "хватает";
      en.classList.toggle("warn", over > 0);
      for (const [cls, val] of [["range", ds.range], ["dur", ds.duration]]) {
        card.querySelector(`.hm-g${cls}`).textContent = val || "—";
      }
    };
    const apply = () => {
      const q = this.magicQuery.trim().toLowerCase();
      const kind = this.magicKind, el = this.magicElement;
      let shownCount = 0;
      for (const r of rows) {
        const ok = (q ? r.dataset.search.includes(q) : kind === "all" || (kind === "fav" ? r.dataset.fav === "1" : r.dataset.kind === kind))
          && (!el || r.dataset.element === el);
        r.hidden = !ok;
        if (ok) shownCount++;
      }
      for (const g of groups) g.hidden = !g.querySelector(".hm-sp:not([hidden])");
      for (const b of els) b.classList.toggle("on", b.dataset.element === el);
      if (empty) empty.hidden = shownCount > 0;
      const sel = rows.find(r => !r.hidden && r.dataset.itemId === this.magicSel) ?? rows.find(r => !r.hidden);
      show(sel ?? null);
    };
    const visible = () => rows.filter(r => !r.hidden);
    input.value = this.magicQuery;
    input.addEventListener("input", () => { this.magicQuery = input.value; apply(); });
    input.addEventListener("keydown", event => {
      const v = visible(), i = v.findIndex(r => r.classList.contains("sel"));
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = v[Math.max(0, Math.min(v.length - 1, i + (event.key === "ArrowDown" ? 1 : -1)))];
        show(next);
        next?.scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter") {
        event.preventDefault();
        const item = v[i] && this.actor?.items.get(v[i].dataset.itemId);
        if (item) castSpell(this.actor, item, { skipDialog: event.shiftKey });
      } else if (event.key === "Escape" && input.value) {
        event.stopPropagation();
        input.value = ""; this.magicQuery = ""; apply();
      }
    });
    for (const b of els) b.addEventListener("click", () => { this.magicElement = this.magicElement === b.dataset.element ? "" : b.dataset.element; apply(); });
    list.addEventListener("pointerover", event => { const r = event.target.closest(".hm-sp"); if (r) show(r); });
    grim.addEventListener("contextmenu", event => {
      const r = event.target.closest(".hm-sp, .hm-fav");
      if (!r) return;
      event.preventDefault();
      this.#toggleFavorite(r.dataset.itemId);
    });
    apply();
    // Только что открытый гримуар сразу ловит ввод в поиск
    if (justOpened) input.focus({ preventScroll: true });
  }

  /** Навык по имени: Enter или выбор из подсказок — бросок. */
  #bindSkill() {
    const input = this.element.querySelector("input.hm-skill");
    if (!input) return;
    const roll = event => {
      const label = input.value.trim().toLowerCase();
      if (!label || !this.actor) return;
      const key = Object.entries(SKILLS).find(([, s]) => s.label.toLowerCase() === label)?.[0]
        ?? Object.entries(SKILLS).find(([, s]) => s.label.toLowerCase().startsWith(label))?.[0];
      if (!key || !this.actor.system.skills?.[key]) return ui.notifications.warn(`Навык «${input.value}» не найден.`);
      input.value = "";
      this.actor.rollSkill(key, { skipDialog: event.shiftKey });
    };
    input.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); roll(event); } });
    // Выбор из подсказки (datalist) приходит событием input без набора с клавиатуры
    input.addEventListener("input", event => {
      const exact = Object.values(SKILLS).some(s => s.label.toLowerCase() === input.value.trim().toLowerCase());
      if (exact && (!event.inputType || event.inputType === "insertReplacementText")) roll(event);
    });
  }

  /** Наведение на флакон: полосы на трубке токсичности — сколько он добавит. */
  #bindAlchemy() {
    const pop = this.element.querySelector(".hm-pop.alc");
    const tube = pop?.querySelector(".hm-tube");
    if (!tube) return;
    const ghost = tube.querySelector(".ghost"), note = pop.querySelector(".hm-toxnote");
    const value = Number(tube.dataset.value), max = Number(tube.dataset.max) || 100;
    const base = note.textContent;
    pop.addEventListener("pointerover", event => {
      const f = event.target.closest(".hm-flask");
      const add = Number(f?.dataset.tox) || 0;
      ghost.hidden = !add;
      if (!add) { note.textContent = base; note.classList.remove("warn"); return; }
      ghost.style.left = `${Math.min(100, 100 * value / max)}%`;
      ghost.style.width = `${Math.max(0, Math.min(100, 100 * (value + add) / max) - Math.min(100, 100 * value / max))}%`;
      const after = value + add;
      note.textContent = `«${f.dataset.name}» добавит ${add}%: ${after > max ? "больше предела — отравление" : after === max ? "ровно предел" : `будет ${after}%`}`;
      note.classList.toggle("warn", after >= max);
    });
    pop.addEventListener("pointerleave", () => {
      ghost.hidden = true;
      note.textContent = base;
      note.classList.remove("warn");
    });
  }

  /** Полоса активных эффектов: ПКМ по статусу снимает его, ПКМ по поддерживаемому открывает лист эффекта. */
  #bindTray() {
    const tray = this.element?.querySelector(".hm-tray");
    if (!tray) return;
    tray.addEventListener("contextmenu", async event => {
      const btn = event.target.closest(".hm-buff");
      if (!btn || !this.actor) return;
      event.preventDefault();
      const kind = btn.dataset.buffKind;
      if (kind === "status" && btn.dataset.status && this.actor.isOwner) {
        await this.actor.toggleStatusEffect(btn.dataset.status, { active: false });
      } else if (kind === "optMaintain" && btn.dataset.effectId && this.actor.isOwner) {
        await this.actor.effects.get(btn.dataset.effectId)?.delete();
      } else if (btn.dataset.effectId) {
        this.actor.effects.get(btn.dataset.effectId)?.sheet?.render(true);
      } else if (kind === "zone" && btn.dataset.regionId) {
        const region = canvas.scene?.regions.get(btn.dataset.regionId);
        if (region) await removeZones([region]);
      }
    });
  }

  /** Перетаскивание в гнездо: удар из «+N» или заклинание из гримуара. */
  #bindSockets() {
    for (const src of this.element.querySelectorAll("[data-socket-key]")) {
      src.draggable = true;
      src.addEventListener("dragstart", event => {
        event.dataTransfer.setData("text/vedmak-socket", src.dataset.socketKey);
        event.dataTransfer.effectAllowed = "copy";
        this.element.classList.add("hm-dragging");
      });
      src.addEventListener("dragend", () => this.element.classList.remove("hm-dragging"));
    }
    for (const sock of this.element.querySelectorAll(".hm-sock")) {
      sock.addEventListener("dragover", event => {
        if (!event.dataTransfer.types.includes("text/vedmak-socket")) return;
        event.preventDefault();
        sock.classList.add("drop");
      });
      sock.addEventListener("dragleave", () => sock.classList.remove("drop"));
      sock.addEventListener("drop", async event => {
        const key = event.dataTransfer.getData("text/vedmak-socket");
        sock.classList.remove("drop");
        if (!key || !this.actor?.isOwner) return;
        event.preventDefault();
        const i = Number(sock.dataset.index);
        const keys = [...this.element.querySelectorAll(".hm-sock")].map(s => s.dataset.key ?? "");
        const other = keys.indexOf(key);
        if (other >= 0 && other !== i) keys[other] = keys[i];   // уже в другом гнезде — поменять местами
        keys[i] = key;
        await this.actor.setFlag(SYSTEM_ID, "hudSockets", keys);
      });
    }
  }

  /* ------------------------------ Действия ------------------------------ */

  static #onTogglePop(event, target) {
    const raw = target.dataset.pop;
    const id = raw === "alchemy" ? "alc" : raw;
    if (this.collapsed && id) game.settings.set(SYSTEM_ID, "combatHudCollapsed", false);
    this.#setPop(this.pop === id ? null : id);
  }

  static async #onAttack(event, target) {
    await this.actor?.attack({ kind: target.dataset.kind, itemId: target.dataset.itemId || undefined }, { skipDialog: event.shiftKey });
  }

  static async #onReloadWeapon(event, target) {
    const item = this.actor?.items.get(target.dataset.itemId);
    if (item) await reloadWeapon(this.actor, item);
  }

  static async #onSpendAdrenaline(event) {
    if (!this.actor) return;
    await openAdrenalineDialog(this.actor, { mode: "auto", skipDialog: event.shiftKey });
  }

  /** Гнездо: удар или заклинание. */
  static async #onSocket(event, target) {
    if (!this.actor) return;
    if (target.dataset.type === "spell") {
      const item = this.actor.items.get(target.dataset.itemId);
      if (item) await castSpell(this.actor, item, { skipDialog: event.shiftKey });
      return;
    }
    await this.actor.attack({ kind: target.dataset.kind, itemId: target.dataset.itemId || undefined }, { skipDialog: event.shiftKey });
  }

  static async #onRollSkill(event, target) {
    await this.actor?.rollSkill(target.dataset.skill, { skipDialog: event.shiftKey });
  }

  static async #onCastSpell(event, target) {
    const item = this.actor?.items.get(target.dataset.itemId);
    if (item) await castSpell(this.actor, item, { skipDialog: event.shiftKey });
  }

  static async #onEndMaintained(event, target) {
    if (this.actor) await endMaintained(this.actor, target.dataset.effectId);
  }

  static async #onUseAlchemical(event, target) {
    const item = this.actor?.items.get(target.dataset.itemId);
    if (!item) return;
    this.#setPop(null);
    await useAlchemical(this.actor, item);
  }

  /** Щелчок по значку в полосе активных эффектов: статус → «Состояния», поддержание/зона → снять, эффект → открыть. */
  static async #onBuffClick(event, target) {
    const actor = this.actor;
    if (!actor) return;
    const kind = target.dataset.buffKind;
    if (kind === "status") {
      if (this.pop !== "act") this.#setPop("act");
      requestAnimationFrame(() => this.element?.querySelector(".hm-states")?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
      return;
    }
    if (kind === "optMaintain") {
      const effect = actor.effects.get(target.dataset.effectId);
      if (effect) await extendOptionalSpell(actor, effect.id);
      return;
    }
    if (kind === "maintain") {
      const effect = actor.effects.get(target.dataset.effectId);
      if (!effect) return;
      if (event.shiftKey) return endMaintained(actor, effect.id);
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: effect.name },
        content: `<p>Прекратить поддержание «${esc(effect.name.replace(/^Поддержание:\s*/, ""))}»?</p>`
      });
      if (ok) await endMaintained(actor, effect.id);
      return;
    }
    if (kind === "zone") {
      const region = canvas.scene?.regions.get(target.dataset.regionId);
      if (!region) return;
      if (event.shiftKey) return removeZones([region]);
      const ok = await foundry.applications.api.DialogV2.confirm({
        window: { title: region.name },
        content: `<p>Убрать зону «${esc(region.name)}» со сцены?</p>`
      });
      if (ok) await removeZones([region]);
      return;
    }
    const effect = actor.effects.get(target.dataset.effectId);
    effect?.sheet?.render(true);
  }

  static async #onIgniSlime() {
    if (this.actor) return applyIgniSlime(this.actor);
  }

  /** Медвежья форма берсерка: обратиться (съесть мардрём) или вернуться в человеческий облик. */
  static async #onBearForm(event, target) {
    if (!this.actor) return;
    return target.dataset.form === "go" ? bearTransform(this.actor) : bearRevert(this.actor);
  }

  /** Истинная форма: превратиться, вернуть разум при срыве или выйти (Shift — продлить). */
  static async #onTrueForm(event, target) {
    const actor = this.actor;
    if (!actor) return;
    const what = target.dataset.form;
    if (what === "go") return transform(actor, { skipDialog: event.shiftKey });
    if (what === "regain") return regainControl(actor);
    return event.shiftKey ? extendForm(actor) : endForm(actor);
  }

  static async #onRestTurn() { if (this.actor) await restTurn(this.actor); }

  static async #onAimTurn() { if (this.actor) await aimTurn(this.actor); }

  static async #onManualDamage() { if (this.actor) await manualDamage([this.actor]); }

  static async #onControlCheck() { if (this.actor) await controlCheck(this.actor); }

  /** Таран: выбрать скакуна или транспорт, затем обычное окно атаки (как на листе). */
  static async #onRam() {
    if (!this.actor) return;
    const options = Object.entries(MOUNTS).map(([k, m]) => `<option value="${k}">${m.label} (${m.ram})</option>`).join("");
    const key = await foundry.applications.api.DialogV2.wait({
      window: { title: "Таран" }, classes: ["vedmak", "vedmak-dialog"],
      content: `<div class="vedmak-roll-dialog"><div class="form-group"><label>Чем таранить</label><select name="mount">${options}</select></div></div>`,
      buttons: [{ action: "ok", label: "Далее", default: true, callback: (e, b) => b.form.elements.mount.value },
        { action: "cancel", label: "Отмена" }],
      rejectClose: false
    });
    if (!key || key === "cancel") return;
    await this.actor.attack({ kind: "ram", key }, { chargeMeters: 10 });
  }

  static async #onGrappleManeuver(event, target) {
    const attackType = target.dataset.maneuver || "grapple";
    await this.actor?.attack({ kind: "unarmed" }, { attackType, skipDialog: event.shiftKey });
  }

  static async #onEscapeGrapple(event) {
    if (this.actor) await escapeGrapple(this.actor, { skipDialog: event.shiftKey });
  }

  static async #onFlipToken() {
    const token = this.actor?.token ?? canvas.tokens.controlled.find(t => t.actor?.id === this.actor?.id)?.document;
    if (token) await flipToken(token);
  }

  static async #onVerbal(event, target) {
    if (this.actor) await verbalAction(this.actor, target.dataset.verbal, { skipDialog: event.shiftKey });
  }

  static async #onStunSave() { await this.actor?.rollStunSave(); }

  static async #onDeathSave() { await this.actor?.rollDeathSave(); }

  static async #onToggleStatus(event, target) { await this.actor?.toggleStatusEffect(target.dataset.status); }

  static async #onNextTurn() { await game.combat?.nextTurn(); }

  /** Снять свою зону (у игрока — через ведущего, если область не его). */
  static async #onEndZone(event, target) {
    const region = canvas.scene?.regions.get(target.dataset.regionId);
    if (region) await removeZones([region]);
  }

  /** Вид магии в гримуаре: Все, Избранное, Знаки, Заклинания… — без перерисовки. */
  static #onMagicKind(event, target) {
    this.magicKind = target.dataset.kind;
    this.magicQuery = "";
    for (const k of this.element.querySelectorAll(".hm-kind")) k.classList.toggle("on", k === target);
    const input = this.element.querySelector(".hm-grim .hm-find");
    if (input) { input.value = ""; input.dispatchEvent(new Event("input")); }
  }

  /** Правый щелчок по заклинанию — в «Избранное» или из него (флаг актора, видно всем, кто им играет). */
  async #toggleFavorite(itemId) {
    const actor = this.actor;
    if (!actor?.isOwner || !itemId) return;
    const fav = actor.getFlag(SYSTEM_ID, "hudFavorites") ?? [];
    const next = fav.includes(itemId) ? fav.filter(id => id !== itemId) : [...fav, itemId];
    // Удалённые заклинания из списка вычищаются заодно
    await actor.setFlag(SYSTEM_ID, "hudFavorites", next.filter(id => actor.items.has(id)));
  }

  static async #onToggleCollapse() {
    await game.settings.set(SYSTEM_ID, "combatHudCollapsed", !this.collapsed);
    this.pop = null;
    this.render();
  }

  static async #onUseMonsterAbility(event, target) {
    if (!this.actor) return;
    await triggerMonsterAbility(this.actor, Number(target.dataset.index), { rollSkillNow: event.shiftKey });
  }

  static async #onTargetEnemy(event, target) {
    const tok = canvas?.tokens?.get(target.dataset.tokenId);
    if (!tok) return;
    tok.setTarget(true, { releaseOthers: !event.shiftKey });
    await canvas.animatePan({ x: tok.center.x, y: tok.center.y, duration: 240 });
    ui.notifications.info(`Цель взята в прицел: ${tok.name}.`);
  }

  static async #onAskMonsterLore() {
    if (!this.actor) return;
    await promptMonsterKnowledge(this.actor);
  }

  static async #onHarvestMonster() {
    if (!this.actor) return;
    await harvestMonsterLoot(this.actor);
    this.render();
  }

  static async #onSpendReaction() {
    if (!this.actor) return;
    await openReactionDialog(this.actor, { label: "Реакция" });
    this.render();
  }

  static async #onUseCtReaction(event, target) {
    if (!this.actor) return;
    const item = this.actor.items.get(target.dataset.itemId);
    if (item) await useTechniqueReaction(this.actor, item, { skipDialog: event.shiftKey });
  }

  static async #onRollMishap(event) {
    if (!this.actor) return;
    await rollMishap(this.actor, { skipDialog: event.shiftKey });
  }
}
