// Развитие персонажа за Очки Улучшения (корник стр. 59–61, 124).
//  • Навык: новый — 1 О.У, дальше — текущий уровень; сложный — вдвое дороже; максимум 10.
//  • Параметр: текущее значение × 10; максимум 10.
//  • Способности древа — как навыки; следующая открывается после 5 очков в предыдущей.
//  • Магия: 10/20/30/40 О.У по уровню, плюс время и проверки обучения.

import { SKILLS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { CREATION, MAGIC_ACCESS, MAGIC_LEARNING, HEX_DANGER_LEVEL, skillStepCost, skillCost, statStepCost, abilityBonus, witcherSchools } from "../config/character.mjs";
import { levelLabel } from "../config/magic.mjs";
import { postCard, refuse, esc } from "../util.mjs";
import { setPowerValue, powerGrowsByIp, powerIsHard } from "./race-powers.mjs";
import { ALLOW_IP_UPDATE } from "../documents/actor.mjs";

const { DialogV2 } = foundry.applications.api;
const IP_LOG_LIMIT = 20;
const IP_IN_FLIGHT = new Set();

/** Журнал последних трат О.У (до 20 записей, PLAN 4.366). */
export function getIpLog(actor) {
  const raw = actor?.getFlag?.("vedmak", "ipLog");
  return Array.isArray(raw) ? raw.filter(e => e && typeof e === "object") : [];
}

function appendIpLog(actor, entry) {
  return [...getIpLog(actor), { id: foundry.utils.randomID(), ts: Date.now(), ...entry }].slice(-IP_LOG_LIMIT);
}

/** Что можно улучшить и за сколько. Возвращает {label, from, to, cost, error?}. */
export function skillOffer(actor, key) {
  const def = SKILLS[key];
  const from = actor.system.skills[key]?.value ?? 0;
  const out = { label: def.label, from, to: from + 1, cost: skillStepCost(from, def.difficult) };
  if (from >= CREATION.skillCap) out.error = `Навык уже на максимуме (${CREATION.skillCap}).`;
  return out;
}

/**
 * Постоянные поправки параметра для развития: расы, школы ведьмака и эффекта «Жизненный путь», пределы — расы и школы
 * (так же, как в `prepareDerivedData` модели персонажа: цикл по `race.mods` и `school.mods`). Зелья, раны и перегруз
 * не в счёт: от них цена не должна прыгать. Ни одно поле модели так не считается (`raw` включает и временные эффекты).
 * @returns {{bonus:number, cap:(number|undefined), floor:(number|undefined), at:(base:number)=>number}}
 *   `at(основа)` — нынешнее значение при такой основе (с поправками и пределами).
 */
function statParts(actor, key) {
  const sys = actor.system;
  let bonus = 0, cap, floor;
  const school = witcherSchools()[sys.details?.school] ?? {};
  for (const { target, value: v } of [...(sys.race?.system.mods ?? []), ...(school.mods ?? [])]) {
    const [group, k] = String(target).split(".");
    if (k !== key) continue;
    if (group === "stats") bonus += Number(v) || 0;
    else if (group === "cap") cap = Math.min(cap ?? Infinity, v);
    else if (group === "floor") floor = Math.max(floor ?? -Infinity, v);
  }
  for (const effect of actor.effects) {
    if (effect.disabled || !effect.getFlag("vedmak", "lifepath")) continue;
    for (const c of effect.system?.changes ?? []) {
      if (c.key === `system.stats.${key}.mod`) bonus += Number(c.value) || 0;
    }
  }
  const at = base => {
    let value = base + bonus;
    if (cap !== undefined) value = Math.min(value, cap);
    if (floor !== undefined) value = Math.max(value, floor);
    return Math.max(0, value);
  };
  return { bonus, cap, floor, at };
}

/**
 * Повышение параметра всегда поднимает НЫНЕШНЕЕ значение ровно на 1, а стоит оно «нынешнее × 10» (стр. 59).
 * Основа поднимается ровно настолько, чтобы это вышло: у ведьмака Эмп 3 − 4 упирается в нижний предел 1, и
 * прибавка к основе на 1 ничего бы не дала — поэтому основа прыгает до первого значения, где Эмп стал 2.
 * Предел книги (10) относится к купленной основе, а не к итогу: расовая прибавка Реа и Лвк ведьмака идёт сверху
 * (стр. 22 — «можно выше 10»), потому у ведьмака Реа и Лвк покупаются до 10 основы, то есть до 11 итога.
 */
export function statOffer(actor, key) {
  const { cap, at } = statParts(actor, key);
  const base = actor.system.stats[key]?.base ?? 0;
  const from = at(base);
  const out = { label: STATS[key].label, from, to: from + 1, cost: statStepCost(from) };
  // Первая основа, при которой нынешнее значение вырастет ровно до from + 1 (пределы расы могут «съедать» шаги)
  let next = base + 1;
  while (at(next) <= from && next < base + 20) next++;
  out.base = next;
  if (base >= CREATION.statCap) out.error = `Параметр уже на максимуме (${CREATION.statCap}).`;
  else if (cap !== undefined && from >= cap) out.error = `Раса не даёт поднять параметр выше ${cap}.`;
  else if (at(next) <= from) out.error = "Параметр не удаётся поднять: мешают пределы расы.";
  else if (next > CREATION.statCap) out.error = `Параметр уже на максимуме (${CREATION.statCap}).`;
  else out.to = at(next);
  return out;
}

export function definingOffer(actor) {
  const prof = actor.system.profession;
  if (!prof) return { error: "У персонажа нет профессии." };
  const from = prof.system.definingSkill.value;
  const out = { label: prof.system.definingSkill.name || "Определяющий навык", from, to: from + 1, cost: skillStepCost(from) };
  if (from >= CREATION.skillCap) out.error = `Навык уже на максимуме (${CREATION.skillCap}).`;
  return out;
}

export function abilityOffer(actor, branch, index) {
  const prof = actor.system.profession;
  const ab = prof?.system.ability(branch, index);
  if (!ab) return { error: "Способность не найдена." };
  const from = ab.value;
  const out = { label: ab.name, from, to: from + 1, cost: skillStepCost(from) };
  if (from >= CREATION.skillCap) out.error = `Способность уже на максимуме (${CREATION.skillCap}).`;
  else if (!prof.system.isUnlocked(branch, index)) {
    const prev = index === 0 ? prof.system.definingSkill.name : prof.system.ability(branch, index - 1).name;
    out.error = `Сначала вложите 5 очков в «${prev}».`;
  }
  return out;
}

/**
 * Вампирский навык (навык роли, Превращение, Сопротивление Жажде крови) за О.У. по правилам корника: цена — текущий
 * уровень, сложный — вдвое («Высший вампир», «Вампирские навыки»). Навыки древа своих уровней не имеют — у них нет цены.
 */
export function powerOffer(actor, key) {
  const p = actor.system.race?.system.powers?.find(x => x.key === key);
  if (!p) return { error: "Навык не найден." };
  if (!powerGrowsByIp(p)) return { error: "Этот навык не растёт за О.У." };
  const from = Number(p.value) || 0;
  const max = Number(p.max) || CREATION.skillCap;
  const out = { label: p.name, from, to: from + 1, cost: skillStepCost(from, powerIsHard(p)) };
  if (from >= max) out.error = `Навык уже на максимуме (${max}).`;
  return out;
}

/** Подтвердить трату, списать О.У, применить изменение и написать в чат. */
async function spend(actor, offerFn, apply, { skipConfirm = false, kind = "", actorPatch = null, logEntry = null } = {}) {
  if (!actor?.isOwner && !game.user?.isGM) return refuse("Развивать персонажа может его владелец или ведущий.");
  const lockKey = actor.uuid || actor.id;
  if (lockKey && IP_IN_FLIGHT.has(lockKey)) return null;
  if (lockKey) IP_IN_FLIGHT.add(lockKey);
  try {
    const offer = typeof offerFn === "function" ? offerFn() : offerFn;
    if (offer.error) return refuse(offer.error);
    let ip = actor.system.improvementPoints.value;
    if (ip < offer.cost) {
      return refuse(`Не хватает О.У: нужно ${offer.cost}, есть ${ip}.`);
    }
    if (!skipConfirm) {
      const ok = await DialogV2.confirm({
        classes: ["vedmak", "vedmak-dialog"],
        window: { title: "Развитие" },
        content: `<p><b>${esc(offer.label)}</b>: ${offer.from} → ${offer.to}</p><p>Стоимость: <b>${offer.cost} О.У</b> (осталось ${ip - offer.cost}).</p>`
      });
      if (!ok) return null;
    }
    // Повторно проверяем предложение и О.У после окна, чтобы параллельные окна не списали дважды или сверх предела
    const fresh = typeof offerFn === "function" ? offerFn() : offer;
    if (fresh.error) return refuse(fresh.error);
    if (fresh.from !== offer.from || fresh.cost !== offer.cost) {
      return refuse("Параметр или навык успел измениться — откройте повышение заново.");
    }
    ip = actor.system.improvementPoints.value;
    if (ip < fresh.cost) return refuse(`Не хватает О.У: нужно ${fresh.cost}, есть ${ip}.`);
    const left = ip - fresh.cost;
    const entry = logEntry ? {
      label: `${kind ? `${kind}: ` : ""}${fresh.label} (${fresh.from} → ${fresh.to})`,
      cost: fresh.cost,
      prevIp: ip,
      ...logEntry(fresh)
    } : null;
    const logPatch = entry ? { "flags.vedmak.ipLog": appendIpLog(actor, entry) } : {};
    if (actorPatch) {
      await actor.update({ ...actorPatch(fresh), "system.improvementPoints.value": left, ...logPatch }, { [ALLOW_IP_UPDATE]: true });
    } else {
      await apply(fresh);
      await actor.update({ "system.improvementPoints.value": left, ...logPatch }, { [ALLOW_IP_UPDATE]: true });
    }
    await postCard(actor, "Развитие", `<p>${kind ? `${kind}: ` : ""}<b>${esc(fresh.label)}</b> ${fresh.from} → ${fresh.to}</p>
      <p class="hint">Потрачено ${fresh.cost} О.У, осталось ${left}.</p>`, { icon: "fa-solid fa-arrow-up-right-dots", cls: "advancement" });
    return true;
  } finally {
    if (lockKey) IP_IN_FLIGHT.delete(lockKey);
  }
}

export function improveSkill(actor, key, opts) {
  return spend(actor, () => skillOffer(actor, key), null, {
    ...opts, kind: "Навык",
    actorPatch: fresh => ({ [`system.skills.${key}.value`]: fresh.to }),
    logEntry: fresh => ({ prevPath: `system.skills.${key}.value`, prevVal: fresh.from })
  });
}

export function improveStat(actor, key, opts) {
  return spend(actor, () => statOffer(actor, key), null, {
    ...opts, kind: "Параметр",
    actorPatch: fresh => ({ [`system.stats.${key}.base`]: fresh.base }),
    logEntry: () => ({ prevPath: `system.stats.${key}.base`, prevVal: actor.system.stats[key]?.base ?? 0 })
  });
}

export function improveDefining(actor, opts) {
  return spend(actor, () => definingOffer(actor),
    fresh => actor.system.profession.update({ "system.definingSkill.value": fresh.to }), {
      ...opts, kind: "Определяющий навык",
      logEntry: fresh => ({ prevPath: "item.defining", prevVal: fresh.from, itemId: actor.system.profession?.id ?? "" })
    });
}

export function improveAbility(actor, branch, index, opts) {
  return spend(actor, () => abilityOffer(actor, branch, index),
    fresh => setAbilityValue(actor.system.profession, branch, index, fresh.to), {
      ...opts, kind: "Способность древа",
      logEntry: fresh => ({
        prevPath: "item.ability",
        prevVal: fresh.from,
        itemId: actor.system.profession?.id ?? "",
        branch,
        branchName: actor.system.profession?.system?.branches?.[branch]?.name ?? "",
        index
      })
    });
}

export function improvePower(actor, key, opts) {
  return spend(actor, () => powerOffer(actor, key),
    fresh => setPowerValue(actor.system.race, key, fresh.to), {
      ...opts, kind: "Вампирский навык",
      logEntry: fresh => ({ prevPath: "item.power", prevVal: fresh.from, itemId: actor.system.race?.id ?? "", powerKey: key })
    });
}

function formatAbilityMechanic(mechanic, value) {
  if (!mechanic) return "";
  const b = abilityBonus(mechanic, value);
  if (b.vigor !== undefined) return `+${b.vigor} Энергии`;
  if (b.toxicity !== undefined) return `+${b.toxicity}% порога токсичности`;
  return "";
}

/**
 * Спланировать развитие узла древа профессии до `desiredRank`, включая всю цепочку требований порога 5+
 * (определяющий навык → ступень I → ступень II → цель).
 * @param {Actor} actor
 * @param {{kind:"defining"}|{kind:"ability", branch:number, index:number}} target
 * @param {number|null} [desiredRank]
 */
export function planProfessionTarget(actor, target, desiredRank = null) {
  const prof = actor?.system?.profession;
  const ipHave = Math.max(0, Number(actor?.system?.improvementPoints?.value ?? 0));
  if (!prof || !target) {
    return {
      valid: false, atMax: false, error: "У персонажа нет профессии или цели развития.",
      target: target ?? null, targetLabel: "", currentRank: 0, desiredRank: 0,
      steps: [], totalCost: 0, ipHave, ipAfter: ipHave, canAfford: false, missingIp: 0,
      statAbbr: "", statValue: null, baseBefore: null, baseAfter: null,
      formulaBefore: "", formulaAfter: "", mechanicBefore: "", mechanicAfter: ""
    };
  }
  const ps = prof.system;
  const ds = ps.definingSkill ?? {};
  const branches = ps.branches ?? [];
  const cap = CREATION.skillCap ?? 10;

  let currentRank = 0;
  let targetLabel = "";
  let statKey = "";
  let mechanic = "";
  let bi = null;
  let ai = null;

  if (target.kind === "defining") {
    currentRank = Math.max(0, Math.trunc(Number(ds.value) || 0));
    targetLabel = ds.name || "Определяющий навык";
    statKey = ds.stat || "";
    mechanic = ds.mechanic || "";
  } else if (target.kind === "ability") {
    bi = Number(target.branch);
    ai = Number(target.index);
    const ab = Number.isInteger(bi) && Number.isInteger(ai) ? ps.ability(bi, ai) : null;
    if (!ab) {
      return {
        valid: false, atMax: false, error: "Способность не найдена.",
        target, targetLabel: "", currentRank: 0, desiredRank: 0,
        steps: [], totalCost: 0, ipHave, ipAfter: ipHave, canAfford: false, missingIp: 0,
        statAbbr: "", statValue: null, baseBefore: null, baseAfter: null,
        formulaBefore: "", formulaAfter: "", mechanicBefore: "", mechanicAfter: ""
      };
    }
    currentRank = Math.max(0, Math.trunc(Number(ab.value) || 0));
    targetLabel = ab.name || "Способность";
    statKey = ab.stat || "";
    mechanic = ab.mechanic || "";
  } else {
    return {
      valid: false, atMax: false, error: "Неизвестный тип цели развития.",
      target, targetLabel: "", currentRank: 0, desiredRank: 0,
      steps: [], totalCost: 0, ipHave, ipAfter: ipHave, canAfford: false, missingIp: 0,
      statAbbr: "", statValue: null, baseBefore: null, baseAfter: null,
      formulaBefore: "", formulaAfter: "", mechanicBefore: "", mechanicAfter: ""
    };
  }

  const statAbbr = statKey ? (STATS[statKey]?.abbr ?? "") : "";
  const statValue = statKey ? Number(actor.system?.stats?.[statKey]?.effective ?? 0) : null;
  const baseBefore = statKey ? statValue + currentRank : null;
  const formulaBefore = statKey ? `1d10 + ${statAbbr} ${statValue} + ${currentRank} = ${baseBefore}` : "Пассивная";
  const mechanicBefore = formatAbilityMechanic(mechanic, currentRank);

  if (currentRank >= cap) {
    return {
      valid: false, atMax: true, error: `Уже на максимуме (${cap}).`,
      target: target.kind === "defining" ? { kind: "defining" } : { kind: "ability", branch: bi, index: ai },
      targetLabel, currentRank, desiredRank: cap,
      steps: [], totalCost: 0, ipHave, ipAfter: ipHave, canAfford: false, missingIp: 0,
      statAbbr, statValue, baseBefore, baseAfter: baseBefore,
      formulaBefore, formulaAfter: formulaBefore, mechanicBefore, mechanicAfter: mechanicBefore
    };
  }

  const rawWanted = desiredRank === null || desiredRank === undefined || Number.isNaN(Number(desiredRank))
    ? currentRank + 1
    : Math.trunc(Number(desiredRank));
  const clampedRank = Math.max(currentRank + 1, Math.min(cap, rawWanted));

  const steps = [];
  if (target.kind === "ability") {
    const defCur = Math.max(0, Math.trunc(Number(ds.value) || 0));
    if (defCur < 5) {
      steps.push({
        kind: "defining", branch: null, index: null,
        name: ds.name || "Определяющий навык",
        from: defCur, to: 5, cost: skillCost(defCur, 5), isPrereq: true
      });
    }
    const brAbilities = branches[bi]?.abilities ?? [];
    for (let k = 0; k < ai; k++) {
      const prevAb = brAbilities[k];
      if (!prevAb) continue;
      const prevCur = Math.max(0, Math.trunc(Number(prevAb.value) || 0));
      if (prevCur < 5) {
        steps.push({
          kind: "ability", branch: bi, index: k,
          name: prevAb.name || `Ступень ${k + 1}`,
          from: prevCur, to: 5, cost: skillCost(prevCur, 5), isPrereq: true
        });
      }
    }
  }
  steps.push({
    kind: target.kind,
    branch: target.kind === "ability" ? bi : null,
    index: target.kind === "ability" ? ai : null,
    name: targetLabel,
    from: currentRank,
    to: clampedRank,
    cost: skillCost(currentRank, clampedRank),
    isPrereq: false
  });

  const totalCost = steps.reduce((sum, st) => sum + st.cost, 0);
  const ipAfter = ipHave - totalCost;
  const canAfford = ipHave >= totalCost;
  const missingIp = Math.max(0, totalCost - ipHave);
  const baseAfter = statKey ? statValue + clampedRank : null;
  const formulaAfter = statKey ? `1d10 + ${statAbbr} ${statValue} + ${clampedRank} = ${baseAfter}` : "Пассивная";
  const mechanicAfter = formatAbilityMechanic(mechanic, clampedRank);

  return {
    valid: true, atMax: false, error: "",
    target: target.kind === "defining" ? { kind: "defining" } : { kind: "ability", branch: bi, index: ai },
    targetLabel, currentRank, desiredRank: clampedRank,
    steps, totalCost, ipHave, ipAfter, canAfford, missingIp,
    statAbbr, statValue, baseBefore, baseAfter,
    formulaBefore, formulaAfter, mechanicBefore, mechanicAfter
  };
}

/**
 * Атомарно выполнить запланированное развитие древа профессии (все требования + цель),
 * списать О.У, записать единую откатываемую запись `item.profBatch` и отправить карточку в чат.
 */
export async function improveProfessionPlan(actor, target, desiredRank, { skipConfirm = false } = {}) {
  if (!actor?.isOwner && !game.user?.isGM) return refuse("Развивать персонажа может его владелец или ведущий.");
  const lockKey = actor.uuid || actor.id;
  if (lockKey && IP_IN_FLIGHT.has(lockKey)) return null;
  if (lockKey) IP_IN_FLIGHT.add(lockKey);
  try {
    const plan = planProfessionTarget(actor, target, desiredRank);
    if (!plan.valid) return refuse(plan.error || "Невозможно выполнить план развития.");
    if (!plan.canAfford) return refuse(`Не хватает О.У: нужно ${plan.totalCost}, есть ${plan.ipHave}.`);

    if (!skipConfirm) {
      const rows = plan.steps.map(st =>
        `<li>${st.isPrereq ? '<span class="hint">[порог 5+]</span> ' : ""}<b>${esc(st.name)}</b>: ${st.from} → ${st.to} (${st.cost} О.У)</li>`
      ).join("");
      const ok = await DialogV2.confirm({
        classes: ["vedmak", "vedmak-dialog"],
        window: { title: "Развитие профессии" },
        content: `<p>Прокачать <b>${esc(plan.targetLabel)}</b> до ранга <b>${plan.desiredRank}</b>?</p>
          <ul>${rows}</ul>
          <p>Итого: <b>${plan.totalCost} О.У</b> (останется ${plan.ipAfter}).</p>`
      });
      if (!ok) return null;
    }

    // Повторная проверка после диалога подтверждения (защита от двойного списания и устаревшего плана)
    const fresh = planProfessionTarget(actor, target, desiredRank);
    if (!fresh.valid) return refuse(fresh.error || "Состояние профессии изменилось — откройте план заново.");
    if (fresh.totalCost !== plan.totalCost || fresh.currentRank !== plan.currentRank || fresh.desiredRank !== plan.desiredRank) {
      return refuse("Древо профессии успело измениться — откройте план заново.");
    }
    if (!fresh.canAfford) return refuse(`Не хватает О.У: нужно ${fresh.totalCost}, есть ${fresh.ipHave}.`);

    const prof = actor.system.profession;
    if (!prof) return refuse("У персонажа нет профессии.");
    const profObj = prof.system.toObject();
    const prevDefining = Math.max(0, Math.trunc(Number(prof.system.definingSkill?.value) || 0));
    const prevBranches = foundry.utils.deepClone(profObj.branches ?? []);
    const prevAltBranches = foundry.utils.deepClone(profObj.altBranches ?? []);

    let nextDefining = prevDefining;
    const nextBranches = foundry.utils.deepClone(prevBranches);
    let branchesChanged = false;
    for (const st of fresh.steps) {
      if (st.kind === "defining") {
        nextDefining = st.to;
      } else if (st.kind === "ability" && nextBranches[st.branch]?.abilities?.[st.index]) {
        nextBranches[st.branch].abilities[st.index].value = st.to;
        branchesChanged = true;
      }
    }

    const profPatch = {};
    if (nextDefining !== prevDefining) profPatch["system.definingSkill.value"] = nextDefining;
    if (branchesChanged) profPatch["system.branches"] = nextBranches;

    const entry = {
      label: fresh.steps.length > 1
        ? `Древо профессии: ${fresh.targetLabel} → ${fresh.desiredRank} (${fresh.steps.length} шагов)`
        : `Древо профессии: ${fresh.targetLabel} (${fresh.currentRank} → ${fresh.desiredRank})`,
      cost: fresh.totalCost,
      prevIp: fresh.ipHave,
      prevPath: "item.profBatch",
      itemId: prof.id,
      prevDefining,
      prevBranches,
      prevAltBranches
    };

    if (Object.keys(profPatch).length) await prof.update(profPatch);
    await actor.update(
      { "system.improvementPoints.value": fresh.ipAfter, "flags.vedmak.ipLog": appendIpLog(actor, entry) },
      { [ALLOW_IP_UPDATE]: true }
    );

    const summaryRows = fresh.steps.map(st =>
      `<li>${st.isPrereq ? "<em>порог:</em> " : ""}<b>${esc(st.name)}</b> ${st.from} → ${st.to} (${st.cost} О.У)</li>`
    ).join("");
    await postCard(
      actor,
      "Развитие профессии",
      `<p><b>${esc(fresh.targetLabel)}</b> → ранг <b>${fresh.desiredRank}</b></p>
       <ul>${summaryRows}</ul>
       <p class="hint">Потрачено ${fresh.totalCost} О.У, осталось ${fresh.ipAfter}.</p>`,
      { icon: "fa-solid fa-sitemap", cls: "advancement" }
    );
    return fresh;
  } finally {
    if (lockKey) IP_IN_FLIGHT.delete(lockKey);
  }
}

const ALLOWED_IP_UNDO_SYS = /^system\.(skills\.[a-zA-Z0-9_]+\.value|stats\.[a-zA-Z0-9_]+\.base)$/;
const ALLOWED_IP_UNDO_ITEM = new Set(["item.defining", "item.ability", "item.profBatch", "item.power", "item.spell"]);

/**
 * Отменить последнюю трату О.У из журнала `flags.vedmak.ipLog`: вернуть предыдущее значение
 * параметра/навыка/способности/магии и возвратить потраченные О.У.
 */
export async function undoLastIpSpend(actor, { skipConfirm = false } = {}) {
  if (!actor?.isOwner && !game.user?.isGM) return refuse("Отменять трату О.У может владелец персонажа или ведущий.");
  const lockKey = actor.uuid || actor.id;
  if (lockKey && IP_IN_FLIGHT.has(lockKey)) return null;
  if (lockKey) IP_IN_FLIGHT.add(lockKey);
  try {
    const log = getIpLog(actor);
    if (!log.length) return refuse("Нет записей трат О.У для отмены.");
    const entry = log[log.length - 1];
    const cost = Number(entry.cost);
    if (!Number.isInteger(cost) || cost <= 0 || cost > 500) {
      return refuse("Запись траты О.У повреждена и не может быть отменена.");
    }
    const isSysPath = typeof entry.prevPath === "string" && ALLOWED_IP_UNDO_SYS.test(entry.prevPath);
    const isItemPath = typeof entry.prevPath === "string" && ALLOWED_IP_UNDO_ITEM.has(entry.prevPath);
    if (!isSysPath && !isItemPath) {
      return refuse("Недопустимый тип записи в журнале трат О.У.");
    }
    if (!skipConfirm) {
      const ok = await DialogV2.confirm({
        classes: ["vedmak", "vedmak-dialog"],
        window: { title: "Отмена траты О.У" },
        content: `<p>Отменить последнюю трату: <b>${esc(entry.label || "развитие")}</b>?</p><p>Будет возвращено <b>+${cost} О.У</b> и восстановлено прежнее значение.</p>`
      });
      if (!ok) return null;
    }
    const freshLog = getIpLog(actor);
    if (!freshLog.length || freshLog[freshLog.length - 1]?.id !== entry.id) {
      return refuse("Журнал трат уже изменился — повторите попытку.");
    }
    const nextLog = freshLog.slice(0, -1);
    const curIp = Number(actor.system.improvementPoints?.value ?? 0);
    const nextIp = curIp + cost;

    if (isSysPath) {
      const prevNum = Math.max(0, Math.min(20, Math.trunc(Number(entry.prevVal) || 0)));
      await actor.update(
        { [entry.prevPath]: prevNum, "system.improvementPoints.value": nextIp, "flags.vedmak.ipLog": nextLog },
        { [ALLOW_IP_UPDATE]: true }
      );
    } else {
      // Проверяем существование целевого документа ДО возврата О.У, а журнал снимаем атомарно ДО мутации предмета
      let targetDoc = null;
      if (entry.prevPath === "item.defining" || entry.prevPath === "item.ability" || entry.prevPath === "item.profBatch") {
        targetDoc = (entry.itemId && actor.items.get(entry.itemId)) || actor.system.profession;
        if (entry.prevPath === "item.profBatch" && !Array.isArray(entry.prevBranches)) targetDoc = null;
      } else if (entry.prevPath === "item.power") {
        targetDoc = ((entry.itemId && actor.items.get(entry.itemId)) || actor.system.race);
        if (!entry.powerKey) targetDoc = null;
      } else if (entry.prevPath === "item.spell" && entry.spellName) {
        targetDoc = [...actor.items].reverse().find(i =>
          i.type === "spell" && i.name === entry.spellName && (!entry.spellKind || i.system?.kind === entry.spellKind)
        ) ?? null;
      }
      if (!targetDoc) {
        return refuse("Связанный предмет не найден на персонаже — отмена траты О.У невозможна.");
      }
      await actor.update(
        { "flags.vedmak.ipLog": nextLog, "system.improvementPoints.value": nextIp },
        { [ALLOW_IP_UPDATE]: true }
      );
      if (entry.prevPath === "item.defining") {
        await targetDoc.update({ "system.definingSkill.value": Math.max(0, Number(entry.prevVal) || 0) });
      } else if (entry.prevPath === "item.ability") {
        const profObj = targetDoc.system.toObject();
        const bName = String(entry.branchName ?? "");
        const prevVal = Math.max(0, Number(entry.prevVal) || 0);
        if (!bName || profObj.branches?.[entry.branch]?.name === bName) {
          await setAbilityValue(targetDoc, entry.branch, entry.index, prevVal);
        } else {
          const bi = (profObj.branches ?? []).findIndex(b => b?.name === bName);
          if (bi >= 0 && profObj.branches[bi]?.abilities?.[entry.index]) {
            profObj.branches[bi].abilities[entry.index].value = prevVal;
            await targetDoc.update({ "system.branches": profObj.branches });
          } else {
            const ai = (profObj.altBranches ?? []).findIndex(b => b?.name === bName);
            if (ai >= 0 && profObj.altBranches[ai]?.abilities?.[entry.index]) {
              profObj.altBranches[ai].abilities[entry.index].value = prevVal;
              await targetDoc.update({ "system.altBranches": profObj.altBranches });
            } else {
              await setAbilityValue(targetDoc, entry.branch, entry.index, prevVal);
            }
          }
        }
      } else if (entry.prevPath === "item.profBatch") {
        const nextBranches = foundry.utils.deepClone(entry.prevBranches);
        let nextAlt = null;
        if (Array.isArray(entry.prevAltBranches)) {
          nextAlt = foundry.utils.deepClone(entry.prevAltBranches);
        } else {
          // Совместимость со старыми записями ipLog без prevAltBranches: если после траты делали swapBranch,
          // возвращаем вытесненную ветвь обратно в altBranches, чтобы не удалить её и не задвоить старую.
          const curObj = targetDoc.system.toObject();
          const curBranches = curObj.branches ?? [];
          const curAlt = foundry.utils.deepClone(curObj.altBranches ?? []);
          let swapped = false;
          for (let bi = 0; bi < nextBranches.length; bi++) {
            const wantName = nextBranches[bi]?.name;
            const curB = curBranches[bi];
            if (!wantName || !curB || curB.name === wantName) continue;
            const ai = curAlt.findIndex(a => a?.name === wantName);
            if (ai >= 0) {
              curAlt[ai] = {
                name: curB.name,
                source: curB.source || targetDoc.system.source?.book || "",
                extra: curB.extra ?? "",
                abilities: curB.abilities
              };
              swapped = true;
            }
          }
          if (swapped) nextAlt = curAlt;
        }
        await targetDoc.update({
          "system.definingSkill.value": Math.max(0, Math.min(CREATION.skillCap, Math.trunc(Number(entry.prevDefining) || 0))),
          "system.branches": nextBranches,
          ...(nextAlt !== null ? { "system.altBranches": nextAlt } : {})
        });
      } else if (entry.prevPath === "item.power") {
        await setPowerValue(targetDoc, entry.powerKey, Number(entry.prevVal) || 0);
      } else if (entry.prevPath === "item.spell") {
        await targetDoc.delete();
      }
    }
    await postCard(actor, "Отмена траты О.У",
      `<p>Отменено: <b>${esc(entry.label || "развитие")}</b>.</p><p class="hint">Возвращено +${cost} О.У, теперь ${nextIp}.</p>`,
      { icon: "fa-solid fa-rotate-left", cls: "advancement" });
    ui.notifications.info(`${actor.name}: отменено «${entry.label}», возвращено +${cost} О.У.`);
    return entry;
  } finally {
    if (lockKey) IP_IN_FLIGHT.delete(lockKey);
  }
}

/** Записать значение способности (массивы в данных обновляются целиком). */
export function setAbilityValue(profession, branch, index, value) {
  const branches = profession.system.toObject().branches;
  if (!branches[branch]?.abilities[index]) return null;
  branches[branch].abilities[index].value = Math.max(0, Number(value) || 0);
  return profession.update({ "system.branches": branches });
}

/** Начислить О.У (ведущий, стр. 59). */
export async function grantImprovementPoints(actor) {
  if (!game.user?.isGM) return refuse("Начислять Очки Улучшения может только ведущий.");
  const amount = await DialogV2.wait({
    window: { title: "Начислить О.У" },
    classes: ["vedmak", "vedmak-dialog"],
    content: `<div class="vedmak-roll-dialog">
      <div class="form-group"><label>Сколько О.У</label><input type="number" name="amount" value="1" autofocus></div>
      <div class="form-group"><label>За что</label><input type="text" name="reason" value=""></div>
      <p class="hint">Не рекомендуется давать одному игроку больше 6 О.У за партию.</p></div>`,
    buttons: [{ action: "ok", label: "Начислить", default: true,
      callback: (e, b) => ({ amount: Number(b.form.elements.amount.value) || 0, reason: b.form.elements.reason.value.trim() }) },
      { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (!amount || amount === "cancel" || !amount.amount) return;
  const ip = actor.system.improvementPoints;
  await actor.update(
    { "system.improvementPoints.value": ip.value + amount.amount, "system.improvementPoints.total": ip.total + Math.max(0, amount.amount) },
    { [ALLOW_IP_UPDATE]: true }
  );
  await postCard(actor, "Очки Улучшения",
    `<p><b>${esc(actor.name)}</b> получает ${amount.amount} О.У${amount.reason ? ` — ${esc(amount.reason)}` : ""}.</p>`,
    { icon: "fa-solid fa-star", cls: "advancement" });
}

/* --------------------------------- Магия --------------------------------- */

/** Уровень изучения заклинания (порча — по опасности). */
export function learningLevel(spell) {
  const s = spell.system;
  if (s.kind === "hex") return HEX_DANGER_LEVEL[String(s.danger).toLowerCase()] ?? s.level ?? "novice";
  return s.level ?? "novice";
}

/**
 * Профессии из дополнений и фанатских книг (Исток, Ведьма, Друид, Маг воды…): корник их не знает, поэтому виды
 * магии берутся из стартовой квоты профессии; без квоты — любая магия, кроме даров и вампирской (критерий книги
 * один — Энергия больше 0, стр. 124).
 */
function bookMagicAccess(actor) {
  if (!actor.system.professionKey) return null;
  const quota = actor.items.find(i => i.type === "profession")?.system.magicQuota ?? {};
  const kinds = ["spell", "invocation", "ritual", "hex", "sign"];
  const fromQuota = kinds.filter(k => quota[k] > 0 || (k === "sign" && quota.allBasicSigns));
  return fromQuota.length ? fromQuota : kinds;
}

/**
 * Можно ли изучить: Энергия больше 0; маги — заклинания, ритуалы, порча, знаки;
 * жрецы — инвокации, ритуалы, порча, знаки; ведьмаки — только знаки (стр. 124).
 * Магический дар («Том Хаоса», стр. 74) не учат: его даёт ведущий при создании персонажа.
 */
export function learningCheck(actor, spell) {
  const kind = spell.system.kind;
  const key = actor.system.professionKey;
  if (kind === "gift") return "Магический дар не изучают: его даёт ведущий при создании персонажа.";
  if (!(actor.system.derived?.vigor > 0)) return "Энергия персонажа равна 0 — он не может изучать магию.";
  const access = MAGIC_ACCESS[key] ?? bookMagicAccess(actor);
  if (!access) return "Профессия персонажа не позволяет изучать магию.";
  if (!access.includes(kind)) return `${actor.system.profession.name} не может изучать: ${CONFIG.VEDMAK.MAGIC_KINDS[kind]}.`;
  return "";
}

/**
 * Спросить, изучать ли перетащенное заклинание за О.У или просто добавить.
 * Если передан `createSpell`, создаёт заклинание ДО списания О.У (и откатывает при сбое списания).
 * @returns {Promise<"learn"|"add"|null>}
 */
export async function learnSpellDialog(actor, spell, { createSpell = null } = {}) {
  if (!actor?.isOwner && !game.user?.isGM) return refuse("Изучать магию может владелец персонажа или ведущий.");
  const lockKey = actor.uuid || actor.id;
  if (lockKey && IP_IN_FLIGHT.has(lockKey)) return null;
  if (lockKey) IP_IN_FLIGHT.add(lockKey);
  try {
    const level = learningLevel(spell);
    const cfg = MAGIC_LEARNING[level] ?? MAGIC_LEARNING.novice;
    const problem = learningCheck(actor, spell);
    const ip = actor.system.improvementPoints.value;
    const kindLabel = CONFIG.VEDMAK.MAGIC_KINDS[spell.system.kind];
    const skill = SKILLS[CONFIG.VEDMAK.MAGIC_SKILL[spell.system.kind] ?? "spellCasting"].label;
    const content = `<div class="vedmak-roll-dialog learn-spell">
      <p><b>${esc(spell.name)}</b> — ${kindLabel}, ${levelLabel(spell.system.kind, spell.system.level)}${spell.system.kind === "hex" ? ` (опасность: ${esc(spell.system.danger || "—")})` : ""}</p>
      <ul class="parts">
        <li><span>Стоимость</span><b>${cfg.ip} О.У</b></li>
        <li><span>Время изучения</span><b>${cfg.time}</b></li>
        <li><span>Проверки: ${skill}</span><b>${cfg.checks} × СЛ ${cfg.dc}</b></li>
        <li><span>Есть О.У</span><b>${ip}</b></li>
      </ul>
      <p class="hint">Нужен наставник или книга. За каждый провал проверки обучение затягивается на день.</p>
      ${problem ? `<p class="warning">${esc(problem)}</p>` : ""}</div>`;
    const buttons = [];
    if (!problem && ip >= cfg.ip) buttons.push({ action: "learn", label: `Изучить (−${cfg.ip} О.У)`, default: true });
    buttons.push({ action: "add", label: "Просто добавить", default: !!problem || ip < cfg.ip });
    buttons.push({ action: "cancel", label: "Отмена" });
    const choice = await DialogV2.wait({
      window: { title: "Изучение магии" },
      classes: ["vedmak", "vedmak-dialog"], position: { width: 420 }, content, buttons, rejectClose: false
    });
    if (choice !== "learn") return choice === "add" ? "add" : null;
    const freshProblem = learningCheck(actor, spell);
    if (freshProblem) return refuse(freshProblem);
    const ipNow = actor.system.improvementPoints.value;
    if (ipNow < cfg.ip) return refuse(`Не хватает О.У: нужно ${cfg.ip}, есть ${ipNow}.`);

    // Создаём предмет заклинания ДО списания О.У; если списание не удалось — удаляем созданное заклинание
    let createdDocs = null;
    if (typeof createSpell === "function") {
      createdDocs = await createSpell();
      if (!createdDocs || (Array.isArray(createdDocs) && !createdDocs.length)) {
        return refuse("Не удалось добавить заклинание на лист персонажа — О.У не списаны.");
      }
    }

    const spellLog = appendIpLog(actor, {
      label: `Магия: ${spell.name}`,
      cost: cfg.ip,
      prevPath: "item.spell",
      prevVal: null,
      prevIp: ipNow,
      spellName: spell.name,
      spellKind: spell.system.kind
    });
    try {
      await actor.update(
        { "system.improvementPoints.value": ipNow - cfg.ip, "flags.vedmak.ipLog": spellLog },
        { [ALLOW_IP_UPDATE]: true }
      );
    } catch (err) {
      if (createdDocs) {
        const ids = (Array.isArray(createdDocs) ? createdDocs : [createdDocs])
          .map(d => d?.id)
          .filter(id => id && actor.items.has(id));
        if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids).catch(() => {});
      }
      throw err;
    }
    await postCard(actor, "Изучение магии", `<p><b>${esc(spell.name)}</b> (${kindLabel})</p>
      <p>Потрачено ${cfg.ip} О.У. Время: ${cfg.time}; нужно ${cfg.checks} успешных проверок навыка «${skill}» со СЛ ${cfg.dc}.</p>`,
      { icon: "fa-solid fa-book-open", cls: "advancement" });
    return "learn";
  } finally {
    if (lockKey) IP_IN_FLIGHT.delete(lockKey);
  }
}
