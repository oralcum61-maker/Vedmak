// Хоумрул «Путь охотника» (The Hunter's Path: A Survival Module):
// компактный 3-фазный цикл охоты и рыбалки (Выслеживание + «Чудовищный поворот» 1d10 → Добывание → Разделка + Таблица добычи 1d10),
// приманки («Звериный мускус» +3 / «Прикормка» −3 СЛ), привязка к бестиарию и выдача добычи с автоматическим «Запахом крови».

import {
  hpEnabled, hpNorm, HUNT_TERRAINS, HUNT_LIGHTING, HUNT_PREY_TIERS,
  HUNT_CONSTANTS, huntLootForRoll, hasRawMeat,
  huntOptions, huntPreset, huntTerrainDc, huntEngageDc, huntHarvestDc, canEditHuntDc
} from "../config/hunters-path.mjs";
import { SKILLS } from "../config/skills.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { performCheck } from "../dice/check.mjs";
import { findItemData, giveItems } from "../crafting/craft.mjs";
import { resolveActor, asGM, userOwnsAny, findRecentMessage } from "../core/sockets.mjs";
import { detectCurrentPartyBiome, MAP_BIOME_TO_HUNT_TERRAIN } from "../map/continent-geo.mjs";
import { dateOf, partOfDay } from "../calendar/calendar.mjs";
import { esc, postCard, refuse, spendOne, partyActors, compareRu, defaultMessageMode } from "../util.mjs";
import { playSound } from "../fx/sounds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const SYS = "vedmak";

/** Положительное целое значение пользовательской СЛ или null (сброс к базовой). */
function clampPositiveDc(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Math.floor(Number(val));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Автоопределение стартового биома охоты (зима → Пустошь/зима, иначе биом отряда на карте/регионе). */
function defaultHuntTerrain() {
  try {
    if (dateOf().season === "winter") return "wasteland";
  } catch { /* календарь не инициализирован */ }
  try {
    const info = detectCurrentPartyBiome();
    const mapped = MAP_BIOME_TO_HUNT_TERRAIN[info?.biomeKey];
    if (mapped && HUNT_TERRAINS[mapped]) return mapped;
  } catch { /* карта/настройка недоступна */ }
  return "forest";
}

/** Автоопределение освещения по текущему времени суток календаря. */
function defaultHuntLighting() {
  try {
    const k = partOfDay()?.key;
    if (k === "dawn" || k === "dusk") return "dusk";
    if (k === "night" || k === "late") return "night";
  } catch { /* календарь не инициализирован */ }
  return "day";
}

/** Найти приманку в инвентаре актёра (с ненулевым количеством). */
function findBait(actor, name) {
  const target = hpNorm(name);
  return actor?.items?.find(i => !i.system?.stored && (Number(i.system?.quantity) || 0) > 0 && hpNorm(i.name) === target) ?? null;
}

/* ----------------------------- Фаза 1: Выслеживание ----------------------------- */

/**
 * Фаза 1: Выслеживание и разведка (Выживание в дикой природе или Внимание) + одновременный бросок 1d10
 * на «Чудовищный поворот» (на 1 — встреча с хищником/чудовищем биома).
 */
export async function rollTrackingPhase(actor, {
  mode = "hunt", terrain = "forest", lighting = "day", skill = "wilderness",
  difficulty = null, dc = null, useMusk = false, mod = 0, forceTwistRoll = null
} = {}) {
  if (!hpEnabled()) return refuse("Правило «Путь охотника» выключено в настройках мира.");
  if (!actor?.isOwner) return refuse("Проверку выполняет владелец персонажа или ведущий.");
  const tCfg = HUNT_TERRAINS[terrain] ?? HUNT_TERRAINS.forest;
  const lCfg = HUNT_LIGHTING[lighting] ?? HUNT_LIGHTING.day;
  const skillKey = skill === "awareness" ? "awareness" : "wilderness";
  const allowEdit = canEditHuntDc();
  const preset = huntPreset(allowEdit ? difficulty : null);
  const autoDc = huntTerrainDc(terrain, preset.key);
  const effectiveDc = (allowEdit ? clampPositiveDc(dc) : null) ?? autoDc;

  const extra = [];
  if (lCfg.mod) extra.push({ label: lCfg.label.replace(/\s*\([^)]*\)/, ""), value: lCfg.mod });
  let muskSpent = false;
  if (useMusk && mode === "hunt" && skillKey === "wilderness") {
    const musk = findBait(actor, "Звериный мускус");
    if (musk) {
      await spendOne(musk);
      muskSpent = true;
      extra.push({ label: "Звериный мускус", value: HUNT_CONSTANTS.muskTrackingBonus });
    }
  }
  if (mod) extra.push({ label: "Модификатор", value: Number(mod) });

  const check = await performCheck({
    actor, title: `${mode === "fish" ? "Рыбалка" : "Охота"}: Выслеживание`,
    subtitle: `${tCfg.label} · СЛ ${effectiveDc}`,
    parts: buildSkillParts(actor, skillKey, { extra }), dc: effectiveDc, toChat: false
  });
  const twistRoll = forceTwistRoll !== null
    ? await new Roll(String(forceTwistRoll)).evaluate()
    : await new Roll("1d10").evaluate();
  const monsterTwist = twistRoll.total === HUNT_CONSTANTS.twistFailRoll;

  const lines = [
    `<p><b>${esc(SKILLS[skillKey].label)}</b>: <b>${check.total}</b> против СЛ <b>${effectiveDc}</b> — ${check.success ? "<b>успех!</b> Цель обнаружена." : "провал — найдены лишь пустые следы и примятая трава."}</p>`
  ];
  if (muskSpent) lines.push(`<p class="hp-chat-note">Использован «Звериный мускус» (+3 к выслеживанию).</p>`);
  if (monsterTwist) {
    const links = tCfg.monsters.map(m => `@UUID[${m.uuid}]{${m.name}}`).join(", ");
    lines.push(`<div class="hp-chat-twist"><b><i class="fa-solid fa-skull"></i> «Чудовищный» поворот (1d10 = 1)!</b><br>Вы случайно забрели на территорию хищника (${esc(tCfg.label)}): ${links}.</div>`);
    playSound("monster-roar");
  } else {
    lines.push(`<p class="hp-chat-twist-ok">Риск дикой природы (1d10): <b>${twistRoll.total}</b> — без чудовищ.</p>`);
  }

  const card = await postCard(actor, `${mode === "fish" ? "Рыбалка" : "Охота"} · Фаза 1: Выслеживание`, lines.join(""), {
    subtitle: `${tCfg.label} · ${lCfg.label.replace(/\s*\([^)]*\)/, "")}`,
    icon: mode === "fish" ? "fa-solid fa-fish-fins" : "fa-solid fa-paw",
    cls: monsterTwist ? "hp-card is-twist" : "hp-card",
    rolls: [...(check.rolls ?? []), twistRoll],
    flags: { [SYS]: { hunting: { phase: 1, mode, terrain, success: !!check.success, monsterTwist, twistTotal: twistRoll.total, muskSpent } } },
    messageMode: defaultMessageMode()
  });

  return { check, twistRoll, monsterTwist, monsters: tCfg.monsters, muskSpent, card, dc: effectiveDc };
}

/* ----------------------------- Фаза 2: Добывание ----------------------------- */

/**
 * Фаза 2: Добывание цели.
 * Охота — archery / crossbow против Защиты цели; рыбалка — physique / athletics против СЛ 12 (или 9 с Прикормкой).
 */
export async function rollEngagementPhase(actor, {
  mode = "hunt", prey = "medium", skill = null, difficulty = null, dc = null, useChum = false, mod = 0
} = {}) {
  if (!hpEnabled()) return refuse("Правило «Путь охотника» выключено в настройках мира.");
  if (!actor?.isOwner) return refuse("Проверку выполняет владелец персонажа или ведущий.");
  const pCfg = HUNT_PREY_TIERS[prey] ?? HUNT_PREY_TIERS.medium;
  const skillKey = mode === "fish"
    ? (skill === "athletics" ? "athletics" : "physique")
    : (skill === "crossbow" ? "crossbow" : "archery");

  const allowEdit = canEditHuntDc();
  const preset = huntPreset(allowEdit ? difficulty : null);
  const autoDc = huntEngageDc({ mode, prey, presetKey: preset.key });
  let baseDc = (allowEdit ? clampPositiveDc(dc) : null) ?? autoDc;
  let chumSpent = false;
  if (mode === "fish" && useChum) {
    const chum = findBait(actor, "Прикормка");
    if (chum) {
      await spendOne(chum);
      chumSpent = true;
      baseDc = Math.max(1, baseDc - HUNT_CONSTANTS.chumDcReduction);
    }
  }
  const extra = mod ? [{ label: "Модификатор", value: Number(mod) }] : [];
  const check = await performCheck({
    actor, title: `${mode === "fish" ? "Рыбалка" : "Охота"}: Добывание`,
    subtitle: `СЛ ${baseDc}`,
    parts: buildSkillParts(actor, skillKey, { extra }), dc: baseDc, toChat: false
  });

  const lines = [
    `<p><b>${esc(SKILLS[skillKey].label)}</b>: <b>${check.total}</b> против СЛ <b>${baseDc}</b> — ${check.success
      ? (mode === "fish" ? "<b>успех!</b> Улов вытащен на берег." : "<b>успех!</b> Добыча подстрелена.")
      : (mode === "fish" ? "провал — рыба сорвалась со снасти." : "провал — дичь скрылась.")}</p>`
  ];
  if (chumSpent) lines.push(`<p class="hp-chat-note">Использована «Прикормка» (СЛ рыбалки снижена на ${HUNT_CONSTANTS.chumDcReduction}).</p>`);
  if (mode === "hunt") lines.push(`<p class="hp-chat-note">${esc(pCfg.ammoHint)}</p>`);

  const card = await postCard(actor, `${mode === "fish" ? "Рыбалка" : "Охота"} · Фаза 2: Добывание`, lines.join(""), {
    subtitle: mode === "fish" ? "Вываживание улова" : pCfg.label,
    icon: mode === "fish" ? "fa-solid fa-anchor" : "fa-solid fa-crosshairs",
    cls: "hp-card",
    rolls: check.rolls ?? [],
    flags: { [SYS]: { hunting: { phase: 2, mode, prey, success: !!check.success, dc: baseDc, chumSpent } } },
    messageMode: defaultMessageMode()
  });

  return { check, dc: baseDc, chumSpent, card };
}

/* ------------------------ Фаза 3: Разделка и Таблица добычи ------------------------ */

/**
 * Фаза 3: Разделка туши (Первая помощь / Изготовление) и автоматический бросок 1d10 по Таблице добычи.
 */
export async function rollHarvestPhase(actor, {
  mode = "hunt", prey = "medium", skill = "firstAid", difficulty = null, dc = null, mod = 0,
  forceLootRoll = null
} = {}) {
  if (!hpEnabled()) return refuse("Правило «Путь охотника» выключено в настройках мира.");
  if (!actor?.isOwner) return refuse("Проверку выполняет владелец персонажа или ведущий.");
  const pCfg = HUNT_PREY_TIERS[prey] ?? HUNT_PREY_TIERS.medium;
  const skillKey = skill === "crafting" ? "crafting" : "firstAid";
  const allowEdit = canEditHuntDc();
  const preset = huntPreset(allowEdit ? difficulty : null);
  const autoDc = huntHarvestDc({ mode, prey, presetKey: preset.key });
  const effectiveDc = (allowEdit ? clampPositiveDc(dc) : null) ?? autoDc;
  const extra = mod ? [{ label: "Модификатор", value: Number(mod) }] : [];

  const check = await performCheck({
    actor, title: `${mode === "fish" ? "Рыбалка" : "Охота"}: Разделка`,
    subtitle: `СЛ ${effectiveDc}`,
    parts: buildSkillParts(actor, skillKey, { extra }), dc: effectiveDc, toChat: false
  });

  const rolls = [...(check.rolls ?? [])];
  let lootTier = null;
  let lootRollTotal = null;
  const loot = [];

  if (check.success) {
    const lr = forceLootRoll !== null
      ? await new Roll(String(forceLootRoll)).evaluate()
      : await new Roll("1d10").evaluate();
    rolls.push(lr);
    lootRollTotal = lr.total;
    lootTier = huntLootForRoll(lr.total);

    let meatQty = Number(lootTier.meat);
    if (!Number.isFinite(meatQty)) {
      const mr = await new Roll(lootTier.meat).evaluate();
      rolls.push(mr);
      meatQty = Math.max(1, mr.total);
    }
    loot.push({ name: "Сырое мясо", type: "gear", quantity: meatQty });
    if (lootTier.hide > 0 && mode === "hunt") {
      loot.push({ name: "Шкура", type: "component", quantity: lootTier.hide });
    }
    if (lootTier.fat > 0 && mode === "hunt") {
      loot.push({ name: pCfg.fat || "Собачье сало", type: "component", quantity: lootTier.fat });
    }
    if (lootTier.trophy > 0) {
      loot.push({ name: "Охотничий трофей", type: "gear", quantity: lootTier.trophy });
    }
  }

  const lines = [
    `<p><b>${esc(SKILLS[skillKey].label)}</b>: <b>${check.total}</b> против СЛ <b>${effectiveDc}</b> — ${check.success ? "<b>успех!</b>" : "провал — добыча испорчена при разделке."}</p>`
  ];
  let huntButtons = "";
  if (check.success && lootTier) {
    const summary = loot.map(x => `<b>${esc(x.name)}</b> ×${x.quantity}`).join(", ");
    lines.push(`<p>Таблица добычи (1d10 = <b>${lootRollTotal}</b>): <b>${esc(lootTier.label)}</b>.</p>`);
    lines.push(`<p class="hp-chat-loot">${summary}</p>`);
    lines.push(`<p class="hp-chat-note">Пока персонаж носит «Сырое мясо» (1 кг/ед.), действует штраф «Запах крови»: <b>−2 к Скрытности</b>.</p>`);
    huntButtons = `<button type="button" data-vedmak="huntClaimLoot" data-actor="${esc(actor.uuid)}"><i class="fa-solid fa-box-open"></i> Добавить добычу в инвентарь</button>`;
  }

  const card = await postCard(actor, `${mode === "fish" ? "Рыбалка" : "Охота"} · Фаза 3: Разделка`, lines.join(""), {
    subtitle: lootTier ? lootTier.label : "Разделка добычи",
    icon: "fa-solid fa-drumstick-bite",
    cls: "hp-card",
    buttons: huntButtons,
    rolls,
    flags: {
      [SYS]: {
        hunting: {
          phase: 3, mode, prey, success: !!check.success, dc: effectiveDc,
          lootRoll: lootRollTotal, tier: lootTier?.key ?? "", loot, claimed: false, actorUuid: actor.uuid
        }
      }
    },
    messageMode: defaultMessageMode()
  });

  return { check, lootTier, lootRollTotal, loot, card, dc: effectiveDc };
}

/** Выдать добычу вылазки персонажу из компендиумов vedmak. */
export async function claimHuntLoot(actor, lootEntries = []) {
  if (!actor?.isOwner) return refuse("Добычу забирает владелец персонажа или ведущий.");
  if (!Array.isArray(lootEntries) || !lootEntries.length) return [];
  const batch = [];
  for (const row of lootEntries) {
    const qty = Math.max(1, Number(row.quantity) || 1);
    const data = await findItemData(row.name, row.type || null);
    if (hpNorm(row.name) === "сырое мясо" && data.system) data.system.weight = 1;
    batch.push({ data, quantity: qty });
  }
  await giveItems(actor, batch);
  playSound("ui-coin");
  const text = lootEntries.map(x => `${x.name} ×${x.quantity}`).join(", ");
  ui.notifications?.info?.(`${actor.name}: получена добыча — ${text}.`);
  return lootEntries;
}

const claimingMsgs = new Set();

/** Единая защищённая выдача добычи (для карточки чата и окна HuntingApp). */
async function performLockedClaim({ actor, loot, message = null, app = null, button = null }) {
  if (!loot?.length) return false;
  if (message?.flags?.[SYS]?.hunting?.claimed || app?.huntState?.claimed) {
    ui.notifications?.info?.("Добыча с этой карточки уже добавлена в инвентарь.");
    if (app && !app.huntState.claimed && message?.flags?.[SYS]?.hunting?.claimed) {
      app.huntState.claimed = true;
      app.render();
    }
    return false;
  }
  if (!actor?.isOwner) {
    refuse("Добычу может забрать владелец персонажа или ведущий.");
    return false;
  }

  const lockId = message?.id ?? (app ? `app:${actor?.id ?? ""}:${app.huntState?.phase3?.cardId ?? "local"}` : null);
  if (lockId && claimingMsgs.has(lockId)) return false;
  if (lockId) claimingMsgs.add(lockId);
  try {
    if (message) {
      if (game.user.isGM || game.users.activeGM) {
        // Сначала атомарно забираем серверную пометку claimed на activeGM (lockKey по messageId) — исключает дюп
        const claimed = await asGM("huntMarkClaimed", { messageId: message.id });
        if (!claimed?.ok) {
          if (claimed?.alreadyClaimed || message.flags?.[SYS]?.hunting?.claimed) {
            ui.notifications?.info?.("Добыча с этой карточки уже добавлена в инвентарь.");
            if (app && !app.huntState.claimed) { app.huntState.claimed = true; app.render(); }
          }
          return false;
        }
      } else if (message.isOwner) {
        if (message.flags?.[SYS]?.hunting?.claimed) {
          ui.notifications?.info?.("Добыча с этой карточки уже добавлена в инвентарь.");
          return false;
        }
        await message.setFlag(SYS, "hunting.claimed", true);
      } else {
        refuse("Для получения добычи с этой карточки нужен ведущий в игре.");
        return false;
      }
    } else if (app) {
      app.huntState.claimed = true;
    }

    await claimHuntLoot(actor, loot);
    const openApp = app ?? foundry.applications.instances.get("vedmak-hunting");
    if (openApp && (!message || openApp.huntState.phase3?.cardId === message.id)) {
      openApp.huntState.claimed = true;
      openApp.render();
    }
    if (button) {
      button.disabled = true;
      button.innerHTML = '<i class="fa-solid fa-check"></i> Добавлено в инвентарь';
    }
    return true;
  } finally {
    if (lockId) claimingMsgs.delete(lockId);
  }
}

export async function handleHuntMarkClaimed({ messageId }, userId) {
  const msg = game.messages.get(messageId) ?? await findRecentMessage(m => m.id === messageId);
  const h = msg?.flags?.[SYS]?.hunting;
  if (!h || h.claimed) return { ok: false, alreadyClaimed: Boolean(h?.claimed) };
  const actor = resolveActor(h.actorUuid);
  if (!game.users.get(userId)?.isGM && !userOwnsAny(userId, actor)) return { ok: false };
  await msg.setFlag(SYS, "hunting.claimed", true);
  return { ok: true };
}

export async function handleHuntClaimLoot(message, button) {
  const h = message.flags?.[SYS]?.hunting;
  if (!h?.loot?.length) return;
  const actor = resolveActor(h.actorUuid) ?? resolveActor(button?.dataset.actor);
  await performLockedClaim({ actor, loot: h.loot, message, button });
}

/* ------------------------ Приложение «Охота и рыбалка» ------------------------ */

/** Подобрать актёра для окна «Охота и рыбалка». */
function defaultHunter(explicit = null) {
  if (explicit) return explicit;
  const controlled = canvas?.tokens?.controlled?.find(t => t.actor?.type === "character" && t.actor.isOwner)?.actor;
  if (controlled) return controlled;
  if (game.user?.character?.isOwner) return game.user.character;
  return partyActors().find(a => a.isOwner) ?? game.actors.find(a => a.type === "character" && a.isOwner) ?? null;
}

export class HuntingApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-hunting",
    classes: ["vedmak", "vedmak-dialog", "hunting-app"],
    window: { title: "Охота и рыбалка — «Путь охотника»", icon: "fa-solid fa-compass", resizable: true },
    position: { width: 700, height: "auto" },
    actions: {
      setMode: HuntingApp.#onSetMode,
      rollPhase1: HuntingApp.#onRollPhase1,
      rollPhase2: HuntingApp.#onRollPhase2,
      rollPhase3: HuntingApp.#onRollPhase3,
      claimLoot: HuntingApp.#onClaimLoot,
      openMonster: HuntingApp.#onOpenMonster,
      resetRun: HuntingApp.#onResetRun
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/hunting.hbs" }
  };

  /** Открыть окно «Пути охотника» (принимает либо `{ terrain, mode, placeName, realmName, actor }`, либо `(actor, opts)`). */
  static open(actorOrOpts = {}, opts = {}) {
    return openHuntingDialog(actorOrOpts, opts);
  }

  constructor(options = {}) {
    super(options);
    this.actorId = options.actor?.id ?? defaultHunter()?.id ?? "";
    const mode = options.mode === "fish" ? "fish" : "hunt";
    const initTerrain = options.terrain && HUNT_TERRAINS[options.terrain]
      ? options.terrain
      : (mode === "fish" ? "water" : defaultHuntTerrain());
    const initLighting = options.lighting && HUNT_LIGHTING[options.lighting]
      ? options.lighting
      : defaultHuntLighting();
    this.huntState = {
      mode,
      terrain: initTerrain,
      lighting: initLighting,
      placeName: String(options.placeName ?? "").trim(),
      realmName: String(options.realmName ?? "").trim(),
      prey: "medium",
      difficulty: huntOptions().defaultPreset,
      trackSkill: "wilderness",
      engageSkill: mode === "fish" ? "physique" : "archery",
      harvestSkill: "firstAid",
      trackDc: null,
      engageDc: null,
      harvestDc: null,
      useBait: false,
      mod: 0,
      phase1: null,
      phase2: null,
      phase3: null,
      claimed: false
    };
  }

  get title() {
    const base = super.title || "Охота и рыбалка — «Путь охотника»";
    const p = String(this.huntState?.placeName ?? "").trim();
    const r = String(this.huntState?.realmName ?? "").trim();
    const loc = p && r && p.toLowerCase() !== r.toLowerCase() ? `${p} · ${r}` : (p || r);
    return loc ? `${base} (${loc})` : base;
  }

  get actor() {
    return game.actors.get(this.actorId) ?? defaultHunter();
  }

  async _prepareContext() {
    const actor = this.actor;
    const actors = game.actors
      .filter(a => a.type === "character" && a.isOwner)
      .sort((a, b) => compareRu(a.name, b.name))
      .map(a => ({ id: a.id, name: a.name, selected: a.id === actor?.id }));
    if (actor && !actors.some(a => a.id === actor.id)) {
      actors.unshift({ id: actor.id, name: actor.name, selected: true });
    }

    const st = this.huntState;
    const isFish = st.mode === "fish";
    const opts = huntOptions();
    const canEditDc = canEditHuntDc();
    if (!canEditDc || !opts.presets.some(p => p.key === st.difficulty)) {
      st.difficulty = opts.defaultPreset;
    }
    const preset = huntPreset(st.difficulty);
    const tCfg = HUNT_TERRAINS[st.terrain] ?? HUNT_TERRAINS.forest;
    const lCfg = HUNT_LIGHTING[st.lighting] ?? HUNT_LIGHTING.day;
    const pCfg = HUNT_PREY_TIERS[st.prey] ?? HUNT_PREY_TIERS.medium;

    const baitName = isFish ? "Прикормка" : "Звериный мускус";
    const baitItem = actor ? findBait(actor, baitName) : null;
    const baitQty = Number(baitItem?.system?.quantity ?? 0);
    const muskBlocked = !isFish && st.trackSkill === "awareness";
    if (!baitQty || muskBlocked) st.useBait = false;

    const skillBase = k => actor?.system?.skills?.[k]?.base ?? 0;
    const autoTrackDc = huntTerrainDc(st.terrain, preset.key);
    const autoEngageDc = huntEngageDc({ mode: st.mode, prey: st.prey, presetKey: preset.key });
    const autoHarvestDc = huntHarvestDc({ mode: st.mode, prey: st.prey, presetKey: preset.key });
    const trackDc = (canEditDc ? st.trackDc : null) ?? autoTrackDc;
    const engageDc = (canEditDc ? st.engageDc : null) ?? autoEngageDc;
    const harvestDc = (canEditDc ? st.harvestDc : null) ?? autoHarvestDc;

    return {
      actor,
      actors,
      isFish,
      st,
      canEditDc,
      difficulties: opts.presets.map(p => ({
        key: p.key,
        label: p.mod === 0 ? p.label : `${p.label} (${p.mod > 0 ? `+${p.mod}` : p.mod})`,
        selected: p.key === preset.key
      })),
      scentOfBlood: actor ? hasRawMeat(actor) : false,
      terrains: Object.entries(HUNT_TERRAINS).map(([k, v]) => ({ key: k, label: `${v.label} (СЛ ${huntTerrainDc(k, preset.key)})`, selected: k === st.terrain })),
      terrainHint: tCfg.hint,
      lightings: Object.entries(HUNT_LIGHTING).map(([k, v]) => ({ key: k, label: v.label, selected: k === st.lighting })),
      lightingMod: lCfg.mod,
      preyTiers: Object.entries(HUNT_PREY_TIERS).map(([k, v]) => ({ key: k, label: `${v.label} (СЛ ${huntEngageDc({ mode: "hunt", prey: k, presetKey: preset.key })})`, selected: k === st.prey })),
      ammoHint: pCfg.ammoHint,
      baitName,
      baitQty,
      baitEffect: isFish
        ? "−3 к СЛ добывания (рыбалка)"
        : (muskBlocked ? "+3 к Выживанию (не действует на Внимание)" : "+3 к Выживанию (выслеживание)"),
      trackSkills: [
        { key: "wilderness", label: `Выживание (${skillBase("wilderness")})`, selected: st.trackSkill === "wilderness" },
        { key: "awareness", label: `Внимание (${skillBase("awareness")})`, selected: st.trackSkill === "awareness" }
      ],
      engageSkills: isFish
        ? [
            { key: "physique", label: `Сила (${skillBase("physique")})`, selected: st.engageSkill === "physique" },
            { key: "athletics", label: `Атлетика (${skillBase("athletics")})`, selected: st.engageSkill === "athletics" }
          ]
        : [
            { key: "archery", label: `Стрельба из лука (${skillBase("archery")})`, selected: st.engageSkill === "archery" },
            { key: "crossbow", label: `Арбалет (${skillBase("crossbow")})`, selected: st.engageSkill === "crossbow" }
          ],
      harvestSkills: [
        { key: "firstAid", label: `Первая помощь (${skillBase("firstAid")})`, selected: st.harvestSkill === "firstAid" },
        { key: "crafting", label: `Изготовление (${skillBase("crafting")})`, selected: st.harvestSkill === "crafting" }
      ],
      trackDc,
      engageDc,
      harvestDc,
      canClaim: !!st.phase3?.loot?.length && !st.claimed
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    const titleEl = root?.querySelector(".window-title");
    if (titleEl) titleEl.textContent = this.title;
    const baitEl = root.querySelector("input[name='useBait']");
    if (baitEl && this.huntState.mode === "hunt" && this.huntState.trackSkill === "awareness") {
      baitEl.disabled = true;
      baitEl.checked = false;
      baitEl.closest(".hp-bait-row")?.classList.add("is-empty");
    }
    root.querySelector("select[name='actorId']")?.addEventListener("change", ev => {
      this.actorId = ev.currentTarget.value;
      this.huntState.phase1 = null;
      this.huntState.phase2 = null;
      this.huntState.phase3 = null;
      this.huntState.claimed = false;
      this.huntState.useBait = false;
      this.render();
    });
    root.querySelector("select[name='difficulty']")?.addEventListener("change", ev => {
      if (!canEditHuntDc()) return;
      this.huntState.difficulty = ev.currentTarget.value;
      this.huntState.trackDc = null;
      this.huntState.engageDc = null;
      this.huntState.harvestDc = null;
      this.render();
    });
    root.querySelector("select[name='terrain']")?.addEventListener("change", ev => {
      this.huntState.terrain = ev.currentTarget.value;
      this.huntState.trackDc = null;
      this.render();
    });
    root.querySelector("select[name='lighting']")?.addEventListener("change", ev => {
      this.huntState.lighting = ev.currentTarget.value;
      this.render();
    });
    root.querySelector("select[name='prey']")?.addEventListener("change", ev => {
      this.huntState.prey = ev.currentTarget.value;
      this.huntState.engageDc = null;
      this.huntState.harvestDc = null;
      this.render();
    });
    root.querySelector("select[name='trackSkill']")?.addEventListener("change", ev => {
      this.huntState.trackSkill = ev.currentTarget.value;
      if (this.huntState.mode === "hunt" && this.huntState.trackSkill === "awareness") this.huntState.useBait = false;
      this.render();
    });
    root.querySelector("select[name='engageSkill']")?.addEventListener("change", ev => { this.huntState.engageSkill = ev.currentTarget.value; });
    root.querySelector("select[name='harvestSkill']")?.addEventListener("change", ev => { this.huntState.harvestSkill = ev.currentTarget.value; });
    const setDc = (field, el) => {
      const v = clampPositiveDc(el.value);
      this.huntState[field] = v;
      if (v === null) this.render();
      else el.value = String(v);
    };
    root.querySelector("input[name='trackDc']")?.addEventListener("change", ev => setDc("trackDc", ev.currentTarget));
    root.querySelector("input[name='engageDc']")?.addEventListener("change", ev => setDc("engageDc", ev.currentTarget));
    root.querySelector("input[name='harvestDc']")?.addEventListener("change", ev => setDc("harvestDc", ev.currentTarget));
    root.querySelector("input[name='useBait']")?.addEventListener("change", ev => { this.huntState.useBait = !!ev.currentTarget.checked; });
    root.querySelector("input[name='mod']")?.addEventListener("change", ev => { this.huntState.mod = Number(ev.currentTarget.value) || 0; });
  }

  _applyMode(next) {
    const mode = next === "fish" ? "fish" : "hunt";
    if (this.huntState.mode === mode) return;
    this.huntState.mode = mode;
    this.huntState.terrain = mode === "fish" ? "water" : defaultHuntTerrain();
    this.huntState.engageSkill = mode === "fish" ? "physique" : "archery";
    this.huntState.trackDc = null;
    this.huntState.engageDc = null;
    this.huntState.harvestDc = null;
    this.huntState.useBait = false;
  }

  static #onSetMode(_ev, btn) {
    const next = btn.dataset.mode === "fish" ? "fish" : "hunt";
    if (this.huntState.mode === next) return;
    this._applyMode(next);
    this.render();
  }

  static async #onRollPhase1() {
    const actor = this.actor;
    if (!actor) return refuse("Нет доступного персонажа для вылазки.");
    const res = await rollTrackingPhase(actor, {
      mode: this.huntState.mode, terrain: this.huntState.terrain, lighting: this.huntState.lighting,
      skill: this.huntState.trackSkill, difficulty: this.huntState.difficulty, dc: this.huntState.trackDc,
      useMusk: this.huntState.mode === "hunt" && this.huntState.useBait, mod: this.huntState.mod
    });
    if (!res) return;
    this.huntState.phase1 = {
      total: res.check.total, dc: res.dc, success: !!res.check.success,
      twistTotal: res.twistRoll.total, monsterTwist: res.monsterTwist, monsters: res.monsters
    };
    if (res.muskSpent) this.huntState.useBait = false;
    this.render();
  }

  static async #onRollPhase2() {
    const actor = this.actor;
    if (!actor) return refuse("Нет доступного персонажа для вылазки.");
    const res = await rollEngagementPhase(actor, {
      mode: this.huntState.mode, prey: this.huntState.prey, skill: this.huntState.engageSkill,
      difficulty: this.huntState.difficulty, dc: this.huntState.engageDc, useChum: this.huntState.mode === "fish" && this.huntState.useBait, mod: this.huntState.mod
    });
    if (!res) return;
    this.huntState.phase2 = { total: res.check.total, dc: res.dc, success: !!res.check.success, chumSpent: res.chumSpent };
    if (res.chumSpent) this.huntState.useBait = false;
    this.render();
  }

  static async #onRollPhase3() {
    const actor = this.actor;
    if (!actor) return refuse("Нет доступного персонажа для вылазки.");
    const res = await rollHarvestPhase(actor, {
      mode: this.huntState.mode, prey: this.huntState.prey, skill: this.huntState.harvestSkill,
      difficulty: this.huntState.difficulty, dc: this.huntState.harvestDc, mod: this.huntState.mod
    });
    if (!res) return;
    this.huntState.phase3 = {
      total: res.check.total, dc: res.dc,
      success: !!res.check.success, lootRoll: res.lootRollTotal,
      tierLabel: res.lootTier?.label ?? "", loot: res.loot,
      cardId: res.card?.id ?? null
    };
    this.huntState.claimed = false;
    this.render();
  }

  static async #onClaimLoot() {
    const actor = this.actor;
    const p3 = this.huntState.phase3;
    if (!actor || !p3?.loot?.length || this.huntState.claimed) return;
    const msg = p3.cardId ? game.messages.get(p3.cardId) : null;
    await performLockedClaim({ actor, loot: p3.loot, message: msg, app: this });
  }

  static async #onOpenMonster(_ev, btn) {
    const doc = await fromUuid(btn.dataset.uuid);
    doc?.sheet?.render(true);
  }

  static #onResetRun() {
    this.huntState.phase1 = null;
    this.huntState.phase2 = null;
    this.huntState.phase3 = null;
    this.huntState.claimed = false;
    this.render();
  }
}

function normalizeHuntingOpenArgs(actorOrOpts = null, opts = {}) {
  const isActor = Boolean(
    actorOrOpts
    && typeof actorOrOpts === "object"
    && (actorOrOpts.documentName === "Actor" || actorOrOpts.type === "character")
  );
  if (isActor) {
    return { actor: actorOrOpts, opts: opts && typeof opts === "object" ? opts : {} };
  }
  const merged = (actorOrOpts && typeof actorOrOpts === "object")
    ? { ...actorOrOpts, ...(opts && typeof opts === "object" ? opts : {}) }
    : (opts && typeof opts === "object" ? opts : {});
  const rawActor = merged.actor ?? merged.actorUuid ?? merged.actorId ?? null;
  const resolvedActor = rawActor
    ? (typeof rawActor === "string"
        ? (rawActor.includes(".") ? resolveActor(rawActor) : (game.actors?.get(rawActor) ?? resolveActor(rawActor)))
        : rawActor)
    : null;
  return { actor: resolvedActor?.type === "character" ? resolvedActor : null, opts: merged };
}

/** Открыть окно «Охота и рыбалка» (только при включённом хоумруле huntersPath). */
export function openHuntingDialog(actorOrOpts = null, rawOpts = {}) {
  if (!hpEnabled()) return refuse("Правило «Путь охотника» выключено в настройках мира.");
  const { actor, opts } = normalizeHuntingOpenArgs(actorOrOpts, rawOpts);
  const existing = foundry.applications.instances.get("vedmak-hunting");
  if (existing) {
    if (actor && existing.actorId !== actor.id) {
      existing.actorId = actor.id;
      existing.huntState.phase1 = null;
      existing.huntState.phase2 = null;
      existing.huntState.phase3 = null;
      existing.huntState.claimed = false;
      existing.huntState.useBait = false;
    }
    if (opts?.mode === "fish" || opts?.mode === "hunt") existing._applyMode(opts.mode);
    if (opts?.terrain && HUNT_TERRAINS[opts.terrain]) {
      existing.huntState.terrain = opts.terrain;
      existing.huntState.trackDc = null;
    }
    if (opts?.lighting && HUNT_LIGHTING[opts.lighting]) {
      existing.huntState.lighting = opts.lighting;
    }
    if (opts?.placeName !== undefined || opts?.realmName !== undefined) {
      existing.huntState.placeName = String(opts.placeName ?? "").trim();
      existing.huntState.realmName = String(opts.realmName ?? "").trim();
    }
    existing.render({ force: true });
    return existing;
  }
  const app = new HuntingApp({ ...opts, actor });
  app.render({ force: true });
  return app;
}
