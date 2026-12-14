// Мастер сложных ритуалов (RitualMasterApp):
// Сбор реагентов из личных сумок и багажника транспорта отряда (включая замену ингредиентов),
// расчёт времени подготовки с синхронизацией Календаря мира, выбор помощников (0..4, СЛ −1 за каждого),
// живой калькулятор Энергии, Источников силы и перегрузки (−5 ПЗ сверх Энергии),
// и черчение рунного круга ритуала (Region с zone.key = "ritual") прямо на сцене.

import { SYSTEM_ID, compareRu, esc, normName, once, partyActors, plural, refuse } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import { MAGIC_SKILL, levelLabel } from "../config/magic.mjs";
import { activeLeyLine, isNecromancySpell, hasNecroGateway } from "../config/tome-of-chaos-core.mjs";
import { aggregateDiseaseFlags } from "../config/diseases-flags.mjs";
import { ensureRareCss } from "../apps/lazy-ui.mjs";
import {
  TRANSPORT_SETTING_KEY, getPartyTransport, resolveTransportCargoActor, computeTransportSummary
} from "../campaign/party-transport.mjs";
import { currentTargets, actorToken, actorTokenDoc } from "../combat/common.mjs";
import {
  ZONE_COLORS, parseArea, parseZoneDuration, zonesAvailable, placeZone, createZone,
  removeZones, zonesOf, pointInZone, resolveZoneLevelId
} from "../combat/zones.mjs";
import { tokenCenter3D, tokenLevelId, levelBaseElevation } from "../core/levels.mjs";
import { resolveActor } from "../core/sockets.mjs";
import { actorRuneword } from "../crafting/glyphs.mjs";
import { visibilityModes } from "../dice/dialog-ui.mjs";
import { playSound } from "../fx/sounds.mjs";
import {
  vigorUsed, variableMax, parseRitualIngredients, maintainedSpells, castBase
} from "./cast/common.mjs";
import { performCast } from "./cast/resolve.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

const LEVEL_ORDER = { novice: 0, journeyman: 1, master: 2, archPriest: 3 };
const RITUAL_ITEM_TYPES = new Set(["component", "gear", "alchemical", "enhancement", "weapon", "armor"]);
const RITUAL_NORM = s => normName(String(s ?? "").replace(/^\*+\s*/, ""));
const RITUAL_STRIP_PACK = s => RITUAL_NORM(String(s ?? "").replace(/\s*\(\s*[×xх*]?\s*\d+\s*(?:шт\.?|ед\.?)?\s*\)\s*$/i, ""));
const RITUAL_SYNONYMS = {
  "мел": ["мелок"],
  "мелок": ["мел"],
  "свеча": ["свечи", "свечка"],
  "свечи": ["свеча", "свечка"],
  "свечка": ["свечи", "свеча"]
};

const CIRCLE_TINTS = [
  { key: "mixed", label: "Магия",  color: ZONE_COLORS.mixed },
  { key: "fire",  label: "Огонь",  color: ZONE_COLORS.fire },
  { key: "water", label: "Вода",   color: ZONE_COLORS.water },
  { key: "air",   label: "Воздух", color: ZONE_COLORS.air },
  { key: "earth", label: "Земля",  color: ZONE_COLORS.earth },
  { key: "blood", label: "Кровь",  color: "#c44938" }
];

/* --------------------------- Время подготовки --------------------------- */

/**
 * Разобрать текст времени подготовки ритуала в секунды мира:
 * «10 раундов», «15 минут», «2 часа», «1,5 часа», «1 час 30 минут», «1 день», «полчаса».
 * Без ASCII \b рядом с кириллицей.
 * @param {string} text
 * @returns {number}
 */
export function parsePreparationSeconds(text) {
  const raw = String(text ?? "").trim().toLowerCase();
  if (!raw || /мгновен|сразу|нет|^[-—–]+$/.test(raw)) return 0;
  const roundSec = Math.max(1, Number(CONFIG?.time?.roundTime) || 3);
  const norm = raw
    .replace(/½/g, "0.5")
    .replace(/¼/g, "0.25")
    .replace(/¾/g, "0.75")
    .replace(/,/g, ".");

  let total = 0;
  let matched = false;
  const re = /(\d+(?:\.\d+)?)\s*(раунд[а-яё]*|ход[а-яё]*|минут[а-яё]*|мин\.?|час[а-яё]*|ч\.?|дн[а-яё]*|ден[а-яё]*|сут[а-яё]*)/gi;
  for (const m of norm.matchAll(re)) {
    const val = Number(m[1]);
    if (!Number.isFinite(val) || val <= 0) continue;
    const u = m[2].toLowerCase();
    matched = true;
    if (u.startsWith("раунд") || u.startsWith("ход")) total += val * roundSec;
    else if (u.startsWith("мин")) total += val * 60;
    else if (u.startsWith("ч")) total += val * 3600;
    else total += val * 86400;
  }
  if (!matched) {
    if (/четверть\s+часа/.test(norm)) total = 900;
    else if (/полчаса|пол\s*часа/.test(norm)) total = 1800;
    else if (/полдня|полсуток/.test(norm)) total = 43200;
    else if (/(?:^|[^а-яё])сутки(?=$|[^а-яё])/.test(norm)) total = 86400;
    else if (/(?:^|[^а-яё])час(?=$|[^а-яё])/.test(norm)) total = 3600;
    else if (/(?:^|[^а-яё])день(?=$|[^а-яё])/.test(norm)) total = 86400;
    else if (/(?:^|[^а-яё])раунд(?=$|[^а-яё])/.test(norm)) total = roundSec;
  }
  return Math.max(0, Math.round(total));
}

function formatSecondsRu(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (!s) return "";
  if (s < 60) {
    const roundSec = Math.max(1, Number(CONFIG?.time?.roundTime) || 3);
    if (s % roundSec === 0) {
      const r = s / roundSec;
      return `${r} ${plural(r, "раунд", "раунда", "раундов")} (${s} с)`;
    }
    return `${s} с`;
  }
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const bits = [];
  if (d) bits.push(`${d} ${plural(d, "день", "дня", "дней")}`);
  if (h) bits.push(`${h} ${plural(h, "час", "часа", "часов")}`);
  if (m) bits.push(`${m} мин`);
  return bits.join(" ");
}

/* --------------------- Ингредиенты (сумка + багажник) --------------------- */

function resolveRitualCargo(actor) {
  const tr = getPartyTransport();
  if (!tr) return { cargoActor: null, canTake: false, name: "", transportName: "" };
  const summary = computeTransportSummary(tr);
  const resolved = summary?.cargoActor ?? resolveTransportCargoActor(tr);
  const cargoActor = resolved && resolved.uuid !== actor?.uuid ? resolved : null;
  const canTake = Boolean(cargoActor && (game.user?.isGM || cargoActor.isOwner));
  return {
    cargoActor,
    canTake,
    name: cargoActor?.name || tr.name || "",
    transportName: tr.name || ""
  };
}

function matchRitualItemsIn(actor, ingredientName) {
  if (!actor?.items) return [];
  const target = RITUAL_NORM(ingredientName);
  if (!target) return [];
  const altTargets = new Set([target, ...(RITUAL_SYNONYMS[target] ?? [])]);
  const eligible = item => {
    if (!RITUAL_ITEM_TYPES.has(item.type)) return false;
    if (item.type === "alchemical" && item.system?.applied) return false;
    if (item.type === "enhancement" && !["rune", "glyph"].includes(item.system?.kind)) return false;
    if ((item.system?.quantity ?? 1) <= 0) return false;
    const n = RITUAL_NORM(item.name);
    if (altTargets.has(n)) return true;
    return altTargets.has(RITUAL_STRIP_PACK(item.name));
  };
  const order = i => (i.type === "component" ? 0 : 1) + (i.system?.stored ? 4 : 0) + (i.system?.equipped ? 2 : 0);
  return actor.items.filter(eligible).sort((a, b) => order(a) - order(b));
}

function checkIngredientsPool(actor, cargoActor, useCargo, ingredientsText) {
  const parsed = parseRitualIngredients(ingredientsText);
  const items = parsed.map(({ name, quantity }) => {
    const ownMatches = matchRitualItemsIn(actor, name);
    const haveActor = ownMatches.reduce((sum, i) => sum + (i.system?.quantity ?? 1), 0);
    const cargoMatches = useCargo && cargoActor ? matchRitualItemsIn(cargoActor, name) : [];
    const haveCargo = cargoMatches.reduce((sum, i) => sum + (i.system?.quantity ?? 1), 0);
    const have = haveActor + haveCargo;
    const status = have >= quantity ? "ok" : have > 0 ? "partial" : "missing";
    const statusLabel = status === "ok" ? "Есть" : status === "partial" ? "Частично" : "Нет";
    let sourceLabel = "нет";
    if (haveActor > 0 && haveCargo > 0) sourceLabel = `сумка (${haveActor}) + фургон (${haveCargo})`;
    else if (haveActor > 0) sourceLabel = "сумка";
    else if (haveCargo > 0) sourceLabel = "фургон";
    return { name, need: quantity, have, haveActor, haveCargo, status, statusLabel, sourceLabel };
  });
  return {
    items,
    allOk: items.length > 0 && items.every(x => x.status === "ok"),
    anyHave: items.some(x => x.have > 0)
  };
}

/** Списать реагенты ритуала за один проход: сначала из сумок заклинателя, остаток — из багажника транспорта. */
async function spendIngredientsPool(actor, cargoActor, useCargo, ingredientsText) {
  const parsed = parseRitualIngredients(ingredientsText);
  if (!parsed.length) return { spent: [], missing: [] };
  const sources = [
    ...(actor && (game.user?.isGM || actor.isOwner) ? [{ actor, tag: "сумка" }] : []),
    ...(useCargo && cargoActor && (game.user?.isGM || cargoActor.isOwner) ? [{ actor: cargoActor, tag: "фургон" }] : [])
  ];
  const remainingByActor = new Map();
  const getRemMap = a => {
    let m = remainingByActor.get(a);
    if (!m) remainingByActor.set(a, m = new Map());
    return m;
  };
  const spent = [];
  const missing = [];

  for (const { name, quantity } of parsed) {
    let need = quantity;
    let totalTaken = 0;
    const fromTags = new Map();
    for (const src of sources) {
      if (need <= 0) break;
      const rem = getRemMap(src.actor);
      for (const item of matchRitualItemsIn(src.actor, name)) {
        if (need <= 0) break;
        const have = rem.has(item.id) ? rem.get(item.id) : (item.system?.quantity ?? 1);
        if (have <= 0) continue;
        const take = Math.min(have, need);
        rem.set(item.id, have - take);
        need -= take;
        totalTaken += take;
        fromTags.set(src.tag, (fromTags.get(src.tag) ?? 0) + take);
      }
    }
    if (totalTaken > 0) {
      const tagStr = [...fromTags].map(([t, n]) => (fromTags.size > 1 ? `${t} ×${n}` : t)).join(", ");
      spent.push({ name, quantity: totalTaken, source: tagStr });
    }
    if (need > 0) missing.push({ name, need: quantity, spent: totalTaken });
  }

  for (const [owner, rem] of remainingByActor) {
    const updates = [];
    const deletes = [];
    for (const [id, left] of rem) {
      if (!owner.items.has(id)) continue;
      if (left <= 0) deletes.push(id);
      else updates.push({ _id: id, "system.quantity": left });
    }
    if (updates.length) await owner.updateEmbeddedDocuments("Item", updates);
    if (deletes.length) await owner.deleteEmbeddedDocuments("Item", deletes);
  }
  return { spent, missing };
}

/* ------------------------------ Помощники ------------------------------ */

function collectAssistantCandidates(actor) {
  const defeatedId = CONFIG.specialStatusEffects?.DEFEATED ?? "dead";
  const alive = a => a && !a.statuses?.has(defeatedId) && !a.statuses?.has("dead");
  const isGM = Boolean(game.user?.isGM);
  const seen = new Set();
  const out = [];

  const pushCandidate = (a, { name, img, onScene = false } = {}) => {
    if (!a || a.uuid === actor?.uuid || seen.has(a.uuid) || !alive(a)) return;
    seen.add(a.uuid);
    out.push({
      uuid: a.uuid,
      name: name || a.name,
      img: img || a.img,
      onScene
    });
  };

  // Сначала дружественные видимые токены на текущей сцене
  for (const td of canvas?.scene?.tokens ?? []) {
    const a = td.actor;
    if (!a || td.combatant?.defeated) continue;
    if (td.hidden && !isGM) continue;
    const isAlly = td.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY || Boolean(a.hasPlayerOwner);
    if (!isAlly) continue;
    pushCandidate(a, { name: td.name, img: td.texture?.src || a.img, onScene: true });
  }
  // Затем герои отряда
  for (const h of partyActors()) {
    pushCandidate(h, { name: h.name, img: h.img, onScene: false });
  }
  return out.sort((a, b) => (Number(b.onScene) - Number(a.onScene)) || compareRu(a.name, b.name));
}

function actorRituals(actor) {
  return (actor?.items ?? [])
    .filter(i => i.type === "spell" && i.system?.kind === "ritual")
    .sort((a, b) => ((LEVEL_ORDER[a.system.level] ?? 0) - (LEVEL_ORDER[b.system.level] ?? 0)) || compareRu(a.name, b.name));
}

/* ---------------------------- Приложение ---------------------------- */

export class RitualMasterApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-ritual-master",
    classes: ["vedmak", "vd-tool-win", "vd-ritual-app"],
    window: { title: "Мастер сложных ритуалов", icon: "fa-solid fa-circle-nodes", resizable: true },
    position: { width: 900, height: 690 },
    actions: {
      toggleHelper: RitualMasterApp.#onToggleHelper,
      stepHelpers: RitualMasterApp.#onStepHelpers,
      stepCost: RitualMasterApp.#onStepCost,
      stepDimeritium: RitualMasterApp.#onStepDimeritium,
      stepMod: RitualMasterApp.#onStepMod,
      pickLuck: RitualMasterApp.#onPickLuck,
      pickCircleColor: RitualMasterApp.#onPickCircleColor,
      pickCircleMode: RitualMasterApp.#onPickCircleMode,
      openRitualSheet: RitualMasterApp.#onOpenRitualSheet,
      openCargoSheet: RitualMasterApp.#onOpenCargoSheet,
      executeRitual: RitualMasterApp.#onExecuteRitual
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/ritual-master.hbs",
      scrollable: [".vd-rm-scroll"]
    }
  };

  actorUuid = "";
  ritualId = "";
  useCargo = false;
  useAltIngredients = false;
  spendIngredients = true;
  advanceCalendar = false;
  helperUuids = new Set();
  extraHelpers = 0;
  dc = 10;
  cost = 1;
  useFocus = false;
  placeOfPower = false;
  waterLeyBonus = false;
  necroGateBonus = false;
  dimeritium = 0;
  mod = 0;
  luck = 0;
  drawCircle = false;
  circleRadius = 4;
  circleMode = "caster";
  circleColor = ZONE_COLORS.mixed;
  messageMode = "public";
  #hookIds = [];

  constructor(options = {}) {
    super(options);
    if (options.actor) this.bindActor(options.actor, options.ritualItem ?? null);
  }

  get actor() {
    return this.actorUuid ? resolveActor(this.actorUuid) : null;
  }

  get ritual() {
    const a = this.actor;
    if (!a) return null;
    const list = actorRituals(a);
    return list.find(i => i.id === this.ritualId) ?? list[0] ?? null;
  }

  /** Привязать актёра и (необязательно) конкретный ритуал, сбросив параметры под этот ритуал. */
  bindActor(actor, ritualItem = null) {
    if (!actor) return;
    const sameActor = this.actorUuid === actor.uuid;
    this.actorUuid = actor.uuid;
    const list = actorRituals(actor);
    const chosen = (ritualItem && list.find(i => i.id === ritualItem.id))
      ?? (sameActor && list.find(i => i.id === this.ritualId))
      ?? list[0] ?? null;
    const cargo = resolveRitualCargo(actor);
    if (!sameActor) {
      this.useCargo = Boolean(cargo.cargoActor && cargo.canTake);
      this.helperUuids = new Set();
      this.extraHelpers = 0;
      this.messageMode = game.settings.get("core", "messageMode") || "public";
    }
    this.selectRitual(chosen);
  }

  selectRitual(ritual) {
    this.ritualId = ritual?.id ?? "";
    const actor = this.actor;
    const s = ritual?.system;
    const d = actor?.system?.derived ?? {};
    this.useAltIngredients = false;
    this.dc = Number(s?.dc) || 0;
    this.cost = s?.variableCost
      ? Math.min(variableMax(s), Math.max(1, d.vigor || 1))
      : Math.max(0, Number(s?.staCost) || 0);
    this.useFocus = Boolean((d.focus ?? 0) > 0 && !s?.isVampire && !d.focusSignsOnly);
    this.placeOfPower = false;
    const ley = actor ? activeLeyLine(actor) : null;
    this.waterLeyBonus = Boolean(ley?.element === "water" && s?.element === "water");
    this.necroGateBonus = Boolean(ritual && actor && isNecromancySpell(ritual) && hasNecroGateway(actor));
    this.dimeritium = 0;
    this.mod = 0;
    this.luck = 0;
    const parsedArea = s?.range ? parseArea(s.range) : null;
    this.circleRadius = parsedArea?.type === "circle"
      ? Math.max(2, Math.min(10, Math.round(parsedArea.size)))
      : 4;
    this.circleColor = ZONE_COLORS[s?.element] ?? ZONE_COLORS.mixed;
    this.drawCircle = zonesAvailable();
    this.circleMode = actor && actorToken(actor) ? "caster" : "pick";
    this.spendIngredients = Boolean(parseRitualIngredients(s?.ingredients).length);
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    const refresh = () => {
      if (!this.rendered) return;
      const active = document.activeElement;
      if (active && this.element?.contains(active) && active.matches?.("input[type='text'], input[type='number'], input[type='range']")) {
        return;
      }
      this.render();
    };
    const onDoc = doc => {
      const a = doc?.documentName === "Item" || doc?.documentName === "ActiveEffect" ? doc.parent : doc;
      if (!a) return;
      const cargo = resolveRitualCargo(this.actor);
      if (a.uuid === this.actorUuid || (cargo.cargoActor && a.uuid === cargo.cargoActor.uuid)) refresh();
    };
    const onSetting = setting => {
      if (setting?.key === `${SYSTEM_ID}.${TRANSPORT_SETTING_KEY}`) refresh();
    };
    for (const [hook, fn] of [
      ["updateActor", onDoc],
      ["createItem", onDoc],
      ["updateItem", onDoc],
      ["deleteItem", onDoc],
      ["createActiveEffect", onDoc],
      ["deleteActiveEffect", onDoc],
      ["updateSetting", onSetting]
    ]) {
      this.#hookIds.push([hook, Hooks.on(hook, fn)]);
    }
  }

  async _onClose(options) {
    for (const [hook, id] of this.#hookIds) Hooks.off(hook, id);
    this.#hookIds = [];
    return super._onClose(options);
  }

  #computeSnapshot(actor, ritual) {
    const s = ritual.system;
    const d = actor.system.derived ?? {};
    const df = aggregateDiseaseFlags(actor);
    const isGM = Boolean(game.user?.isGM);
    const cargo = resolveRitualCargo(actor);
    const useCargo = Boolean(this.useCargo && cargo.cargoActor && cargo.canTake);

    const hasPrimaryIng = parseRitualIngredients(s.ingredients).length > 0;
    const hasAltIng = parseRitualIngredients(s.altIngredients).length > 0;
    const useAlt = Boolean(this.useAltIngredients && hasAltIng);
    const activeIngText = useAlt ? s.altIngredients : s.ingredients;
    const ingCheck = checkIngredientsPool(actor, cargo.cargoActor, useCargo, activeIngText);

    // Помощники (0..4, СЛ −1 за каждого)
    const candidates = collectAssistantCandidates(actor);
    const validSet = new Set(candidates.map(c => c.uuid));
    for (const u of [...this.helperUuids]) if (!validSet.has(u)) this.helperUuids.delete(u);
    const namedHelpers = candidates.filter(c => this.helperUuids.has(c.uuid)).slice(0, 4);
    const maxExtra = Math.max(0, 4 - namedHelpers.length);
    const extraHelpers = Math.max(0, Math.min(maxExtra, this.extraHelpers));
    const totalHelpers = Math.min(4, namedHelpers.length + extraHelpers);
    const baseDc = Math.max(0, Math.round(Number(this.dc) || 0));
    const effectiveDc = Math.max(0, baseDc - totalHelpers);

    // Энергия, Фокус, Стоимость Вын и перегрузка
    const rawCost = s.variableCost
      ? Math.max(1, Math.min(variableMax(s), Math.round(Number(this.cost) || 1)))
      : Math.max(0, Number(s.staCost) || 0);
    const payCost = df.doubleMagicCost ? rawCost * 2 : rawCost;
    const focusAllowed = !s.isVampire && (d.focus ?? 0) > 0 && !d.focusSignsOnly;
    const focusBlocked = !s.isVampire && (d.focus ?? 0) > 0 && Boolean(d.focusSignsOnly);
    const focusReduction = this.useFocus && focusAllowed ? d.focus : 0;
    const paid = focusReduction && payCost ? Math.max(1, payCost - focusReduction) : payCost;

    const baseVigor = Math.max(0, Number(d.vigor) || 0);
    const dim = Math.max(0, Math.min(20, Math.round(Number(this.dimeritium) || 0)));
    const effVigor = Math.max(0, baseVigor + (this.placeOfPower ? 5 : 0) - dim);
    const { used } = vigorUsed(actor);
    const spent = used + paid;
    const overload = s.isVampire || !(paid > 0) ? 0 : Math.max(0, spent - Math.max(effVigor, used));
    const overcastHpLoss = overload * 5;
    const scale = Math.max(effVigor, spent, 1);
    const fillPct = Math.round((Math.min(spent, effVigor) / scale) * 100);
    const overPct = Math.round((overload / scale) * 100);
    const staNow = Number(actor.system.sta?.value ?? 0);
    const staMax = Number(actor.system.sta?.max ?? 0);
    const lackSta = paid > staNow;

    // Итоговая формула броска
    const skillKey = MAGIC_SKILL[s.kind] ?? "ritualCrafting";
    const baseSkill = castBase(actor, skillKey);
    const ley = activeLeyLine(actor);
    const autoWaterLey = ley?.element === "water" && s.element === "water";
    const autoNecroGate = isNecromancySpell(ritual) && hasNecroGateway(actor);
    const luckMax = Math.max(0, Number(actor.system.luck?.value ?? 0));
    const luck = Math.max(0, Math.min(luckMax, Math.round(Number(this.luck) || 0)));
    const mod = Math.max(-30, Math.min(30, Math.round(Number(this.mod) || 0)));
    const totalBonus = baseSkill
      + (this.placeOfPower ? 2 : 0)
      + (this.waterLeyBonus ? 2 : 0)
      + (this.necroGateBonus ? 2 : 0)
      + mod
      + luck;

    const prepSeconds = parsePreparationSeconds(s.preparation);
    const prepFormatted = formatSecondsRu(prepSeconds);
    const canDrawCircle = zonesAvailable();
    const hasCasterToken = Boolean(actorToken(actor));

    return {
      isGM, cargo, useCargo,
      hasPrimaryIng, hasAltIng, useAlt, activeIngText, ingCheck,
      candidates: candidates.map(c => ({ ...c, picked: this.helperUuids.has(c.uuid) })),
      namedHelpers, extraHelpers, totalHelpers,
      baseDc, effectiveDc,
      rawCost, payCost, doubleMagicCost: Boolean(df.doubleMagicCost),
      focus: d.focus ?? 0, focusItem: d.focusItem ?? "", focusAllowed, focusBlocked, focusReduction,
      paid, baseVigor, dim, effVigor, used, spent, overload, overcastHpLoss, fillPct, overPct,
      staNow, staMax, lackSta,
      skillKey, skillLabel: SKILLS[skillKey]?.label ?? "Проведение ритуалов",
      baseSkill, autoWaterLey, autoNecroGate,
      luckMax, luck, mod, totalBonus,
      prepSeconds, prepFormatted,
      canDrawCircle, hasCasterToken
    };
  }

  async _prepareContext() {
    const actor = this.actor;
    const rituals = actor ? actorRituals(actor) : [];
    const ritual = this.ritual;
    const isGM = Boolean(game.user?.isGM);

    if (!actor || !ritual) {
      return {
        hasActor: Boolean(actor),
        actor,
        hasRitual: false,
        rituals: [],
        isGM
      };
    }

    const s = ritual.system;
    const snap = this.#computeSnapshot(actor, ritual);
    const luckDots = Array.from({ length: snap.luckMax }, (_, i) => ({
      value: i + 1,
      on: i + 1 <= snap.luck
    }));
    const modes = visibilityModes().map(m => ({ ...m, selected: m.key === this.messageMode }));
    const tints = CIRCLE_TINTS.map(t => ({ ...t, active: t.color.toLowerCase() === String(this.circleColor).toLowerCase() }));
    const maintained = maintainedSpells(actor).map(e => e.name.replace(/^Поддержание:\s*/, ""));

    const formulaParts = [
      `основа ${snap.baseSkill}`,
      this.placeOfPower ? "Место силы +2" : "",
      this.waterLeyBonus ? "Водная жила +2" : "",
      this.necroGateBonus ? "Врата некромантии +2" : "",
      snap.mod ? `правка ${snap.mod > 0 ? `+${snap.mod}` : `−${Math.abs(snap.mod)}`}` : "",
      snap.luck ? `Удача +${snap.luck}` : ""
    ].filter(Boolean).join(" · ");

    const rawDesc = String(s.effect || s.description || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const effectSummary = rawDesc.length > 360 ? `${rawDesc.slice(0, 357)}…` : rawDesc;

    return {
      hasActor: true,
      hasRitual: true,
      actor,
      ritual,
      s,
      isGM,
      canExecute: Boolean(actor.isOwner && !snap.lackSta),
      rituals: rituals.map(r => ({
        id: r.id,
        name: r.name,
        levelLabel: levelLabel("ritual", r.system.level),
        dc: r.system.dc || 0,
        staCost: r.system.staCost || 0,
        selected: r.id === ritual.id
      })),
      levelLabel: levelLabel("ritual", s.level),
      elementLabel: CONFIG.VEDMAK.MAGIC_ELEMENTS?.[s.element] ?? "",
      maxCost: variableMax(s),
      snap,
      luckDots,
      modes,
      tints,
      maintained,
      formulaParts,
      effectSummary,
      circleDiameter: this.circleRadius * 2,
      useFocus: this.useFocus && snap.focusAllowed,
      placeOfPower: this.placeOfPower,
      waterLeyBonus: this.waterLeyBonus,
      necroGateBonus: this.necroGateBonus,
      spendIngredients: this.spendIngredients,
      advanceCalendar: this.advanceCalendar && isGM && snap.prepSeconds > 0,
      drawCircle: this.drawCircle && snap.canDrawCircle,
      circleRadius: this.circleRadius,
      circleMode: this.circleMode,
      circleColor: this.circleColor
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    if (!el) return;

    el.querySelector('select[name="ritualId"]')?.addEventListener("change", ev => {
      const next = this.actor?.items.get(ev.currentTarget.value);
      if (next) {
        this.selectRitual(next);
        playSound("parchment");
        this.render();
      }
    });

    el.querySelector('select[name="messageMode"]')?.addEventListener("change", ev => {
      this.messageMode = ev.currentTarget.value || "public";
    });

    const bindCheck = (name, apply) => {
      el.querySelector(`input[name="${name}"]`)?.addEventListener("change", ev => {
        apply(Boolean(ev.currentTarget.checked));
        this.render();
      });
    };
    bindCheck("useCargo", v => { this.useCargo = v; });
    bindCheck("useAltIngredients", v => { this.useAltIngredients = v; });
    bindCheck("spendIngredients", v => { this.spendIngredients = v; });
    bindCheck("advanceCalendar", v => { this.advanceCalendar = v; });
    bindCheck("useFocus", v => { this.useFocus = v; });
    bindCheck("placeOfPower", v => { this.placeOfPower = v; });
    bindCheck("waterLeyBonus", v => { this.waterLeyBonus = v; });
    bindCheck("necroGateBonus", v => { this.necroGateBonus = v; });
    bindCheck("drawCircle", v => { this.drawCircle = v; });

    const bindNum = (name, min, max, setter) => {
      el.querySelector(`input[name="${name}"]`)?.addEventListener("change", ev => {
        const v = Math.max(min, Math.min(max, Math.round(Number(ev.currentTarget.value) || 0)));
        setter(v);
        this.render();
      });
    };
    bindNum("dc", 0, 60, v => { this.dc = v; });
    bindNum("cost", 1, Math.max(1, variableMax(this.ritual?.system ?? {})), v => { this.cost = v; });
    bindNum("dimeritium", 0, 20, v => { this.dimeritium = v; });
    bindNum("mod", -30, 30, v => { this.mod = v; });

    // Радиус рунного круга: ползунок + число живьём без потери фокуса
    const rangeInp = el.querySelector('input[name="circleRadiusRange"]');
    const numInp = el.querySelector('input[name="circleRadiusNum"]');
    const lblOut = el.querySelector("[data-rm-radius-label]");
    const syncRadius = raw => {
      const v = Math.max(2, Math.min(10, Math.round(Number(raw) || 4)));
      this.circleRadius = v;
      if (rangeInp && rangeInp.value !== String(v)) rangeInp.value = String(v);
      if (numInp && numInp.value !== String(v)) numInp.value = String(v);
      if (lblOut) lblOut.textContent = `${v} м (⌀ ${v * 2} м)`;
    };
    rangeInp?.addEventListener("input", ev => syncRadius(ev.currentTarget.value));
    numInp?.addEventListener("input", ev => syncRadius(ev.currentTarget.value));
    numInp?.addEventListener("change", ev => syncRadius(ev.currentTarget.value));
  }

  /* ------------------------------ Действия ------------------------------ */

  static #onToggleHelper(_event, target) {
    const uuid = target?.dataset?.uuid;
    if (!uuid) return;
    if (this.helperUuids.has(uuid)) {
      this.helperUuids.delete(uuid);
    } else {
      if (this.helperUuids.size + this.extraHelpers >= 4) {
        if (this.extraHelpers > 0) this.extraHelpers--;
        else return ui.notifications.info("В ритуале может участвовать не больше 4 помощников (СЛ −4).");
      }
      this.helperUuids.add(uuid);
    }
    this.render();
  }

  static #onStepHelpers(_event, target) {
    const delta = Number(target?.dataset?.delta) || 0;
    if (delta > 0) {
      if (this.helperUuids.size + this.extraHelpers < 4) this.extraHelpers++;
    } else if (delta < 0) {
      if (this.extraHelpers > 0) this.extraHelpers--;
      else if (this.helperUuids.size > 0) {
        const last = [...this.helperUuids].at(-1);
        this.helperUuids.delete(last);
      }
    }
    this.render();
  }

  static #onStepCost(_event, target) {
    const ritual = this.ritual;
    if (!ritual?.system?.variableCost) return;
    const max = variableMax(ritual.system);
    this.cost = Math.max(1, Math.min(max, (Number(this.cost) || 1) + (Number(target?.dataset?.delta) || 0)));
    this.render();
  }

  static #onStepDimeritium(_event, target) {
    this.dimeritium = Math.max(0, Math.min(20, (Number(this.dimeritium) || 0) + (Number(target?.dataset?.delta) || 0)));
    this.render();
  }

  static #onStepMod(_event, target) {
    this.mod = Math.max(-30, Math.min(30, (Number(this.mod) || 0) + (Number(target?.dataset?.delta) || 0)));
    this.render();
  }

  static #onPickLuck(_event, target) {
    const val = Math.max(0, Math.round(Number(target?.dataset?.luck) || 0));
    const max = Math.max(0, Number(this.actor?.system?.luck?.value ?? 0));
    this.luck = this.luck === val ? val - 1 : Math.min(max, val);
    this.render();
  }

  static #onPickCircleColor(_event, target) {
    const color = target?.dataset?.color;
    if (color) {
      this.circleColor = color;
      this.render();
    }
  }

  static #onPickCircleMode(_event, target) {
    const mode = target?.dataset?.mode;
    if (mode === "caster" || mode === "pick") {
      this.circleMode = mode;
      this.render();
    }
  }

  static #onOpenRitualSheet() {
    this.ritual?.sheet?.render({ force: true });
  }

  static #onOpenCargoSheet() {
    const cargo = resolveRitualCargo(this.actor);
    if (!cargo.cargoActor) return refuse("Багажник транспорта не привязан.");
    if (!game.user?.isGM && !cargo.cargoActor.testUserPermission?.(game.user, "OBSERVER")) {
      return refuse("У вас нет прав на просмотр багажника.");
    }
    cargo.cargoActor.sheet?.render({ force: true });
  }

  static async #onExecuteRitual() {
    return once(this, "executeRitual", async () => {
      const actor = this.actor;
      const ritual = this.ritual;
      if (!actor || !ritual) return;
      if (!actor.isOwner) return ui.notifications.warn("Проводить ритуал может владелец персонажа или ведущий.");

      const s = ritual.system;
      const d = actor.system.derived ?? {};

      // Проверки допусков до расхода реагентов и сдвига календаря
      if (ritual.flags?.vedmak?.dragonMagic && !actor.effects.some(e => e.active && e.flags?.vedmak?.dragonForm)) {
        return ui.notifications.warn(`«${ritual.name}» — драконья магия: творится только в Драконьей форме.`);
      }
      const df = aggregateDiseaseFlags(actor);
      if (df.mute) {
        return ui.notifications.warn(`${actor.name} поражён немотой (болезнь) — вербальная магия недоступна.`);
      }
      const casterDoc = actorTokenDoc(actor, canvas?.scene) ?? actorToken(actor)?.document ?? null;
      const casterPt = casterDoc ? tokenCenter3D(casterDoc) : null;
      const casterLvl = casterDoc ? tokenLevelId(casterDoc) : null;
      const cloud = casterPt && zonesOf(casterDoc?.parent ?? canvas.scene).find(r => r.flags.vedmak.zone.noMagic && pointInZone(r, casterPt, casterLvl));
      if (cloud) {
        return ui.notifications.warn(`${actor.name} в облаке «${cloud.name}» — магию творить нельзя.`);
      }
      if (!s.isVampire && !d.vigor && actor.type === "character") {
        return ui.notifications.warn(`${actor.name}: Энергия 0 — магия недоступна.`);
      }

      const snap = this.#computeSnapshot(actor, ritual);
      if (snap.lackSta) {
        return ui.notifications.warn(`${actor.name}: не хватает Вын (${snap.staNow} из ${snap.paid}).`);
      }

      // Проверка активного поддержания другого заклинания
      const otherMaintained = maintainedSpells(actor).filter(e => e.flags.vedmak.maintain.itemId !== ritual.id);
      if (otherMaintained.length) {
        const names = otherMaintained.map(e => e.name.replace(/^Поддержание:\s*/, "")).join(", ");
        const drop = await DialogV2.confirm({
          window: { title: "Активное поддержание", icon: "fa-solid fa-wand-sparkles" },
          classes: ["vedmak", "vedmak-dialog"],
          content: `<p><b>${esc(actor.name)}</b> уже поддерживает: <b>${esc(names)}</b>.</p>`
            + `<p>Прекратить поддержание и провести ритуал «${esc(ritual.name)}»?</p>`
        });
        if (!drop) return;
      }

      // 1. Позиционирование рунного круга ДО расхода реагентов и сдвига календаря (отмена ничего не тратит)
      const targets = currentTargets();
      let circleShape = null;
      let resolvedLevelId = resolveZoneLevelId(targets, casterLvl ?? canvas?.level?.id ?? null);
      if (this.drawCircle && zonesAvailable()) {
        const radiusM = Math.max(2, Math.min(10, Math.round(Number(this.circleRadius) || 4)));
        const casterTok = actorToken(actor);
        if (this.circleMode === "caster" && casterTok?.center) {
          const pxPerM = (canvas.scene?.grid?.size || 100) / (canvas.scene?.grid?.distance || 2);
          circleShape = { type: "circle", x: casterTok.center.x, y: casterTok.center.y, radius: radiusM * pxPerM };
          resolvedLevelId = casterLvl ?? resolvedLevelId;
        } else {
          const placed = await placeZone(
            { type: "circle", size: radiusM },
            { name: ritual.name, color: this.circleColor, levelId: resolvedLevelId }
          );
          if (placed?.cancelled) return;
          if (placed?.shape) {
            circleShape = placed.shape;
            resolvedLevelId = placed.levelId ?? resolvedLevelId;
          }
        }
      }

      // Повторная финальная проверка Выносливости и Энергии ПОСЛЕ всех диалогов/размещения круга,
      // но ДО срыва поддержания, списания реагентов и сдвига календаря
      const finalSnap = this.#computeSnapshot(actor, ritual);
      if (!s.isVampire && !(actor.system.derived?.vigor ?? 0) && actor.type === "character") {
        return ui.notifications.warn(`${actor.name}: Энергия 0 — магия недоступна.`);
      }
      if (finalSnap.lackSta) {
        return ui.notifications.warn(`${actor.name}: не хватает Вын (${finalSnap.staNow} из ${finalSnap.paid}).`);
      }

      // Прекращаем старое поддержание только после подтверждения размещения круга и финальной проверки Вын
      if (otherMaintained.length) {
        const { endMaintained } = await import("./effects.mjs");
        for (const e of otherMaintained) {
          if (actor.effects.has(e.id)) await endMaintained(actor, e.id);
        }
      }

      // 2. Списание ингредиентов один раз (сумка + багажник транспорта) и сбор заметок
      const ritualNotes = [];
      if (this.spendIngredients && finalSnap.activeIngText) {
        const res = await spendIngredientsPool(actor, finalSnap.cargo.cargoActor, finalSnap.useCargo, finalSnap.activeIngText);
        if (res.spent.length) {
          const suffix = finalSnap.useAlt ? " (замена)" : "";
          ritualNotes.push(`Списаны ингредиенты${suffix}: ${res.spent.map(x => `${x.name} ×${x.quantity} (${x.source})`).join(", ")}.`);
        }
        if (res.missing.length) {
          ritualNotes.push(`Не хватило реагентов: ${res.missing.map(x => `${x.name} (${x.spent}/${x.need})`).join(", ")}.`);
        }
      }
      if (finalSnap.namedHelpers.length) {
        ritualNotes.push(`Участники ритуала: ${finalSnap.namedHelpers.map(h => h.name).join(", ")}${finalSnap.extraHelpers ? ` и ещё ${finalSnap.extraHelpers}` : ""}.`);
      }

      // 3. Перевод календаря мира (только ведущий)
      let calendarShifted = false;
      if (game.user.isGM && this.advanceCalendar && finalSnap.prepSeconds > 0) {
        if (typeof game.vedmak?.calendar?.advance === "function") {
          await game.vedmak.calendar.advance(finalSnap.prepSeconds);
        } else {
          await game.time?.advance?.(finalSnap.prepSeconds);
        }
        calendarShifted = true;
      }
      if (s.preparation) {
        ritualNotes.push(`Подготовка: ${s.preparation}${calendarShifted ? ` (календарь переведён на ${finalSnap.prepFormatted})` : ""}.`);
      }

      // 4. Черчение рунного круга на сцене (при повторном поддерживаемом ритуале заменяем старый круг этого же ритуала)
      let region = null;
      let zoneInfo = null;
      const prevRitualZones = circleShape
        ? zonesOf(casterDoc?.parent ?? canvas?.scene).filter(z =>
          z.flags?.[SYSTEM_ID]?.zone?.actorUuid === actor.uuid
          && z.flags?.[SYSTEM_ID]?.zone?.itemId === ritual.id)
        : [];
      if (circleShape) {
        const duration = await parseZoneDuration(s.duration, {
          cost: finalSnap.rawCost,
          doubleRoll: Boolean(actorRuneword(actor, "doubleDurationRoll"))
        });
        region = await createZone(circleShape, {
          name: ritual.name,
          color: this.circleColor,
          actor,
          itemName: ritual.name,
          duration,
          maintainItemId: ritual.id,
          levelId: resolvedLevelId,
          extra: { key: "ritual", itemId: ritual.id }
        });
        ritualNotes.push(`Рунный круг на сцене: радиус ${this.circleRadius} м.`);
        zoneInfo = {
          type: "circle",
          x: circleShape.x,
          y: circleShape.y,
          radius: circleShape.radius,
          rotation: 0,
          angle: null,
          level: resolvedLevelId ?? null,
          regionId: region?.id ?? null,
          elevation: levelBaseElevation(canvas?.scene, resolvedLevelId)
        };
      }

      // 5. Доп. бонусы источников силы без дублирования активных эффектов
      const extraParts = [];
      let modForCast = finalSnap.mod;
      if (this.waterLeyBonus && !finalSnap.autoWaterLey) extraParts.push({ label: "Водная жила", value: 2 });
      else if (!this.waterLeyBonus && finalSnap.autoWaterLey) modForCast -= 2;
      if (this.necroGateBonus && !finalSnap.autoNecroGate) extraParts.push({ label: "Врата некромантии", value: 2 });
      else if (!this.necroGateBonus && finalSnap.autoNecroGate) modForCast -= 2;

      const cfg = {
        payWith: "",
        cost: finalSnap.rawCost,
        useFocus: Boolean(this.useFocus && finalSnap.focusAllowed),
        placeOfPower: Boolean(this.placeOfPower),
        dimeritium: finalSnap.dim,
        dc: finalSnap.baseDc > 0 ? finalSnap.baseDc : null,
        helpers: finalSnap.totalHelpers,
        mod: modForCast,
        damageMod: 0,
        luck: finalSnap.luck,
        spendIngredients: false,
        ritualNotes,
        extraParts,
        messageMode: this.messageMode || game.settings.get("core", "messageMode"),
        ...(zoneInfo ? { zone: zoneInfo } : {})
      };

      const msg = await performCast(actor, ritual, cfg, targets);
      const works = Boolean(msg?.flags?.vedmak?.cast?.works);
      if (region && !works) await removeZones([region]);
      else if (works && prevRitualZones.length) await removeZones(prevRitualZones);
      this.luck = 0;
      this.render();
      return msg;
    });
  }
}

/**
 * Открыть «Мастер сложных ритуалов» для указанного заклинателя и (необязательно) конкретного ритуала.
 * @param {Actor|null} [actor]
 * @param {Item|null} [ritualItem]
 */
export async function openRitualMaster(actor = null, ritualItem = null) {
  await ensureRareCss();
  const targetActor = actor
    ?? canvas?.tokens?.controlled?.[0]?.actor
    ?? game.user?.character
    ?? partyActors().find(a => a.isOwner && actorRituals(a).length > 0)
    ?? partyActors().find(a => a.isOwner)
    ?? null;
  if (!targetActor) {
    ui.notifications.warn("Выберите персонажа (или откройте его лист) для запуска Мастера ритуалов.");
    return null;
  }
  const existing = foundry.applications.instances.get(RitualMasterApp.DEFAULT_OPTIONS.id);
  const app = existing ?? new RitualMasterApp();
  app.bindActor(targetActor, ritualItem ?? null);
  await app.render({ force: true });
  if (app.element) app.bringToFront?.();
  return app;
}
