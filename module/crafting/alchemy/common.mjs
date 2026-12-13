// Общие помощники, константы и карточки подсистемы алхимии (без импортов соседних модулей alchemy/).

import { buildSkillParts } from "../../core/skill-parts.mjs";
import { performCheck } from "../../dice/check.mjs";
import { postCard } from "../../core/cards.mjs";
import { resolveActor, asGM, registerGMHandler, userOwnsAny } from "../../core/sockets.mjs";
import { deleteEffectsSafe, hpBonusOf, staBonusOf } from "../../core/effect-lifecycle.mjs";
import { peNorm } from "../../config/performance-enhancing.mjs";
import { inCombat, roundsAsTime } from "../../util.mjs";

/** Карточка алхимии в чат. */
export function card(actor, title, lines, { subtitle = "", buttons = [], rolls = [], flags = {} } = {}) {
  return postCard({
    template: "systems/vedmak/templates/chat/alchemy.hbs",
    data: { title, subtitle, lines, buttons, actorUuid: actor.uuid },
    actor, rolls, flags: { alchemy: { actorUuid: actor.uuid, ...flags } }
  });
}

/** Стойкость со СЛ (Тел + Стойкость). */
export async function enduranceCheck(actor, dc, title) {
  return performCheck({ actor, title, subtitle: `Стойкость, СЛ ${dc}`, parts: buildSkillParts(actor, "endurance"), dc });
}

/** Сила со СЛ (Тел + Сила). */
export async function physiqueCheck(actor, dc, title) {
  return performCheck({ actor, title, subtitle: `Сила, СЛ ${dc}`, parts: buildSkillParts(actor, "physique"), dc });
}

/** Базовое название состава без ремесленных суффиксов в скобках («(дистиллят)», «(адаптирован…)»). */
export const baseAlchemyName = name => peNorm(name).replace(/(?:\s*\([^)]*\))+$/, "").trim();

export const canTriggerAlchemyCard = message => game.user.isGM
  || message.isOwner
  || !!resolveActor(message.flags?.vedmak?.alchemy?.actorUuid)?.isOwner;

const ALLOWED_CARD_FLAGS = new Set(["ignited", "triggered", "madnessApplied"]);
export const activeCardActions = new Set();

registerGMHandler("alchemyMarkCardFlag", async ({ messageId, flag }, userId) => {
  if (!ALLOWED_CARD_FLAGS.has(flag)) return;
  const message = game.messages.get(messageId);
  const f = message?.flags?.vedmak?.alchemy;
  if (!f || f[flag]) return;
  const actor = resolveActor(f.actorUuid);
  if (message.author?.id !== userId && !userOwnsAny(userId, actor)) return;
  await message.setFlag("vedmak", `alchemy.${flag}`, true);
}, { lockKey: ({ messageId, flag }) => `${messageId}:${flag}` });

export async function markAlchemyCardFlag(message, flag) {
  if (!message || !ALLOWED_CARD_FLAGS.has(flag)) return;
  if (message.isOwner) await message.setFlag("vedmak", `alchemy.${flag}`, true);
  else if (game.users.activeGM) await asGM("alchemyMarkCardFlag", { messageId: message.id, flag });
}

export const isMutant = actor => actor.type === "character" && actor.system.raceKey === "witcher";
export const statusLabel = id => CONFIG.statusEffects.find(e => e.id === id)?.name ?? id;

/** «3 раунда», «5 раундов». */
export const roundsText = n => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "раунд" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "раунда" : "раундов"}`;

/** Срок словами: раунды, дни, часы или минуты. */
export const spanText = (rounds, minutes) => rounds ? roundsText(rounds)
  : minutes >= 1440 && minutes % 1440 === 0 ? `${minutes / 1440} дн.`
  : minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} ч` : `${minutes} мин`;

/** Флаги-срабатывания эффекта алхимии, которые читают бой и испытания (alchemy-triggers.mjs, saves.mjs, damage.mjs). */
export const TRIGGER_KEYS = ["immune", "onKill", "onHit", "onDamaged", "untilHit", "doubleAdrenaline", "berserk", "noStunSave",
  "autoDeathSave", "burnVuln", "blackBlood", "wakeSave", "underwater", "freeRun", "sleepless",
  "ailmentDcMod", "ailmentRelief", "weatherProtect", "leeches", "glue",
  // Хоумрул «Расширенная алхимия» (Performance Enhancing Supplement)
  "immuneAcid", "kissBleedDc", "shrike", "ignoreControlPenalties", "doubleCritBonus", "wolverineHalfHp",
  "altBlizzard", "whiteGull", "blackSeagull", "alpDrain", "bullvoreCharge", "cockatriceDoubleOil",
  "fogletSignSta", "golemAutoStabilize", "leshenRecoil", "penitentSilver", "phoenixDeathBonus",
  "phoenixHalfDmgWounded", "phoenixExplode", "sirenHeal", "succubusStack",
  "brawlBonus", "botchlingGrapple", "ignoreToxicityBlock", "elementalResist", "golemPhysResist",
  "yrdenDoubleRadius", "phoenixHeatAura", "shaelmaarQuen", "wendigoAard", "meleeBonus"];

/** Все активные эффекты эликсиров и отваров, новые — последними. */
export function alchemyEffects(actor) {
  return actor.effects.filter(e => e.flags?.vedmak?.alchemy)
    .sort((a, b) => (a.flags.vedmak.alchemy.at ?? 0) - (b.flags.vedmak.alchemy.at ?? 0));
}

/**
 * Эффект состава на актора: одинаковые не суммируются (старый заменяется). Раунды — отсчётом в бою, вне боя —
 * временем мира; минуты — временем мира.
 * @returns {Promise<ActiveEffect|null>}
 */
export async function alchemyEffect(actor, item, { changes = [], rounds = 0, minutes = 0, regen = 0, keepRegen = false,
  triggers = {}, statuses = [], toxicity = 0 } = {}) {
  const baseName = baseAlchemyName(item.name);
  const same = alchemyEffects(actor).filter(e => baseAlchemyName(e.flags.vedmak.alchemy.itemName) === baseName).map(e => e.id);
  // Порог токсичности проверяет вызывающий, когда новый эффект уже на месте; ПЗ/Вын старого эффекта сначала урезаем
  if (same.length) await deleteEffectsSafe(actor, same, { vedmakToxicityChecked: true, vedmakPhoenixSafe: true });
  const hpBonus = hpBonusOf(changes);
  const staBonus = staBonusOf(changes);
  const effect = {
    name: item.name, img: item.img,
    system: { changes },
    flags: { vedmak: {
      alchemy: { toxicity, kind: item.system.kind, itemName: item.name, at: Date.now() },
      ...(hpBonus > 0 ? { hpBonus, hpBase: actor.system.hp.value } : {}),
      ...(staBonus > 0 && actor.system.sta ? { staBonus, staBase: actor.system.sta.value } : {}),
      ...triggers
    } }
  };
  if (statuses.length) effect.statuses = statuses;
  // `expiry: null`: схема v14 для числового срока ставит «turnStart», и эффект участника боя по времени не снимается
  if (minutes) effect.duration = { value: minutes, units: "minutes", expiry: null };
  if (rounds || regen || keepRegen) {
    // Вне боя раунды не отсчитываются — срок ставится временем мира; регенерация идёт, если начнётся бой
    const combat = inCombat(actor);
    if (rounds && !combat && !minutes) effect.duration = roundsAsTime(rounds);
    effect.flags.vedmak.timed = { rounds: combat ? rounds || 0 : 0, key: "alchemy" };
    effect.flags.vedmak.regen = regen;
  }
  const [created] = await actor.createEmbeddedDocuments("ActiveEffect", [effect]);
  return created ?? null;
}

/**
 * Очередь на актора: проверки токсичности идут из хуков и из начала хода одновременно, и без неё две из них
 * удаляли один и тот же эффект («does not exist»), а снятие по порогу обгоняло снятие истёкших зелий.
 * Внутри очереди нельзя вызывать другие функции с очередью — они ждали бы сами себя.
 */
const queues = new Map();
export function exclusive(actor, task) {
  const key = actor.uuid;
  const run = (queues.get(key) ?? Promise.resolve()).then(task);
  const tail = run.catch(() => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return run;
}

const SQRT1_2 = Math.SQRT1_2;
const SCATTER_DIRS = {
  1:  { label: "С",               dx: 0,        dy: -1 },
  2:  { label: "СВ",              dx: SQRT1_2,  dy: -SQRT1_2 },
  3:  { label: "В",               dx: 1,        dy: 0 },
  4:  { label: "ЮВ",              dx: SQRT1_2,  dy: SQRT1_2 },
  5:  { label: "Ю",               dx: 0,        dy: 1 },
  6:  { label: "ЮЗ",              dx: -SQRT1_2, dy: SQRT1_2 },
  7:  { label: "З",               dx: -1,       dy: 0 },
  8:  { label: "СЗ",              dx: -SQRT1_2, dy: -SQRT1_2 },
  9:  { label: "недолёт на себя", dx: 0,        dy: 1 },
  10: { label: "перелёт",         dx: 0,        dy: -1 }
};

/**
 * Смещение разброса бомбы/склянки при промахе (RAW стр. 166):
 * 1d10 — направление (1=С..8=СЗ, 9=недолёт на себя, 10=перелёт), 1d6 — дистанция в метрах.
 * Возвращает { dx, dy, dir, label, meters } в метрах (оси холста: +x восток, +y юг).
 */
export function scatterOffset(dirRoll, meters, { from = null, to = null } = {}) {
  const dir = Math.max(1, Math.min(10, Math.round(Number(dirRoll) || 1)));
  const dist = Math.max(0, Number(meters) || 0);
  const entry = SCATTER_DIRS[dir] ?? SCATTER_DIRS[1];
  let ux = entry.dx;
  let uy = entry.dy;
  if ((dir === 9 || dir === 10) && from && to) {
    const vx = (Number(to.x) || 0) - (Number(from.x) || 0);
    const vy = (Number(to.y) || 0) - (Number(from.y) || 0);
    const len = Math.hypot(vx, vy);
    if (len > 1e-6) {
      const sign = dir === 9 ? -1 : 1;
      ux = (vx / len) * sign;
      uy = (vy / len) * sign;
    }
  }
  return {
    dx: (Math.round(ux * dist * 1000) / 1000) || 0,
    dy: (Math.round(uy * dist * 1000) / 1000) || 0,
    dir,
    label: entry.label,
    meters: dist
  };
}
