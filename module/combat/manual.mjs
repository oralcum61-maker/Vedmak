// Урон без атаки (падение, бомба, ловушка, огонь) и отдых/лечение (стр. 154, 165, 171, 173–174).

import { LOCATIONS_HUMANOID, HEALING_DAYS, locationsForActor } from "../config/combat.mjs";
import { bindDialog, commonFields } from "../dice/dialog-ui.mjs";
import { renderTemplate, ringHtml, esc } from "../util.mjs";
import { postCard, rollFormula, asGM, registerGMHandler, resolveActor, userOwnsAny, doneKey } from "./common.mjs";
import { findRecentMessage } from "../core/sockets.mjs";
import { applyDamageToActor, serialByActor } from "./damage.mjs";
import { armorForLocation, snapshotArmorSp, diffArmorSp, undoArmorWear } from "./damage/armor.mjs";
import { isIncorporeal, withDeferredFlight, flightAfterDamage } from "./monster-traits.mjs";
import { prostheticFireResistReason, isFireAttack } from "./prosthetics.mjs";
import { VAMPIRE_RACE } from "../config/lifepath-const.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { STATUS_EFFECTS } from "./statuses.mjs";
import { registerCombatHook } from "./combat-hooks.mjs";
import { ctOpt } from "../config/combat-techniques.mjs";
import { AIM_MAX, aimBonus, clearAim, aimMaxFor, hunterAimInfo } from "./aim.mjs";
import { healRate } from "./tree-abilities-core.mjs";
import { hasFreeRun } from "../crafting/alchemy-triggers.mjs";
export { AIM_MAX, aimBonus, clearAim, aimMaxFor, hunterAimInfo };

export const DAMAGE_STATUSES = ["burning", "poisoned", "bleeding", "frozen", "disoriented", "blind", "prone", "suffocating", "nauseated", "intoxicated", "hallucinating", "frightened"];
const LEGS = ["rightLeg", "leftLeg"];
const MONSTER_LOC_FALLBACK = { rightArm: "rightLimb", rightLeg: "rightLimb", leftArm: "leftLimb", leftLeg: "leftLimb" };
const PHYS_TYPES = ["slashing", "piercing", "bludgeoning"];
const MANUAL_UNDO_BTN = `<button type="button" class="vd-gm-only vd-undo-btn" data-vedmak="undoManualDamage" data-tooltip="Откатить ручной урон, износ брони и эффекты (ведущий)"><i class="fa-solid fa-rotate-left" aria-hidden="true"></i> Откатить</button>`;

function injectManualUndoButton(html) {
  if (!html || html.includes('data-vedmak="undoManualDamage"')) return html;
  if (html.includes('<div class="card-buttons">')) {
    return html.replace(/(<div class="card-buttons">[\s\S]*?)(<\/div>)/, `$1\n    ${MANUAL_UNDO_BTN}\n  $2`);
  }
  return html.replace(/<\/div>\s*$/, `  <div class="card-buttons">\n    ${MANUAL_UNDO_BTN}\n  </div>\n</div>`);
}

/**
 * Нанести урон актёрам без броска атаки.
 * @param {Actor[]} actors
 * @param {object} [preset] — начальные значения окна: formula, reason, damageType, where, status, statusChance,
 *   statusRounds, ignoreArmor, nonLethal (бомбы и ловушки подставляют свои)
 */
export async function manualDamage(actors, preset = {}) {
  actors = actors.filter(Boolean);
  if (!actors.length) return ui.notifications.warn("Выберите, кому нанести урон.");
  const firstTable = locationsForActor(actors[0]);
  const firstSig = Object.keys(firstTable).join(",");
  const dialogLocations = actors.every(a => Object.keys(locationsForActor(a)).join(",") === firstSig)
    ? firstTable
    : LOCATIONS_HUMANOID;
  const content = await renderTemplate("systems/vedmak/templates/dialog/manual-damage.hbs", {
    preset: { formula: "2d6", reason: "", damageType: "bludgeoning", where: "torso", status: "", statusChance: 100,
      statusRounds: "", ignoreArmor: false, nonLethal: false, ...preset },
    names: actors.map(a => a.name).join(", "),
    head: {
      title: "Урон без атаки", noBase: true,
      subtitle: `Кому: ${actors.map(a => a.name).join(", ")}`
    },
    damageTypes: CONFIG.VEDMAK.DAMAGE_TYPES,
    locations: dialogLocations,
    statuses: STATUS_EFFECTS.filter(s => DAMAGE_STATUSES.includes(s.id)),
    ...commonFields()
  });
  const cfg = await foundry.applications.api.DialogV2.wait({
    window: { title: "Урон без атаки" },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "damage-dialog"],
    position: { width: 520 },
    content,
    buttons: [{
      action: "apply", label: "Нанести", default: true,
      callback: (event, button) => {
        const f = button.form.elements;
        return {
          formula: f.formula.value.trim(), reason: f.reason.value.trim(), damageType: f.damageType.value,
          where: f.where.value, ignoreArmor: f.ignoreArmor.checked, nonLethal: f.nonLethal.checked,
          status: f.status.value, statusChance: Math.max(0, Math.min(100, Number(f.statusChance.value) || 100)),
          statusRounds: f.statusRounds.value.trim(), messageMode: f.messageMode?.value || "public"
        };
      }
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (!cfg || cfg === "cancel" || (!cfg.formula && !cfg.status)) return null;

  // Один бросок на всех: бомба или ловушка бьёт всех в зоне одинаково
  const { roll, total } = await rollFormula(cfg.formula);
  const results = [];
  const applies = [];
  for (const actor of actors) {
    const data = await computeManual(actor, { ...cfg, total });
    results.push(data);
    applies.push({ uuid: actor.token?.uuid ?? actor.uuid, data });
  }
  // Параметры урона — во флаг карточки: по чужой цели ведущий пересчитает урон сам по ним, а не по запросу
  const params = { formula: cfg.formula, reason: cfg.reason, damageType: cfg.damageType, ignoreArmor: cfg.ignoreArmor, nonLethal: cfg.nonLethal };
  const per = Object.fromEntries(applies.map(a => [doneKey(a.uuid), { where: a.data.where, effects: a.data.effects }]));
  // Сначала карточка, потом применение: по карточке ведущий проверяет, что игрок вправе бить именно эти цели
  // (бомбу бросает игрок, а цели — чужие токены). Автор карточки — настоящий отправитель, от сервера Foundry
  const card = await postCard({
    template: "systems/vedmak/templates/chat/manual-damage.hbs",
    data: {
      ...cfg, total, results, statusLabel: CONFIG.statusEffects[cfg.status]?.name ?? "",
      mishapEnabled: !!ctOpt("mishapRoll"),
      mishapTarget: applies[0]?.uuid ?? ""
    },
    // «Себе» у игрока спрятало бы карточку и от ведущего, а он по ней проверяет запрос: игроку — «Ведущему»
    actor: null, rolls: roll ? [roll] : [], messageMode: !game.user.isGM && cfg.messageMode === "self" ? "gm" : cfg.messageMode,
    flags: { manualDamage: { total, targets: applies.map(a => a.uuid), params, per } }
  });
  if (!card) return null;
  let skippedForeign = false;
  for (const a of applies) {
    const targetActor = resolveActor(a.uuid);
    if (!game.user.isGM && !targetActor?.isOwner) {
      skippedForeign = true;
      continue;
    }
    await asGM("applyManualDamage", { ...a, messageId: card.id });
  }
  if (skippedForeign) ui.notifications?.info?.("Ручной урон по чужим актёрам применяет только ведущий.");
  return card;
}

/** Урон по одной или всем частям тела с бронёй, бесплотностью, анатомией, сопротивлениями и множителями. */
export async function computeManual(actor, { total, damageType, where, ignoreArmor, nonLethal, reason = "", status, statusChance = 100, statusRounds = "", presetEffects = null }) {
  const sys = actor.system;
  const d = sys.derived;
  const table = locationsForActor(actor);
  const noLegs = !!sys.lacksLegs;
  if (where && where !== "all" && where !== "roll" && !table[where]) {
    const mapped = MONSTER_LOC_FALLBACK[where];
    if (mapped && table[mapped]) where = mapped;
  }
  let keys;
  if (where === "all") {
    keys = Object.keys(table).filter(k => !(noLegs && LEGS.includes(k)));
  } else if (where === "roll" || !table[where]) {
    let picked = "torso";
    for (let i = 0; i < 20; i++) {
      const r = Math.ceil(Math.random() * 10);
      let k = Object.entries(table).find(([, l]) => l.roll?.[0] > 0 && r >= l.roll[0] && r <= l.roll[1])?.[0];
      if (!k || (noLegs && LEGS.includes(k))) continue;
      if (k === "tail" && table.wing && Math.random() < 0.5) k = "wing";
      picked = k;
      break;
    }
    keys = [picked];
  } else keys = [where];

  const isLight = damageType === "light";
  const isPhys = isLight || PHYS_TYPES.includes(damageType);
  const ghost = isPhys && isIncorporeal(actor);
  const immune = !!sys.immunities?.includes?.(damageType);
  const susceptible = !!sys.susceptibilities?.includes?.(damageType);
  const tgtHasFlag = key => !!actor.effects?.some(e => e.active && e.flags?.vedmak?.[key]);
  const resistMatches = list => isLight ? PHYS_TYPES.some(t => list?.includes?.(t)) : !!list?.includes?.(damageType);
  const bear = actor.type === "character" ? d?.bearForm : null;
  const baseResisted = resistMatches(sys.resistances)
    || (tgtHasFlag("golemPhysResist") && isPhys)
    || (tgtHasFlag("elementalResist") && damageType === "elemental")
    || resistMatches(bear?.resist) || (!bear && resistMatches(d?.hideResist))
    || !!prostheticFireResistReason(actor, { attack: { label: reason }, damageType });
  // Высший вампир (homebrew v4): обычный огонь (горящее масло, бомбы, пожар) — вполсилы и не поджигает
  const vampFire = actor.type === "character" && actor.items.some(i => i.type === "race" && i.system?.key === VAMPIRE_RACE)
    && (status === "burning" || isFireAttack({ label: reason }, ""));

  const rows = [];
  const wear = [];
  let final = 0;
  // Куда пришёлся урон — для пересчёта ведущим той же части тела (applyManualDamage)
  const resolvedWhere = keys.length > 1 ? "all" : keys[0];
  for (const key of keys) {
    const loc = armorForLocation(d.armor, key);
    const sp = ignoreArmor ? 0 : loc.sp;
    const after = Math.max(0, total - sp);
    const resisted = baseResisted || vampFire || (!ignoreArmor && resistMatches(loc.resist));
    let mult = resisted ? 0.5 : 1;
    if (susceptible) mult *= 2;
    if (immune || ghost) mult = 0;
    const locMult = key === "head" ? Math.max(table[key].mult, d.headMult ?? 3) : table[key].mult;
    const value = Math.floor(after * mult * locMult);
    final += value;
    const isDupWing = key === "wing" && table.tail && !d.armor?.wing;
    if (!ghost && !immune && after > 0 && loc.sp > 0 && !ignoreArmor && !isDupWing) wear.push({ location: key, amount: 1 });
    rows.push({ label: table[key].label, sp, locMult, mult, value });
  }
  if (!ghost && !immune && final > 0 && tgtHasFlag("phoenixHalfDmgWounded") && sys.hp.value < d.woundThreshold) {
    final = Math.floor(final / 2);
  }

  let effects = [];
  if (Array.isArray(presetEffects)) effects = ghost ? [] : presetEffects;
  else if (status && !ghost && !(vampFire && status === "burning")) {
    const label = CONFIG.statusEffects[status]?.name ?? status;
    if (statusChance >= 100) effects.push({ success: true, status, label, rounds: statusRounds });
    else {
      const r = await new Roll("1d100").evaluate();
      effects.push({ success: r.total <= statusChance, status, rounds: statusRounds,
        label: `${label}: ${r.total} ${r.total <= statusChance ? "≤" : ">"} ${statusChance}%` });
    }
  }
  return { name: actor.name, rows, final, nonLethal, wear, effects, crit: null, stunSave: null, where: resolvedWhere };
}

/** Применения, которые идут прямо сейчас (по карточке и цели): второй такой же запрос не должен ударить ещё раз. */
const applyingManual = new Set();
export const MAX_PLAYER_MANUAL_DAMAGE = 500;

/** Применить рассчитанный ручной урон к одному актёру и записать снимок отката в карточку (только на клиенте ведущего). */
async function applyManualToActor(actor, uuid, data, card) {
  const hpBefore = actor.system.hp.value;
  const staBefore = actor.system.sta.value;
  const shieldBefore = actor.system.shield?.value ?? 0;
  const shieldEffectsBefore = actor.effects
    .filter(e => e.flags?.vedmak?.timed?.key === "shield" || e.flags?.vedmak?.maintain?.shield)
    .map(e => e.toObject());
  const adrenalineTempBefore = actor.type === "character" ? (actor.system.adrenaline?.tempHp ?? 0) : null;
  const deathPenaltyBefore = actor.system.deathSaves?.penalty ?? 0;
  const monsterArmorBefore = actor.type === "monster" ? (actor.system.armor ?? 0) : null;
  const armorBefore = snapshotArmorSp(actor);
  const effectIdsBefore = new Set(actor.effects.map(e => e.id));
  const wasDead = actor.statuses.has("dead");
  const wasDisoriented = actor.statuses.has("disoriented");
  const wasFallen = Boolean(actor.getFlag("vedmak", "fallen"));

  const report = await serialByActor(actor, () => withDeferredFlight(actor, () => applyDamageToActor(actor, data)));
  const dealt = Math.max(0, hpBefore - actor.system.hp.value);
  const targetTok = uuid ? fromUuidSync(uuid) : null;
  if (!report?.shieldAbsorbedAll) {
    await flightAfterDamage(actor, dealt, {
      ...(report?.forcedFlight ? { forced: true, reason: report.forcedFlight.reason } : {}),
      token: targetTok?.documentName === "Token" ? targetTok : null
    });
  }

  if (card) {
    const removedShieldEffects = shieldEffectsBefore
      .filter(e => !actor.effects.has(e._id))
      .map(({ _id, ...rest }) => rest);
    const undoEntry = {
      uuid,
      hp: hpBefore,
      sta: staBefore,
      shield: shieldBefore,
      removedShieldEffects,
      adrenalineTemp: adrenalineTempBefore,
      deathPenalty: deathPenaltyBefore,
      monsterArmor: monsterArmorBefore,
      armorDeltas: diffArmorSp(actor, armorBefore),
      createdEffectIds: actor.effects.filter(e => !effectIdsBefore.has(e.id)).map(e => e.id),
      wasDead,
      markedDead: !wasDead && actor.statuses.has("dead"),
      wasDisoriented,
      wasFallen
    };
    const patch = { [`flags.vedmak.manualDamage.undo.${doneKey(uuid)}`]: undoEntry };
    const nextContent = injectManualUndoButton(card.content);
    if (nextContent !== card.content) patch.content = nextContent;
    await card.update(patch);
  }
}

/**
 * Выполнить и применить пакет ручного урона на клиенте ведущего (используется проверенными GM-обработчиками
 * бомб, ловушек и воспламенения газа, чтобы игроки могли подрывать их по врагам без обхода защиты manualDamage).
 */
export async function executeManualDamageAsGM(actors, cfg) {
  actors = (actors ?? []).filter(Boolean);
  if (!actors.length || !game.user?.isGM) return null;
  if (!cfg || (!cfg.formula && !cfg.status)) return null;
  const { roll, total } = await rollFormula(cfg.formula);
  const results = [];
  const applies = [];
  for (const actor of actors) {
    const data = await computeManual(actor, { ...cfg, total });
    results.push(data);
    applies.push({ uuid: actor.token?.uuid ?? actor.uuid, actor, data });
  }
  const params = {
    formula: cfg.formula,
    reason: cfg.reason,
    damageType: cfg.damageType,
    ignoreArmor: !!cfg.ignoreArmor,
    nonLethal: !!cfg.nonLethal
  };
  const per = Object.fromEntries(applies.map(a => [doneKey(a.uuid), { where: a.data.where, effects: a.data.effects }]));
  const card = await postCard({
    template: "systems/vedmak/templates/chat/manual-damage.hbs",
    data: {
      ...cfg, total, results, statusLabel: CONFIG.statusEffects[cfg.status]?.name ?? "",
      mishapEnabled: !!ctOpt("mishapRoll"),
      mishapTarget: applies[0]?.uuid ?? ""
    },
    actor: null, rolls: roll ? [roll] : [], messageMode: cfg.messageMode || "public",
    flags: { manualDamage: { total, targets: applies.map(a => a.uuid), params, per } }
  });
  if (!card) return null;
  for (const a of applies) {
    await applyManualToActor(a.actor, a.uuid, a.data, card);
  }
  return card;
}

registerGMHandler("applyManualDamage", async ({ uuid, data, messageId }, userId) => {
  const actor = resolveActor(uuid);
  const user = game.users.get(userId);
  if (!actor || !user?.active || !data || typeof data !== "object") return;
  // Не-ГМ запрещено применять ручной урон к чужим актёрам — только к своим (или от ведущего)
  if (!userOwnsAny(userId, actor)) {
    return console.warn(`vedmak | отклонён урон без атаки по чужому актёру от ${user.name ?? userId}`);
  }
  const card = messageId
    ? (game.messages.get(messageId) ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 }))
    : null;
  let key = null;
  if (!user.isGM) {
    const flag = card?.flags?.vedmak?.manualDamage;
    key = `${messageId || "nocard"}|${actor.uuid}`;
    if (applyingManual.has(key)) return;
    if (card) {
      if (card.author?.id !== userId || !flag?.targets?.includes(uuid)
        || flag.applied?.[doneKey(uuid)] || flag.applied?.[doneKey(actor.uuid)]) {
        return console.warn(`vedmak | отклонён урон без атаки от ${user.name ?? userId}`);
      }
      const p = flag.params ?? {};
      const max = p.formula && Roll.validate(p.formula)
        ? (await new Roll(p.formula).evaluate({ maximize: true })).total
        : 0;
      const rollTotal = card.rolls?.[0]?.total;
      const total = Number.isFinite(rollTotal) ? rollTotal : (p.formula ? NaN : 0);
      if (!Number.isFinite(total) || total < 0 || total > max || max > MAX_PLAYER_MANUAL_DAMAGE) {
        return console.warn(`vedmak | отклонён урон без атаки от ${user.name ?? userId}: итог вне формулы`);
      }
      const per = flag.per?.[doneKey(uuid)] ?? {};
      const safeEffects = (Array.isArray(per.effects) ? per.effects : []).filter(e => DAMAGE_STATUSES.includes(e?.status));
      applyingManual.add(key);
      try {
        data = await computeManual(actor, { ...p, total, where: per.where ?? "torso", presetEffects: safeEffects });
        data.final = Math.max(0, Math.min(MAX_PLAYER_MANUAL_DAMAGE, Math.floor(Number(data.final) || 0)));
        await card.update({
          [`flags.vedmak.manualDamage.applied.${doneKey(uuid)}`]: true,
          [`flags.vedmak.manualDamage.applied.${doneKey(actor.uuid)}`]: true
        });
      } catch (err) {
        applyingManual.delete(key);
        throw err;
      }
    } else {
      const safeFinal = Math.floor(Number(data.final) || 0);
      if (!Number.isFinite(safeFinal) || safeFinal < 0 || safeFinal > MAX_PLAYER_MANUAL_DAMAGE) {
        return console.warn(`vedmak | отклонён ручной урон вне лимита от ${user.name ?? userId}`);
      }
      applyingManual.add(key);
      data = {
        ...data,
        final: safeFinal,
        effects: (Array.isArray(data.effects) ? data.effects : []).filter(e => DAMAGE_STATUSES.includes(e?.status)),
        crit: null
      };
    }
  }
  try {
    await applyManualToActor(actor, uuid, data, card);
  } finally {
    if (key) applyingManual.delete(key);
  }
}, {
  auth: ({ uuid }, _user, userId) => userOwnsAny(userId, resolveActor(uuid)),
  queueGroup: "manualDamage",
  serialKey: ({ messageId, uuid }) => messageId || resolveActor(uuid)?.uuid || null
});

/** Откат применённого ручного урона (только ведущий). */
registerGMHandler("undoManualDamage", async ({ messageId }, userId) => {
  if (!game.users.get(userId)?.isGM) return;
  const message = game.messages.get(messageId);
  const md = message?.flags?.vedmak?.manualDamage;
  if (!md?.undo || md.reverted) return;
  const entries = Object.values(md.undo);
  if (!entries.length) return;

  for (const u of entries) {
    const actor = resolveActor(u.uuid);
    if (!actor) continue;
    await serialByActor(actor, async () => {
      const patch = { "system.hp.value": u.hp, "system.sta.value": u.sta };
      if ("shield" in actor.system && Number.isFinite(u.shield)) patch["system.shield.value"] = u.shield;
      if (actor.type === "character" && Number.isFinite(u.adrenalineTemp)) patch["system.adrenaline.tempHp"] = u.adrenalineTemp;
      if ("deathSaves" in actor.system && Number.isFinite(u.deathPenalty)) patch["system.deathSaves.penalty"] = u.deathPenalty;
      if (actor.type === "monster" && Number.isFinite(u.monsterArmor)) patch["system.armor"] = u.monsterArmor;
      if (u.wasFallen === false && actor.getFlag("vedmak", "fallen") !== undefined) patch["flags.vedmak.fallen"] = _del;
      await actor.update(patch, { vedmakNoSirenHeal: true, vedmakUndoDamage: true, vedmakNoHealGlyph: true }); // аудит R3 (MECH-8)
      await undoArmorWear(actor, u.armorDeltas);

      const shouldClearDead = u.markedDead ?? (!u.wasDead && actor.statuses.has("dead"));
      const effectsToDel = (u.createdEffectIds ?? []).filter(id => actor.effects.has(id));
      if (effectsToDel.length) await actor.deleteEmbeddedDocuments("ActiveEffect", effectsToDel);
      if (u.removedShieldEffects?.length) {
        const hasShieldEff = actor.effects.some(e => e.flags?.vedmak?.timed?.key === "shield" || e.flags?.vedmak?.maintain?.shield);
        if (!hasShieldEff) await actor.createEmbeddedDocuments("ActiveEffect", u.removedShieldEffects);
      }
      if (shouldClearDead) {
        if (actor.statuses.has("dead")) await actor.toggleStatusEffect("dead", { active: false });
        await Promise.all(game.combats.map(c => {
          const ids = c.combatants.filter(x => x.actor === actor && x.defeated).map(x => ({ _id: x.id, defeated: false }));
          return ids.length ? c.updateEmbeddedDocuments("Combatant", ids) : null;
        }));
      }
      if (u.wasDisoriented && !actor.statuses.has("disoriented")) {
        await actor.toggleStatusEffect("disoriented", { active: true });
      }
    });
  }

  let content = String(message.content ?? "")
    .replace(/<button\b[^>]*data-vedmak="undoManualDamage"[^>]*>[\s\S]*?<\/button>/g, "")
    .replace(/(<div class="vedmak-card damage\b[^"]*)(")/, "$1 is-reverted$2");
  const reportHtml = `<div class="applied-report"><p>Откат ведущего: ПЗ, Вын, броня и эффекты восстановлены.</p></div>`;
  content = content.replace(/(<div class="card-body">[\s\S]*?)(<\/div>\s*(?:<div class="card-buttons">|<\/div>\s*$))/, `$1\n    ${reportHtml}\n  $2`);
  await message.update({ content, "flags.vedmak.manualDamage.reverted": true });
  ui.notifications?.info?.("Ручной урон откачен.");
}, { gmOnly: true, lockKey: ({ messageId }) => messageId || null });

export async function requestUndoManualDamage(message) {
  if (!game.user.isGM) return ui.notifications.warn("Откатить ручной урон может только ведущий.");
  const md = message?.flags?.vedmak?.manualDamage;
  if (md?.reverted) return ui.notifications.info("Ручной урон уже откачен.");
  if (!md?.undo) return ui.notifications.warn("У этой карточки нет снимка для отката.");
  return asGM("undoManualDamage", { messageId: message.id });
}

registerChatAction("undoManualDamage", message => requestUndoManualDamage(message));

/* -------------------------------------------------------------------------- */
/*  Отдых и лечение                                                           */
/* -------------------------------------------------------------------------- */

/** Действие «Отдых» (полный ход): восстановить Вын, равную Отдыху (стр. 151). */
export async function restTurn(actor) {
  const sys = actor.system;
  if (sys.derived?.diseaseFlags?.noRest) {
    ui.notifications.warn(`${actor.name}: болезнь не позволяет восстановить Выносливость отдыхом.`);
    return null;
  }
  const staBefore = sys.sta.value;
  const value = Math.max(0, Math.min(sys.sta.max, staBefore + Math.max(0, sys.derived.rec)));
  await actor.update({ "system.sta.value": value });
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="vedmak-card turn"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-lungs"></i></span>`
      + `<div class="card-ident"><span class="card-name">Отдых</span><span class="card-sub">полный ход</span></div>`
      + `<div class="card-value">${ringHtml()}<b>+${value - staBefore}</b><span class="cap">Вын</span></div></header>`
      + `<div class="card-body"><p class="note">${esc(actor.name)} переводит дух: Вын ${staBefore} → ${value}.</p></div></div>`
  });
}

export async function aimTurn(actor) {
  const target = game.user.targets.first() ?? null;
  const targetUuid = target?.document.uuid ?? null;
  const prev = actor.getFlag("vedmak", "aim");
  const combat = game.combat?.started ? game.combat : null;
  const hi = hunterAimInfo(actor);
  const maxAim = hi.max;
  if (!hi.standardAction && combat && prev?.combatId === combat.id && prev.round === combat.round) {
    ui.notifications.warn(`${actor.name} уже целится в этом раунде: прицеливание — полный ход.`);
    return null;
  }
  const same = aimBonus(actor, targetUuid) > 0 && (prev?.target ?? null) === targetUuid;
  const rounds = Math.min(maxAim, same ? (prev.rounds || 0) + 1 : 1);
  if (hi.staCost > 0) {
    const curSta = Number(actor.system.sta?.value ?? 0);
    if ((actor.system.sta?.max ?? 0) > 0 && curSta < hi.staCost) {
      ui.notifications.warn(`Взгляд охотника: нужно ${hi.staCost} Вын, у «${actor.name}» ${curSta}.`);
      return null;
    }
    await actor.update({ "system.sta.value": Math.max(0, curSta - hi.staCost) });
  }
  await actor.setFlag("vedmak", "aim", { rounds, target: targetUuid, combatId: combat?.id ?? null, round: combat?.round ?? null });
  const who = target ? ` в ${esc(target.name)}` : "";
  const sub = hi.standardAction ? "обычное действие · Взгляд охотника" : "полный ход";
  const staNote = hi.staCost > 0 ? ` Потрачено ${hi.staCost} Вын.` : "";
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="vedmak-card turn"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-crosshairs"></i></span>`
      + `<div class="card-ident"><span class="card-name">Прицеливание</span><span class="card-sub">${sub}</span></div>`
      + `<div class="card-value">${ringHtml()}<b>+${rounds}</b><span class="cap">к атаке</span></div></header>`
      + `<div class="card-body"><p class="note">${esc(actor.name)} целится${who}: +${rounds} к следующей атаке${target ? " по этой цели" : ""}`
      + `${rounds >= maxAim ? " (больше не набрать)" : ` (макс. +${maxAim})`}.${staNote} Любая атака сбрасывает прицеливание.</p></div></div>`
  });
}

/**
 * Дни отдыха (стр. 173–174): с уходом (Первая помощь или Лечащее прикосновение СЛ 14) — Отдых ПЗ в день,
 * при нагрузке ½; Лечащее прикосновение +3 ПЗ в день. Вылеченные ранения отсчитывают дни до снятия штрафов.
 */
export async function restDays(actor) {
  const freeRun = hasFreeRun(actor);
  const exertionLabel = freeRun
    ? "Нагрузка: работа, бой (долгий бег без усталости — Отвар из волколака)"
    : "Нагрузка: бег, работа, бой";
  const content = `<div class="vedmak-roll-dialog rest">
    <header class="dlg-head">
      <div class="dlg-ident">
        <span class="dlg-title">Дни отдыха</span>
        <span class="dlg-sub">${esc(actor.name)} · Отдых ${actor.system.derived.rec} ПЗ в день</span>
      </div>
      <div class="dlg-base"><span class="cap">ДНЕЙ</span><b data-rest-days>1</b></div>
    </header>
    <div class="dlg-body">
      <div class="dlg-row">
        <label class="num"><span class="cap">дней</span><input type="number" name="days" value="1" min="1"></label>
        <span class="hint grow">Без ухода ПЗ естественным путём не восстанавливаются. Вын восстанавливается полностью.</span>
      </div>
      <label class="plate"><input type="checkbox" name="care" checked>
        <span class="plate-text">Уход: Первая помощь или Лечащее прикосновение</span><b class="plate-value">СЛ 14</b></label>
      <label class="plate"><input type="checkbox" name="touch">
        <span class="plate-text">Лечащее прикосновение</span><b class="plate-value">+3 ПЗ в день</b></label>
      <label class="plate"><input type="checkbox" name="exertion">
        <span class="plate-text">${exertionLabel}</span><b class="plate-value">${freeRun ? "бег не в счёт · ½" : "½ Отдыха"}</b></label>
    </div></div>`;
  const cfg = await foundry.applications.api.DialogV2.wait({
    window: { title: `Отдых: ${actor.name}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog"],
    position: { width: 460 },
    content,
    render: (event, dialog) => bindDialog(dialog, {
      extra: form => {
        const out = dialog.element.querySelector("[data-rest-days]");
        if (out) out.textContent = String(Math.max(1, Number(form.elements.days.value) || 1));
      }
    }),
    buttons: [{ action: "ok", label: "Отдохнуть", default: true,
      callback: (e, b) => {
        const f = b.form.elements;
        return { days: Math.max(1, Number(f.days.value) || 1), care: f.care.checked, touch: f.touch.checked, exertion: f.exertion.checked };
      } },
    { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (!cfg || cfg === "cancel") return null;

  const sys = actor.system;
  const df = sys.derived?.diseaseFlags ?? {};
  const lines = [];
  // Обеззараживающая жидкость: +2 к естественному заживлению и −2 дня каждому ранению (по разу на рану)
  const disinfected = actor.effects.find(e => e.flags?.vedmak?.disinfected);
  // «Спячка» берсерка: день сна — ПЗ вдвое против обычного, лечение критов на 2 дня короче; тратится этим отдыхом
  const hibernate = actor.effects.find(e => e.active && e.flags?.vedmak?.bearHibernate);
  let perDay = 0;
  if (df.noNaturalHeal || df.noRest) {
    perDay = 0;
    lines.push(df.noRest
      ? "Болезнь (Плясовая чума): сон не восстанавливает Вын и ПЗ."
      : "Болезнь препятствует естественному восстановлению ПЗ.");
  } else if (cfg.care) {
    perDay = cfg.exertion ? Math.floor(sys.derived.rec / 2) : sys.derived.rec;
    if (cfg.touch) perDay += 3;
    if (disinfected) perDay += 2;
  }
  // «Практическая резня» ×½, «Эффективная хирургия» ×2 (PLAN 4.354)
  const rate = healRate(actor);
  if (rate !== 1 && perDay) {
    perDay = Math.floor(perDay * rate);
    lines.push(rate < 1 ? "Практическая резня: раны заживают вдвое медленнее." : "Эффективная хирургия: раны заживают вдвое быстрее.");
  }
  // Проспанный день — вдвое против обычного (без ухода «обычное» — Восстановление), остальные дни — как обычно
  const sleepDay = hibernate && !(df.noNaturalHeal || df.noRest) ? 2 * (perDay || sys.derived.rec) : 0;
  const healed = hibernate ? sleepDay + perDay * (cfg.days - 1) : perDay * cfg.days;
  const hpBefore = sys.hp.value;
  const hp = Math.min(sys.hp.max, hpBefore + healed);
  const patch = { "system.hp.value": hp };
  if (!df.noRest) patch["system.sta.value"] = sys.sta.max;
  await actor.update(patch);
  if (!(df.noNaturalHeal || df.noRest)) {
    if (hibernate) lines.push(`ПЗ ${hpBefore} → ${hp} (спячка: ${sleepDay} за проспанный день${cfg.days > 1 ? `, далее ${perDay} в день` : ""}).`);
    else lines.push(cfg.care ? `ПЗ ${hpBefore} → ${hp} (${perDay} в день × ${cfg.days}).` : "Без ухода ПЗ не восстановились.");
  }
  if (!df.noRest) lines.push(`Вын восстановлена: ${sys.sta.max}.`);
  if (freeRun) lines.push("Отвар из волколака: долгий бег не тратит Выносливость и не снижает восстановление.");

  // Вылеченные ранения: дни до снятия штрафов (смертельные — навсегда)
  const done = [];
  for (const wound of actor.itemTypes.critWound ?? []) {
    if (wound.system.state !== "treated" || wound.system.level === "deadly") continue;
    let days = wound.system.healingDays;
    if (!days) {
      const body = Math.max(3, Math.min(13, sys.stats.body.raw));
      days = HEALING_DAYS[body][["simple", "complex", "difficult"].indexOf(wound.system.level)] ?? 0;
    }
    if (disinfected && !wound.flags?.vedmak?.disinfected) {
      days = Math.max(0, days - 2);
      await wound.setFlag("vedmak", "disinfected", true);
    }
    if (hibernate) days = Math.max(0, days - 2);
    const left = days - cfg.days;
    if (left <= 0) done.push(wound);
    else {
      await wound.update({ "system.healingDays": left });
      lines.push(`${wound.name}: штрафы пройдут через ${left} дн.`);
    }
  }
  if (done.length) {
    await actor.deleteEmbeddedDocuments("Item", done.map(w => w.id));
    lines.push(`Зажили: ${done.map(w => w.name).join(", ")}.`);
  }
  if (hibernate) { await hibernate.delete(); lines.push("Спячка: проспал весь день."); }
  // Обработка держится, пока есть что заживлять
  if (disinfected && !(actor.itemTypes.critWound ?? []).length && actor.system.hp.value >= actor.system.hp.max) {
    await disinfected.delete();
    lines.push("Раны зажили — обработка больше не нужна.");
  }
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="vedmak-card turn"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-bed"></i></span>`
      + `<div class="card-ident"><span class="card-name">Отдых: ${cfg.days} дн.</span><span class="card-sub">${esc(actor.name)}</span></div></header>`
      + `<div class="card-body"><div class="applied-report">${lines.map(l => `<p>${esc(l)}</p>`).join("")}</div></div></div>`
  });
}

registerCombatHook("manualDamage", manualDamage);
registerCombatHook("computeManual", computeManual);
