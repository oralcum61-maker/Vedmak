// Как действуют эликсиры и отвары после приёма (справочник — config/alchemy-auto.mjs):
// невосприимчивость к состояниям, зрение токена, срабатывания от убийства, попадания и полученного урона.

import { inCombat, roundsAsTime, esc } from "../util.mjs";
import { normKey } from "../core/homebrews.mjs";
import { startNow } from "../core/effect-lifecycle.mjs";
import { deductActorHp } from "../magic/timed.mjs";
import { sameOrVisibleLevel, tokenDistance3D } from "../core/levels.mjs";

const { DialogV2 } = foundry.applications.api;
let applyingDamageMessages = null;
import("../combat/damage/apply.mjs").then(m => { applyingDamageMessages = m.applyingMessages; }).catch(() => {});

/**
 * Соответствует ли активное противоядие (`flags.vedmak.poisonSuppressed`) конкретному яду (`flags.vedmak.poisonMeta`).
 * Общее противоядие (`general: true`) подавляет урон любого яда; специфическое — только яд с тем же ключом
 * (и никогда не срабатывает на отравление от превышения токсичности).
 */
export function antivenomMatches(suppressed, meta, { toxicOnly = false, allowGeneral = true } = {}) {
  if (!suppressed) return false;
  if (suppressed.general) return !!allowGeneral;
  if (toxicOnly || meta?.toxicPoison) return false;
  const pKey = normKey(suppressed.poisonKey || suppressed.target);
  const mKey = normKey(meta?.name);
  return !!pKey && !!mKey && pKey === mKey;
}

const cleaningPoisonMeta = new Set();

/** Снять осиротевшие мета-эффекты ядов (Кринфридское −2, Бурое ×2, Зангвебарский/Чёрная кровь СЛ 20), если статуса `poisoned` уже нет. */
export async function cleanPoisonMeta(actor) {
  if (!actor || actor.statuses?.has("poisoned") || cleaningPoisonMeta.has(actor.uuid)) return;
  const metas = actor.effects.filter(e => e.flags?.vedmak?.poisonMeta).map(e => e.id);
  if (!metas.length) return;
  cleaningPoisonMeta.add(actor.uuid);
  try {
    const live = metas.filter(id => actor.effects.has(id));
    if (live.length) await actor.deleteEmbeddedDocuments("ActiveEffect", live);
  } finally {
    cleaningPoisonMeta.delete(actor.uuid);
  }
}

const M = (key, value) => ({ key, type: "add", value, phase: "initial" });

/**
 * Действующие эффекты актора с флагом vedmak.<key>. `active`, а не `!disabled`: истёкший по времени эффект v14
 * не удаляет, а только помечает `duration.expired` — его флаги тоже должны перестать действовать.
 */
const flagged = (actor, key) => (actor?.effects ?? []).filter(e => e.active && e.flags?.vedmak?.[key]);

/** Заменить одно изменение эффекта: остальные изменения остаются. */
function withChange(effect, key, value) {
  const rest = (effect.system?.changes ?? []).filter(c => c.key !== key);
  return value ? [...rest, M(key, value)] : rest;
}

const statusName = id => CONFIG.statusEffects.find(e => e.id === id)?.name ?? id;

/* ---------------------------- Невосприимчивость ---------------------------- */

/** Состояния, к которым актор сейчас невосприимчив. */
export function immuneStatuses(actor) {
  const out = new Set();
  for (const e of flagged(actor, "immune")) for (const s of e.flags.vedmak.immune) out.add(s);
  return out;
}

/** «Отвар из элементаля» (Трансмутация): снижает шанс горения и замораживания на 50%.
 * @returns {{ chance: number, reduced: boolean }}
 */
export function applyElementalResistChance(actor, status, chance) {
  const base = Math.max(0, Math.min(100, Number(chance) || 0));
  if ((status === "burning" || status === "frozen") && flagged(actor, "elementalResist").length) {
    return { chance: Math.floor(base / 2), reduced: true };
  }
  return { chance: base, reduced: false };
}

/**
 * Бонусы под водой от «Косатки» (дыхание ×1.5, ясное зрение) и «Отвара из жагницы» (Трансмутация: ×2 и без штрафов боя).
 * @returns {{ active: boolean, breathMult: number, clearSight: boolean, noWaterCombatPenalty: boolean, sources: string[] }}
 */
export function underwaterBonuses(actor) {
  const effs = flagged(actor, "underwater");
  if (!effs.length) {
    return { active: false, breathMult: 1, clearSight: false, noWaterCombatPenalty: false, sources: [] };
  }
  let breathMult = 1;
  let clearSight = false;
  let noWaterCombatPenalty = false;
  const sources = [];
  for (const e of effs) {
    const u = e.flags.vedmak.underwater;
    const bm = Number(u?.breathMult) || 1.5;
    if (bm > breathMult) breathMult = bm;
    if (u?.clearSight !== false) clearSight = true;
    if (u?.noWaterCombatPenalty || bm >= 2 || /жагниц/i.test(e.name ?? "")) noWaterCombatPenalty = true;
    sources.push(e.name);
  }
  return { active: true, breathMult, clearSight, noWaterCombatPenalty, sources };
}

/** «Отвар из волколака»: долгий бег не тратит Выносливость и не даёт усталости от погони. */
export function hasFreeRun(actor) {
  return flagged(actor, "freeRun").length > 0;
}

/**
 * Ближайшая живая цель на текущей сцене для «Зелья берсерка» и ловушки «Бешенство» (с учётом 3D-высоты и этажей).
 * Спрятанные токены не раскрываются игрокам (только ведущему).
 * @returns {{ token: TokenDocument, actor: Actor, name: string, distance: number, tokenUuid: string, actorUuid: string } | null}
 */
export function nearestBerserkTarget(actor) {
  const scene = canvas?.scene;
  if (!actor || !scene?.tokens?.size) return null;
  const selfDoc = (actor.token?.parent?.id === scene.id ? actor.token : null)
    ?? scene.tokens.find(t => t.actor?.uuid === actor.uuid || (actor.id && t.actorId === actor.id && t.actor === actor))
    ?? null;
  if (!selfDoc) return null;
  const defeatedId = CONFIG.specialStatusEffects?.DEFEATED ?? "dead";
  let best = null;
  for (const t of scene.tokens) {
    if (t.id === selfDoc.id) continue;
    const a = t.actor;
    if (!a || a === actor || a.uuid === actor.uuid) continue;
    if (!["character", "monster"].includes(a.type)) continue;
    if (t.hidden && !game.user?.isGM) continue;
    if (a.statuses?.has(defeatedId) || a.statuses?.has("dead")) continue;
    if (!sameOrVisibleLevel(selfDoc, t)) continue;
    const dist = tokenDistance3D(selfDoc, t);
    if (!Number.isFinite(dist)) continue;
    if (!best || dist < best.distance) {
      best = {
        token: t,
        actor: a,
        name: t.name || a.name,
        distance: Math.round(dist * 10) / 10,
        tokenUuid: t.uuid,
        actorUuid: a.uuid
      };
    }
  }
  return best;
}

/* ---------------------------------- Зрение ---------------------------------- */

/** Зрение токенов актора на время эффекта; прежнее запоминается в эффекте. */
export async function applyVision(actor, effect, vision) {
  // Список, а не объект по UUID: ключи с точками («Scene.x.Token.y») флаг разворачивает во вложенные объекты
  const prev = [];
  const updates = [];
  for (const token of actor.getActiveTokens(false, true)) {
    const sight = token.sight ?? {};
    prev.push({ uuid: token.uuid, enabled: sight.enabled, visionMode: sight.visionMode, range: sight.range });
    updates.push(token.update({
      "sight.enabled": true, "sight.visionMode": vision.visionMode,
      "sight.range": Math.max(Number(sight.range) || 0, vision.range)
    }).catch(err => console.warn("vedmak | зрение токена", err)));
  }
  await Promise.all(updates);
  if (prev.length) await effect.setFlag("vedmak", "visionPrev", prev);
  return prev.length;
}

/** Сохранённое зрение: список или (у эффектов до исправления) вложенный объект Scene → id → Token → id. */
function savedVision(saved) {
  if (Array.isArray(saved)) return saved;
  const out = [];
  for (const [sceneId, scene] of Object.entries(saved?.Scene ?? {})) {
    for (const [tokenId, sight] of Object.entries(scene?.Token ?? {})) out.push({ uuid: `Scene.${sceneId}.Token.${tokenId}`, ...sight });
  }
  return out;
}

async function restoreVision(effect) {
  await Promise.all(savedVision(effect.flags.vedmak.visionPrev).map(({ uuid, ...sight }) =>
    fromUuidSync(uuid)?.update({ "sight.enabled": sight.enabled, "sight.visionMode": sight.visionMode, "sight.range": sight.range })));
}

/* ------------------------------- Лечение крита ------------------------------- */

/** «Последняя надежда»: одно критическое ранение на выбор становится вылеченным. */
export async function healCritDialog(actor) {
  const wounds = (actor.itemTypes.critWound ?? []).filter(w => w.system.state !== "treated");
  if (!wounds.length) return ["Критических ранений нет — эффекта нет."];
  const options = wounds.map(w => `<option value="${w.id}">${esc(w.name)}</option>`).join("");
  const id = await DialogV2.wait({
    window: { title: "Какое ранение вылечить" },
    classes: ["vedmak", "vedmak-dialog"],
    content: `<div class="vedmak-roll-dialog"><select name="wound">${options}</select></div>`,
    buttons: [{ action: "ok", label: "Вылечить", default: true, callback: (e, b) => b.form.elements.wound.value }],
    rejectClose: false
  });
  const wound = actor.items.get(id);
  if (!wound) return [];
  await wound.update({ "system.state": "treated" });
  return [`${wound.name}: вылечено. Заново оно заживёт только после Лечащего прикосновения СЛ 24.`];
}

/* ------------------------------ Срабатывания ------------------------------ */

/**
 * После применения урона (у ведущего): отвары грифона и виверны, «Молния», убийства для «Пурги»
 * и кладбищенской бабы.
 * @param {Actor|null} attacker
 * @param {Actor} target
 * @param {object} info — dealt: сколько ПЗ снято, hpBefore: ПЗ до удара, physical: не магия, bite: укус или кровь
 * @returns {Promise<string[]>}
 */
export async function alchemyAfterDamage(attacker, target, { dealt, hpBefore, physical, bite = false, melee = false, crit = false, diceCount = 0 }) {
  const lines = [];
  // «Чёрная кровь»: укусивший ведьмака отравлен (3 урона за раунд до Стойкости) и отскакивает на 2 м (стр. 247)
  if (dealt > 0 && bite && attacker && attacker !== target) {
    const blood = flagged(target, "blackBlood")[0];
    if (blood && !attacker.statuses.has("poisoned") && !immuneStatuses(attacker).has("poisoned")
      && !attacker.system.immunities?.includes?.("poison")) {
      const bbDc = Number(blood.flags.vedmak.blackBlood.dc) || 20;
      await attacker.toggleStatusEffect("poisoned", { active: true });
      const oldMeta = attacker.effects.filter(e => e.flags?.vedmak?.poisonMeta).map(e => e.id);
      if (oldMeta.length) await attacker.deleteEmbeddedDocuments("ActiveEffect", oldMeta);
      await attacker.createEmbeddedDocuments("ActiveEffect", [{
        name: "Яд: Чёрная кровь",
        img: blood.img || "icons/skills/toxins/poison-bottle-corked-fire-green.webp",
        flags: { vedmak: { poisonMeta: { name: "Чёрная кровь", dc: bbDc } } }
      }]);
      lines.push(`${attacker.name}: ${blood.name} — отравлен, пока не пройдёт Стойкость СЛ ${bbDc}; отскакивает на 2 м.`);
    }
  }
  // «Сорокопут» (Расширенная алхимия): враг, нанёсший урон в ближнем бою по носителю, ошеломлён от боли
  if (dealt > 0 && melee && attacker && attacker !== target && flagged(target, "shrike").length) {
    if (!immuneStatuses(attacker).has("staggered")) {
      await attacker.toggleStatusEffect("staggered", { active: true });
      lines.push(`${attacker.name}: «Сорокопут» — ошеломлён от боли!`);
    }
  }
  // Отвар из лешего (Расширенная алхимия): при нанесённом уроне — за каждую кость урона врага 1 урон мимо брони + −1 к проверкам навыков до конца его следующего хода
  if (dealt > 0 && attacker && attacker !== target && diceCount > 0 && flagged(target, "leshenRecoil").length) {
    const recoil = await deductActorHp(attacker, diceCount, { updateOptions: { vedmakIncomingDamage: true } });
    const oldL = attacker.effects.filter(e => e.flags?.vedmak?.leshenPenalty).map(e => e.id);
    if (oldL.length) await attacker.deleteEmbeddedDocuments("ActiveEffect", oldL);
    const inFight = inCombat(attacker);
    await attacker.createEmbeddedDocuments("ActiveEffect", [{
      name: "Отдача отвара из лешего",
      img: "icons/magic/nature/root-vine-entangled-hands.webp",
      ...(!inFight ? { duration: roundsAsTime(1) } : {}),
      flags: {
        vedmak: {
          leshenPenalty: true,
          rollMods: { skill: -1 },
          timed: { rounds: inFight ? 2 : 0, key: "alchemy" }
        }
      }
    }]);
    const absorbText = recoil.absorbed > 0 ? ` (поглощено временными ПЗ: ${recoil.absorbed})` : "";
    lines.push(`Отвар из лешего: ${attacker.name} получает ${diceCount} урона отдачи мимо брони${absorbText} и −1 ко всем проверкам навыков до конца следующего хода.`);
  }
  if (dealt > 0) {
    // Изменения эффектов цели — одним запросом
    const updates = [];
    // Отвар из грифона: больше 5 урона — +2 ПБ, складывается
    for (const e of flagged(target, "onDamaged")) {
      const cfg = e.flags.vedmak.onDamaged;
      if (dealt <= cfg.over) continue;
      const stacks = (e.flags.vedmak.stacks ?? 0) + 1;
      updates.push({ _id: e.id, "system.changes": withChange(e, "system.fx.sp", stacks * cfg.sp), "flags.vedmak.stacks": stacks });
      lines.push(`${e.name}: ПБ +${stacks * cfg.sp}.`);
    }
    // Отвар из виверны: ранили — накопленное пропадает
    for (const e of flagged(target, "onHit")) {
      if (!e.flags.vedmak.stacks) continue;
      updates.push({ _id: e.id, "system.changes": withChange(e, "system.fx.damage", 0), "flags.vedmak.stacks": 0 });
      lines.push(`${e.name}: накопленный урон пропал.`);
    }
    if (updates.length) await target.updateEmbeddedDocuments("ActiveEffect", updates);
  }
  if (!attacker || attacker === target || dealt <= 0) return lines;

  // Изменения эффектов нападающего — тоже одним запросом
  const updates = [];
  // Отвар из виверны: каждое попадание +1 к урону следующего удара
  for (const e of flagged(attacker, "onHit")) {
    const stacks = (e.flags.vedmak.stacks ?? 0) + 1;
    updates.push({ _id: e.id, "system.changes": withChange(e, "system.fx.damage", stacks * e.flags.vedmak.onHit.damage), "flags.vedmak.stacks": stacks });
    lines.push(`${attacker.name}, ${e.name}: +${stacks * e.flags.vedmak.onHit.damage} к урону следующего удара.`);
  }
  // «Молния»: бонус к одной физической атаке
  if (physical) {
    const spent = flagged(attacker, "untilHit");
    if (spent.length) {
      await attacker.deleteEmbeddedDocuments("ActiveEffect", spent.map(e => e.id));
      lines.push(`${attacker.name}: ${spent.map(e => e.name).join(", ")} — потрачено.`);
    }
  }
  // Отвар из альпа (Расширенная алхимия): ближний урон вытягивает 5 Вын у врага и даёт min(5, Отдых) атакующему
  if (melee && flagged(attacker, "alpDrain").length) {
    const drain = Number(flagged(attacker, "alpDrain")[0].flags.vedmak.alpDrain) || 5;
    const tSta = Number(target.system.sta?.value ?? 0);
    await target.update({ "system.sta.value": Math.max(0, tSta - drain) }, { vedmakIncomingDamage: true });
    const gain = Math.min(drain, Number(attacker.system.derived?.rec ?? drain));
    const aSta = Number(attacker.system.sta?.value ?? 0);
    const aMax = Number(attacker.system.sta?.max ?? aSta);
    await attacker.update({ "system.sta.value": Math.min(aMax, aSta + gain) });
    lines.push(`Отвар из альпа: ${target.name} теряет ${drain} Вын, ${attacker.name} восстанавливает +${gain} Вын.`);
  }
  // Альтернативная «Пурга» (Расширенная алхимия): +1 к Реа за каждый крит или «При смерти» цели, до +5
  const dyingNow = hpBefore >= 0 && target.system.hp.value < 0;
  if (crit || dyingNow) {
    for (const e of flagged(attacker, "altBlizzard")) {
      const cfg = e.flags.vedmak.altBlizzard;
      const cur = (cfg.base ?? 2) + (e.flags.vedmak.stacks ?? 0);
      const max = cfg.max ?? 5;
      if (cur >= max) continue;
      const next = cur + 1;
      const stacks = (e.flags.vedmak.stacks ?? 0) + 1;
      updates.push({ _id: e.id, "system.changes": withChange(e, "system.stats.ref.mod", next), "flags.vedmak.stacks": stacks });
      lines.push(`${attacker.name}, «Пурга» (альт.): Реа +${next} (из макс. +${max}).`);
    }
  }
  // Убийство — цель впервые ушла ниже 0 ПЗ
  if (hpBefore >= 0 && target.system.hp.value < 0) {
    for (const e of flagged(attacker, "onKill")) {
      const cfg = e.flags.vedmak.onKill;
      const stacks = e.flags.vedmak.stacks ?? 0;
      if (cfg.once && stacks) continue;
      const update = { "flags.vedmak.stacks": stacks + 1 };
      if (cfg.changes) update["system.changes"] = [...(e.system?.changes ?? []), ...cfg.changes];
      if (cfg.regen) update["flags.vedmak.regen"] = (e.flags.vedmak.regen ?? 0) + cfg.regen;
      // Виверна и «Пурга» — флаг onHit и onKill разом в одном эффекте не встречаются, но на всякий случай сливаем
      const same = updates.find(u => u._id === e.id);
      if (same) Object.assign(same, update);
      else updates.push({ _id: e.id, ...update });
      lines.push(cfg.regen ? `${attacker.name}, ${e.name}: регенерация ${(e.flags.vedmak.regen ?? 0) + cfg.regen} ПЗ за ход.`
        : `${attacker.name}, ${e.name}: бонус за убийство.`);
    }
  }
  if (updates.length) await attacker.updateEmbeddedDocuments("ActiveEffect", updates);
  return lines;
}

/** Сколько костей адреналина за крит: «Лес Марибора» — две. */
export const adrenalinePerCrit = actor => flagged(actor, "doubleAdrenaline").length ? 2 : 1;

/** Накопительный бонус урона «Отвара из суккуба» (+1 за каждый раунд боя). */
export async function succubusTurnTick(actor) {
  const effs = flagged(actor, "succubusStack");
  if (!effs.length) return [];
  const updates = [];
  const lines = [];
  for (const e of effs) {
    const next = (e.flags.vedmak.stacks ?? 0) + 1;
    updates.push({ _id: e.id, "system.changes": withChange(e, "system.fx.damage", next), "flags.vedmak.stacks": next });
    lines.push(`${e.name}: накопительный бонус урона +${next}.`);
  }
  if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
  return lines;
}

/** Конец боя: отвары «до конца боя» теряют накопленное. */
async function resetCombatStacks(combat) {
  const actors = new Set(combat.combatants.map(c => c.actor).filter(Boolean));
  await Promise.all([...actors].map(actor => {
    const updates = [];
    for (const e of new Set([...flagged(actor, "onHit"), ...flagged(actor, "onKill"), ...flagged(actor, "succubusStack")])) {
      if (!e.flags.vedmak.stacks) continue;
      if (e.flags.vedmak.onKill?.changes) continue; // «Пурга» держится, пока действует эликсир
      const update = { _id: e.id, "flags.vedmak.stacks": 0 };
      if (e.flags.vedmak.onHit || e.flags.vedmak.succubusStack) update["system.changes"] = withChange(e, "system.fx.damage", 0);
      if (e.flags.vedmak.onKill?.regen) update["flags.vedmak.regen"] = 0;
      updates.push(update);
    }
    return updates.length ? actor.updateEmbeddedDocuments("ActiveEffect", updates) : null;
  }));
}

export function registerAlchemyHooks() {
  // Невосприимчивость: статус просто не накладывается (кроме отравления от превышения порога токсичности)
  Hooks.on("preCreateActiveEffect", effect => {
    const actor = effect.parent;
    if (actor?.documentName !== "Actor" || !effect.statuses?.size) return;
    if (effect.flags?.vedmak?.toxicPoison) return;
    const immune = immuneStatuses(actor);
    const blocked = [...effect.statuses].filter(s => immune.has(s));
    if (!blocked.length) return;
    ui.notifications.info(`${actor.name}: невосприимчив — ${blocked.map(statusName).join(", ")}.`);
    return false;
  });
  // «Отвар из сирены»: при добровольной трате Вын восстанавливает столько же ПЗ (не выше Отдыха за раз);
  // падение Вын от входящего несмертельного урона/вытягивания, болезней (Чахотка) или снятия баффа не лечит.
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    if (options?.vedmakIncomingDamage || options?.vedmakNoSirenHeal
      || options?.vedmakDiseaseTick || options?.vedmakHpHandled
      || options?._vedmakConsumptionLoss > 0 || applyingDamageMessages?.size > 0) return;
    if (actor.statuses?.has("dead") || actor.statuses?.has("unconscious")) return;
    const nextSta = foundry.utils.getProperty(changes, "system.sta.value");
    if (typeof nextSta !== "number" || !flagged(actor, "sirenHeal").length) return;
    const prevSta = Number(actor.system.sta?.value ?? 0);
    if (nextSta >= prevSta) return;
    const nextHp = foundry.utils.getProperty(changes, "system.hp.value");
    const prevHp = Number(actor.system.hp?.value ?? 0);
    if (typeof nextHp === "number" && nextHp < prevHp && !options?.vedmakVoluntaryStaSpend) return;
    const staMax = Number(actor.system.sta?.max ?? prevSta);
    if (prevSta > staMax && nextSta === staMax && !options?.vedmakVoluntaryStaSpend) return;
    options._vdStaBefore = prevSta;
  });
  Hooks.on("updateActor", (actor, changes, options, userId) => {
    if (userId !== game.user.id || options._vdStaBefore === undefined) return;
    if (options?.vedmakIncomingDamage || options?.vedmakNoSirenHeal
      || options?.vedmakDiseaseTick || options?.vedmakHpHandled
      || options?._vedmakConsumptionLoss > 0 || applyingDamageMessages?.size > 0) return;
    const nextSta = foundry.utils.getProperty(changes, "system.sta.value");
    if (typeof nextSta !== "number") return;
    const spent = options._vdStaBefore - nextSta;
    if (spent <= 0 || !flagged(actor, "sirenHeal").length) return;
    const rec = Number(actor.system.derived?.rec ?? 0);
    const gain = Math.min(spent, rec);
    const curHp = Number(actor.system.hp?.value ?? 0);
    const maxHp = Number(actor.system.hp?.max ?? curHp);
    if (gain > 0 && curHp < maxHp) {
      actor.update({ "system.hp.value": Math.min(maxHp, curHp + gain) }, { vedmakNoSirenHeal: true })
        .catch(err => console.warn("vedmak | отвар сирены", err));
    }
  });
  // Зрение возвращает тот, кто снял эффект; при снятии poisoned — очищаем осиротевший poisonMeta;
  // окончание «Отвара из феникса» в «При смерти» — предупреждение о взрыве (кроме замены/«Белого мёда»).
  Hooks.on("deleteActiveEffect", (effect, options, userId) => {
    if (userId !== game.user.id) return;
    if (effect.flags?.vedmak?.visionPrev) {
      restoreVision(effect).catch(err => console.warn("vedmak | зрение токена", err));
    }
    if (effect.statuses?.has("poisoned") && effect.parent?.documentName === "Actor" && !effect.parent.statuses.has("poisoned")) {
      cleanPoisonMeta(effect.parent).catch(err => console.warn("vedmak | очистка poisonMeta", err));
    }
    if (effect.flags?.vedmak?.phoenixExplode && !options?.vedmakPhoenixSafe
      && effect.parent?.documentName === "Actor" && (effect.parent.system.hp?.value ?? 0) < 0) {
      ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: effect.parent }),
        content: `<div class="vedmak-card is-fumble"><header class="card-head"><div class="card-ident"><span class="card-name">Отвар из феникса: ВЗРЫВ!</span><span class="card-sub">${foundry.utils.escapeHTML(effect.parent.name)} при смерти</span></div></header><div class="card-body"><p>Действие Отвара из феникса закончилось в состоянии «При смерти» — персонаж мгновенно взрывается и погибает (<b>3d6 огня</b> по всем частям тела в радиусе 2 м + поджог)!</p></div></div>`
      }).catch(() => {});
    }
  });
  Hooks.on("deleteCombat", combat => {
    if (!game.users.activeGM?.isSelf) return;
    resetCombatStacks(combat).catch(err => console.error("vedmak | отвары", err));
    roundsToTime(combat).catch(err => console.error("vedmak | срок эффектов после боя", err));
  });
  // Срок вышел: v14 только помечает `duration.expired`. Вне боя зелья снимаем сразу — вместе
  // с ними уходят флаги и возвращается зрение; в бою их снимает начало хода с записью в чат (expireAlchemy).
  // spellBuff и leshenPenalty целиком обслуживаются в magic/timed.mjs (без дубля).
  Hooks.on("updateActiveEffect", (effect, changes) => {
    if (changes.duration?.expired !== true || !game.users.activeGM?.isSelf) return;
    const f = effect.flags?.vedmak ?? {};
    const actor = effect.parent;
    if (!f.alchemy || actor?.documentName !== "Actor" || inCombat(actor)) return;
    if (actor.effects.has(effect.id)) effect.delete().catch(() => {});
  });
}

/** Бой кончился: несошедший остаток раундов у зелий становится временем, а истёкшие снимаются. */
async function roundsToTime(combat) {
  for (const actor of new Set(combat.combatants.map(c => c.actor).filter(Boolean))) {
    const updates = actor.effects.filter(e => {
      const f = e.flags?.vedmak ?? {};
      return f.alchemy && f.timed?.rounds > 0;
    }).map(e => ({
      _id: e.id, "flags.vedmak.timed.rounds": 0,
      start: startNow(),
      duration: { ...roundsAsTime(e.flags.vedmak.timed.rounds), expired: false }
    }));
    if (updates.length) await actor.updateEmbeddedDocuments("ActiveEffect", updates);
    const expired = actor.effects.filter(e => {
      const f = e.flags?.vedmak ?? {};
      return f.alchemy
        && (e.duration?.expired || (f.timed?.pendingExpire && !(f.timed?.rounds > 0)));
    }).map(e => e.id);
    if (expired.length) await actor.deleteEmbeddedDocuments("ActiveEffect", expired).catch(() => {});
  }
}
