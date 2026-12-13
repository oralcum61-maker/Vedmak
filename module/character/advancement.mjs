// Развитие персонажа за Очки Улучшения (корник стр. 59–61, 124).
//  • Навык: новый — 1 О.У, дальше — текущий уровень; сложный — вдвое дороже; максимум 10.
//  • Параметр: текущее значение × 10; максимум 10.
//  • Способности древа — как навыки; следующая открывается после 5 очков в предыдущей.
//  • Магия: 10/20/30/40 О.У по уровню, плюс время и проверки обучения.

import { SKILLS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { CREATION, MAGIC_ACCESS, MAGIC_LEARNING, HEX_DANGER_LEVEL, skillStepCost, statStepCost, witcherSchools } from "../config/character.mjs";
import { levelLabel } from "../config/magic.mjs";
import { postCard, refuse, esc } from "../util.mjs";
import { setPowerValue, powerGrowsByIp, powerIsHard } from "./race-powers.mjs";
import { ALLOW_IP_UPDATE } from "../documents/actor.mjs";

const { DialogV2 } = foundry.applications.api;
const IP_LOG_LIMIT = 20;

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
  const offer = typeof offerFn === "function" ? offerFn() : offerFn;
  if (offer.error) return refuse(offer.error);
  let ip = actor.system.improvementPoints.value;
  if (ip < offer.cost) {
    return refuse(`Не хватает О.У: нужно ${offer.cost}, есть ${ip}.`);
  }
  if (!skipConfirm) {
    const ok = await DialogV2.confirm({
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
      logEntry: fresh => ({ prevPath: "item.ability", prevVal: fresh.from, itemId: actor.system.profession?.id ?? "", branch, index })
    });
}

export function improvePower(actor, key, opts) {
  return spend(actor, () => powerOffer(actor, key),
    fresh => setPowerValue(actor.system.race, key, fresh.to), {
      ...opts, kind: "Вампирский навык",
      logEntry: fresh => ({ prevPath: "item.power", prevVal: fresh.from, itemId: actor.system.race?.id ?? "", powerKey: key })
    });
}

const ALLOWED_IP_UNDO_SYS = /^system\.(skills\.[a-zA-Z0-9_]+\.value|stats\.[a-zA-Z0-9_]+\.base)$/;
const ALLOWED_IP_UNDO_ITEM = new Set(["item.defining", "item.ability", "item.power", "item.spell"]);

/**
 * Отменить последнюю трату О.У из журнала `flags.vedmak.ipLog`: вернуть предыдущее значение
 * параметра/навыка/способности/магии и возвратить потраченные О.У.
 */
export async function undoLastIpSpend(actor, { skipConfirm = false } = {}) {
  if (!actor?.isOwner && !game.user?.isGM) return refuse("Отменять трату О.У может владелец персонажа или ведущий.");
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
    if (entry.prevPath === "item.defining" || entry.prevPath === "item.ability") {
      targetDoc = (entry.itemId && actor.items.get(entry.itemId)) || actor.system.profession;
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
      await setAbilityValue(targetDoc, entry.branch, entry.index, entry.prevVal);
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
 * @returns {Promise<"learn"|"add"|null>}
 */
export async function learnSpellDialog(actor, spell) {
  if (!actor?.isOwner && !game.user?.isGM) return refuse("Изучать магию может владелец персонажа или ведущий.");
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
  const ipNow = actor.system.improvementPoints.value;
  if (ipNow < cfg.ip) return refuse(`Не хватает О.У: нужно ${cfg.ip}, есть ${ipNow}.`);
  const spellLog = appendIpLog(actor, {
    label: `Магия: ${spell.name}`,
    cost: cfg.ip,
    prevPath: "item.spell",
    prevVal: null,
    prevIp: ipNow,
    spellName: spell.name,
    spellKind: spell.system.kind
  });
  await actor.update(
    { "system.improvementPoints.value": ipNow - cfg.ip, "flags.vedmak.ipLog": spellLog },
    { [ALLOW_IP_UPDATE]: true }
  );
  await postCard(actor, "Изучение магии", `<p><b>${esc(spell.name)}</b> (${kindLabel})</p>
    <p>Потрачено ${cfg.ip} О.У. Время: ${cfg.time}; нужно ${cfg.checks} успешных проверок навыка «${skill}» со СЛ ${cfg.dc}.</p>`,
    { icon: "fa-solid fa-book-open", cls: "advancement" });
  return "learn";
}
