// Истинная форма высшего вампира («Высший вампир», homebrew v3): превращение за 20 ОК с откатом по уровню
// Превращения, бонусы и шкура по таблице уровней, временные ПЗ, регенерация в начале хода, Укус и Когти формы,
// страх Истинной формы, проверки контроля и Срыв при полной Шкале Зверя: вернуть разум — 3 успеха Сопротивления
// Жажде крови против СЛ 14, не обязательно подряд; после Срыва вампир выходит из формы, Шкала — 5, ОК — вдвое.
// Форма — эффект актора с флагом `trueForm` и сроком `timed` (раунды в бою отсчитывает magicStartOfTurn,
// вне боя срок — время мира, timed.mjs); снятие эффекта убирает оружие формы и даёт усталость выхода.

import { performCheck } from "../dice/check.mjs";
import { postCard, inCombat, roundsAsTime } from "../util.mjs";
import { itemsForLabel } from "./item-lookup.mjs";
import { asGM, registerGMHandler, userOwnsAny, resolveActor } from "../core/sockets.mjs";
import { statusRollMods } from "../combat/statuses.mjs";
import { applyStatus } from "../combat/damage.mjs";
import { registerCombatHook } from "../combat/combat-hooks.mjs";
import { immuneStatuses } from "../crafting/alchemy-triggers.mjs";

const FLAG = "trueForm";
const SYS = "vedmak";
export const TRUE_FORM_KEY = "trueForm";
/** Оружие Истинной формы (компендиум оружия, «Естественное»): выдаётся на время формы. */
export const TRUE_FORM_WEAPONS = ["Укус (Истинная форма)", "Когти (Истинная форма)"];
/** Естественное оружие обычного облика — урон растёт с Превращением. */
export const NATURAL_WEAPONS = { bite: "Укус высшего вампира", claws: "Когти высшего вампира" };
const COST = 20, FAIL_COST = 5, EXTEND_COST = 10;
const DAY = 86400;
const IMG = "icons/creatures/abilities/wing-batlike-red-pink.webp";
/** Срок насильственной формы при Срыве: до третьего успеха, раунды не кончаются сами. */
const FRENZY_ROUNDS = 999;
export const REGAIN_DC = 14;

/** Эффект Истинной формы на акторе. */
export function trueFormEffect(actor) {
  return actor?.effects?.find(e => e.flags?.[SYS]?.[FLAG]) ?? null;
}
export const inTrueForm = actor => !!trueFormEffect(actor)?.active;

/** Ступень таблицы уровней Превращения: 1–2 → 0, 3–4 → 1, 5–6 → 2, 7–8 → 3, 9–10 → 4. */
const step = level => (level >= 9 ? 4 : level >= 7 ? 3 : level >= 5 ? 2 : level >= 3 ? 1 : 0);

/** Естественное оружие по уровню Превращения: обычный облик и Истинная форма. */
export function naturalWeaponsFor(level) {
  const t = step(level);
  const bleed = v => ({ key: "bleeding", value: `${v}%` });
  const ap = { key: "armorPiercing", value: "" };
  const normal = {
    bite: [["3d6", [bleed(50)]], ["3d6+2", [bleed(50)]], ["4d6", [bleed(75), ap]], ["5d6", [bleed(100), ap]], ["6d6", [bleed(100), ap]]][t],
    claws: [["2d6+2", [bleed(25)]], ["3d6", [bleed(25)]], ["3d6+2", [bleed(50)]], ["4d6+2", [bleed(50)]], ["5d6+3", [bleed(75)]]][t]
  };
  const form = {
    bite: [["4d6", [bleed(75)]], ["5d6", [bleed(75), ap]], ["6d6", [bleed(100), ap]], ["7d6", [bleed(100), ap]],
      ["8d6", [bleed(100), { key: "improvedAP", value: "" }]]][t],
    claws: [["3d6", [bleed(25)]], ["3d6+2", [bleed(25)]], ["4d6+2", [bleed(50)]], ["5d6+2", [bleed(50)]], ["6d6+3", [bleed(75)]]][t]
  };
  const pack = ([damage, effects]) => ({ damage, effects });
  return { normal: { bite: pack(normal.bite), claws: pack(normal.claws) }, form: { bite: pack(form.bite), claws: pack(form.claws) } };
}

/** Что даёт уровень Превращения (таблица «Уровни Истинной формы»). */
export function formTier(level) {
  const t = step(level);
  const perks = ["полёт по горизонтали и вертикали (сбить — критическим ранением или Дезориентацией)"];
  if (t >= 1) perks.push("вертикальный рывок до 6 м без проверки, раз в раунд; Укус по кровоточащей цели — ещё +1d6 ОК (в пределах 10 ОК за сцену)");
  if (t >= 2) perks.push("+2 м к движению (учтено); первая атака после вертикального рывка +2; страх формы +2");
  if (t >= 3) perks.push("Укус +2 по напуганной, раненой или кровоточащей цели; Когти одним действием по двум целям рядом; раз в сцену — не учитывать критический эффект (кроме магического огня, сильной магии и полного разрушения тела) и стабилизировать лёгкое критическое ранение; после убийства Укусом — проверка Жажды, чтобы не получить пункт Шкалы");
  if (t >= 4) perks.push("страх формы — на всех врагов в 6 м; раз за превращение — ужасающий рывок на 10 м и сразу атака; раз за превращение — переброс одной проваленной проверки Жажды");
  return {
    step: t,
    stat: [2, 3, 3, 4, 5][t],
    tempHp: [10, 15, 20, 30, 40][t],
    armor: [4, 5, 6, 8, 10][t],
    // Регенерация в начале хода: обычная и усиленная (если в прошлом раунде вампир ранил существо с кровью)
    regen: ["2", "3", "1d6", "1d6+2", "2d6"][t],
    regenFed: [null, null, "2d6", "2d6", "3d6"][t],
    regenText: ["2 ПЗ", "3 ПЗ", "1d6 ПЗ, 2d6 — если в этом раунде ранили существо с кровью", "1d6+2 ПЗ, 2d6 — если ранили существо с кровью",
      "2d6 ПЗ, 3d6 — в раунде после урона Укусом"][t],
    move: t >= 2 ? 2 : 0,
    beastBonus: [0, 0, 1, 2, 3][t],
    controlDc: t >= 2 ? 12 : 14,
    fearBonus: t >= 2 ? 2 : 0,
    fearArea: t >= 4,
    exitTired: level <= 4,
    cooldownDays: [7, 5, 3, 1, 0.5][t],
    cooldownText: ["7 дней", "5 дней", "3 дня", "1 день", "до следующего рассвета"][t],
    perks
  };
}

/** Срок в словах: «2 дн. 4 ч», «35 мин». */
function timeLeft(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / DAY), h = Math.floor((s % DAY) / 3600), m = Math.ceil((s % 3600) / 60);
  if (d) return `${d} дн.${h ? ` ${h} ч` : ""}`;
  if (h) return `${h} ч${m ? ` ${m} мин` : ""}`;
  return `${m} мин`;
}

/** Состояние формы для листа: в форме ли, сколько раундов, откат, срыв. */
export function trueFormState(actor) {
  const eff = trueFormEffect(actor);
  const now = game.time.worldTime;
  const ready = actor.getFlag(SYS, "trueFormReady") ?? 0;
  const f = eff?.flags[SYS][FLAG];
  let rounds = null;
  if (eff && !f?.frenzy) {
    const t = eff.flags[SYS].timed?.rounds;
    if (t > 0) rounds = t;
    else if (eff.duration?.value) {
      const rem = eff.updateDuration?.().remaining;
      if (Number.isFinite(rem)) rounds = Math.max(0, Math.ceil(rem / (CONFIG.time.roundTime || 3)));
    }
  }
  return {
    active: !!eff, rounds, forced: !!f?.forced, frenzy: !!f?.frenzy, streak: f?.streak ?? 0, extended: !!f?.extended,
    cooldown: now < ready ? timeLeft(ready - now) : "",
    blocked: isBlocked(actor)
  };
}

/** Метка «до конца сцены» после проваленного превращения: бой или 10 минут мира. */
function isBlocked(actor) {
  const b = actor.getFlag(SYS, "trueFormBlocked");
  if (!b) return false;
  if (b.combat) return game.combat?.id === b.combat;
  return game.time.worldTime < (b.until ?? 0);
}

/** Проверка Сопротивления Жажде крови: Воля + навык + d10 (+ бонус формы). */
export async function beastCheck(actor, { dc, bonus = 0, title = "Сопротивление Жажде крови", subtitle = "" } = {}) {
  const race = actor.system.race;
  const p = race?.system.power("thirstResist");
  const will = actor.system.stats.will;
  const parts = [
    { label: will.label, value: will.effective, always: true },
    { label: p?.name ?? "Сопротивление Жажде крови", value: p?.value ?? 0, always: true }
  ];
  if (bonus) parts.push({ label: "Истинная форма", value: bonus });
  if (actor.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: actor.system.derived.actionMod });
  parts.push(...statusRollMods(actor, "skill"));
  return performCheck({ actor, title, subtitle, parts, dc });
}

/**
 * Пересчитать естественное оружие вампира по уровню Превращения: обычные Укус и Когти — всегда, оружие формы — пока
 * она действует. Меняет только то, что разошлось с таблицей.
 */
export async function syncNaturalWeapons(actor) {
  const level = actor?.system.race?.system.power?.("trueForm")?.value;
  if (level === undefined || !actor.isOwner) return;
  const w = naturalWeaponsFor(level);
  const want = new Map([
    [NATURAL_WEAPONS.bite, w.normal.bite], [NATURAL_WEAPONS.claws, w.normal.claws],
    [TRUE_FORM_WEAPONS[0], w.form.bite], [TRUE_FORM_WEAPONS[1], w.form.claws]
  ]);
  const updates = [];
  for (const item of actor.items) {
    const t = item.type === "weapon" && want.get(item.name);
    if (!t) continue;
    const same = item.system.damage === t.damage && JSON.stringify(item.system.effects.map(e => [e.key, e.value])) === JSON.stringify(t.effects.map(e => [e.key, e.value]));
    if (!same) updates.push({ _id: item.id, "system.damage": t.damage, "system.effects": t.effects.map(e => ({ ...e, source: "" })), "system.skill": "brawling" });
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
}

/**
 * Принять Истинную форму.
 * @param {Actor} actor
 * @param {object} [opts] — forced: Срыв (без ОК, отката и проверки); skipDialog: бросок без окна
 */
export async function transform(actor, { forced = false, skipDialog = false } = {}) {
  const race = actor.system.race;
  const power = race?.system.power?.("trueForm");
  if (!power) return ui.notifications.warn(`${actor.name}: у расы нет Истинной формы.`);
  if (trueFormEffect(actor)) return ui.notifications.info(`${actor.name} уже в Истинной форме.`);
  const level = power.value;
  const blood = actor.system.blood?.value ?? 0;
  const now = game.time.worldTime;

  if (!forced) {
    if (level < 1) return ui.notifications.warn("Превращение не изучено: уровень 0.");
    const ready = actor.getFlag(SYS, "trueFormReady") ?? 0;
    if (now < ready) return ui.notifications.warn(`Превращение ещё не восстановилось: осталось ${timeLeft(ready - now)}.`);
    if (isBlocked(actor)) return ui.notifications.warn("После проваленного превращения повторить можно только в следующей сцене.");
    if (blood < COST) return ui.notifications.warn(`Нужно ${COST} Очков Крови, есть ${blood}.`);

    const check = await actor.rollRacePower("trueForm", { skipDialog });
    if (!check) return null;
    if (!check.success) {
      const dmg = await new Roll("1d6").evaluate();
      await actor.update({ "system.blood.value": Math.max(0, blood - FAIL_COST), "system.hp.value": actor.system.hp.value - dmg.total });
      await actor.setFlag(SYS, "trueFormBlocked", game.combat?.started ? { combat: game.combat.id } : { until: now + 600 });
      await postCard(actor, "Истинная форма: не удалось", `<p>Превращение сорвалось: −${FAIL_COST} ОК и −${dmg.total} ПЗ (1d6 сквозь броню).</p>
        <p class="hint">Повторить попытку можно только в следующей сцене.</p>`, { icon: "fa-solid fa-droplet", rolls: [dmg] });
      return null;
    }
  }

  const tier = formTier(level);
  const update = {};
  const lines = [];
  if (!forced) update["system.blood.value"] = blood - COST;

  // Вход в форму с непустой Шкалой Зверя — проверка контроля (с уровня 5–6 СЛ 12); провал — форма всё равно, Шкала +1
  let beast = actor.system.beast?.value ?? 0;
  if (!forced && beast >= 1) {
    const res = await beastCheck(actor, { dc: tier.controlDc, bonus: tier.beastBonus, subtitle: "Вход в Истинную форму" });
    if (!res.success) { beast = Math.min(10, beast + 1); update["system.beast.value"] = beast; lines.push(`Сопротивление Жажде крови провалено: Шкала Зверя ${beast}/10.`); }
    else lines.push("Сопротивление Жажде крови: контроль сохранён.");
  }
  // Шкала заполнилась на входе — Срыв ставится ниже на саму форму, хук полной шкалы не нужен
  if (Object.keys(update).length) await actor.update(update, { vedmakBeastHandled: true });

  const frenzy = forced || beast >= 10;
  // Срок: 1d6 + уровень раундов; насильственная форма — до третьего успеха
  const dur = await new Roll(`1d6 + ${level}`).evaluate();
  const rounds = frenzy ? FRENZY_ROUNDS : dur.total;
  const combat = inCombat(actor);
  // Реа, Лвк и Скор — параметрами; Тел — только к урону в ближнем бою (флаг body), максимум ПЗ и Вын не меняется
  const changes = ["ref", "dex", "spd"].map(k => ({ key: `system.stats.${k}.mod`, type: "add", value: tier.stat, phase: "initial" }));
  if (tier.move) changes.push({ key: "system.fx.run", type: "add", value: tier.move, phase: "initial" });
  // Временные ПЗ: бонус к максимуму и к текущим; при выходе снимается только непотраченный остаток (magic/buffs.mjs)
  changes.push({ key: "system.bonus.hp", type: "add", value: tier.tempHp, phase: "initial" });
  const hpBefore = actor.system.hp.value;
  const data = {
    name: "Истинная форма", img: IMG, transfer: false,
    description: `<p>Уровень Превращения ${level}. +${tier.stat} к Реакции, Ловкости, Скорости и Телосложению; ${tier.tempHp} временных ПЗ; шкура — ${tier.armor} ПБ на все части тела (надетая броня не действует); регенерация ${tier.regenText} в начале хода; Укус и Когти формы.</p>`,
    system: { changes },
    flags: { [SYS]: {
      [FLAG]: { level, armor: tier.armor, body: tier.stat, regen: tier.regen, regenFed: tier.regenFed, forced, frenzy, streak: 0, extended: false },
      // hpBase — ПЗ при превращении: при выходе снимается только непотраченный остаток временных ПЗ (buffs.mjs)
      hpBonus: tier.tempHp, hpBase: hpBefore,
      timed: { key: TRUE_FORM_KEY, rounds: combat ? rounds : 0 }
    } }
  };
  if (!combat && !frenzy) data.duration = roundsAsTime(rounds);
  await actor.createEmbeddedDocuments("ActiveEffect", [data]);
  // Временные ПЗ сверху текущих: максимум ПЗ и Порог ранения не пересчитываются
  await actor.update({ "system.hp.value": hpBefore + tier.tempHp });

  // Оружие формы — по уровню Превращения
  const weapons = [];
  for (const name of TRUE_FORM_WEAPONS) {
    if (actor.items.some(i => i.name === name)) continue;
    for (const w of await itemsForLabel(name)) {
      if (w.type !== "weapon") continue;
      w.system.equipped = true;
      foundry.utils.setProperty(w, `flags.${SYS}.trueFormWeapon`, true);
      weapons.push(w);
    }
  }
  if (weapons.length) await actor.createEmbeddedDocuments("Item", weapons);
  await syncNaturalWeapons(actor);

  if (!forced) await actor.setFlag(SYS, "trueFormReady", now + Math.round(tier.cooldownDays * DAY));

  const nw = naturalWeaponsFor(level).form;
  const body = [
    frenzy ? `<p><b>Срыв:</b> Зверь берёт верх — без ОК и проверки. Он кидается на ближайшую раненую цель с кровью, затем на любую ближайшую — союзников тоже. В конце каждого раунда — Сопротивление Жажде крови СЛ ${REGAIN_DC}; нужно 3 успеха, не обязательно подряд.</p>`
      : `<p>Потрачено ${COST} ОК. Следующее превращение — через ${tier.cooldownText}.</p>`,
    frenzy ? "" : `<p>Длительность: <b>${rounds}</b> раундов (1d6 + ${level}). Продлить один раз — ${EXTEND_COST} ОК, +1d6 раундов.</p>`,
    `<ul><li>+${tier.stat} к Реакции, Ловкости, Скорости и Телосложению</li><li>+${tier.tempHp} временных ПЗ — теряются первыми</li>`
      + `<li>шкура: ${tier.armor} ПБ на все части тела; надетая броня не действует</li>`
      + `<li>регенерация в начале хода: ${tier.regenText}</li>`
      + `<li>Укус ${nw.bite.damage}, Когти ${nw.claws.damage}; Укус без штрафа −3 по свободной цели</li>`
      + tier.perks.map(x => `<li>${x}</li>`).join("") + "</ul>",
    ...lines.map(l => `<p>${l}</p>`)
  ].join("");
  // Страх формы — при первом превращении в сцене, проверка против каждой выбранной цели
  const fear = frenzy ? { html: "", rolls: [] } : await fearChecks(actor, tier);
  await postCard(actor, frenzy ? "Срыв: Истинная форма" : "Истинная форма", body + fear.html,
    { icon: "fa-solid fa-skull", rolls: frenzy ? fear.rolls : [dur, ...fear.rolls] });
  return true;
}

/**
 * Страх Истинной формы: Воля + Запугивание + 1d10 + 3 (+2 с уровня 5–6) против Воли + Храбрости + 1d10 каждой цели.
 * Провал — до конца следующего раунда −3 к атакам против вампира и нельзя добровольно приблизиться («Страх» на 2 раунда).
 */
async function fearChecks(actor, tier) {
  const targets = [...(game.user.targets ?? [])].map(t => t.actor).filter(a => a && a !== actor);
  const who = tier.fearArea ? "все враги в 6 м, которые его воспринимают" : "враги, которые видят превращение";
  if (!targets.length) return { html: `<p class="hint">Страх формы: ${who}. Выберите цели перед превращением — проверка бросится сама.</p>`, rolls: [] };
  const will = actor.system.stats.will.effective, intim = actor.system.skills.intimidation?.total ?? 0;
  const own = await new Roll("1d10").evaluate();
  const power = will + intim + own.total + 3 + tier.fearBonus;
  const rows = [], rolls = [own], scared = [];
  for (const t of targets) {
    const base = (t.system.stats?.will?.effective ?? 0) + (t.system.skills?.courage?.total ?? 0);
    const r = await new Roll("1d10").evaluate();
    rolls.push(r);
    const total = base + r.total;
    if (power > total) { scared.push({ uuid: t.uuid, rounds: 2 }); rows.push(`<li>${foundry.utils.escapeHTML(t.name)}: ${total} — <b>страх</b></li>`); }
    else rows.push(`<li>${foundry.utils.escapeHTML(t.name)}: ${total} — устоял</li>`);
  }
  if (scared.length) await asGM("trueFormFear", { vampireUuid: actor.uuid, targets: scared, dc: power });
  return { html: `<p><b>Страх формы:</b> ${power} (Воля ${will} + Запугивание ${intim} + d10 ${own.total} + 3${tier.fearBonus ? " + 2" : ""}) против Воли + Храбрости + d10.</p><ul>${rows.join("")}</ul>`
    + "<p class=\"hint\">Провал: до конца следующего раунда −3 к атакам против вампира и нельзя добровольно к нему приблизиться. Низшие вампиры и животные отступают или замирают.</p>", rolls };
}

registerGMHandler("trueFormFear", async ({ vampireUuid, targets, dc }, userId) => {
  const vampire = resolveActor(vampireUuid);
  const form = vampire && trueFormEffect(vampire);
  if (!form || !userOwnsAny(userId, vampire)) return;
  // Страх — один раз на превращение: повторный запрос (из консоли) больше никого не пугает
  if (form.getFlag(SYS, "fearApplied")) return console.warn(`vedmak | повторный страх Истинной формы от ${game.users.get(userId)?.name ?? userId}`);
  await form.setFlag(SYS, "fearApplied", true);
  const safeDc = Number.isFinite(Number(dc)) ? Math.max(10, Math.min(40, Math.round(Number(dc)))) : 15;
  for (const { uuid } of (Array.isArray(targets) ? targets : []).slice(0, 30)) {
    const t = resolveActor(uuid);
    if (!t || t === vampire || !["character", "monster"].includes(t.type)) continue;
    if (immuneStatuses(t).has("frightened")) continue;
    await applyStatus(t, "frightened", 2);
    // Источник страха и СЛ Храбрости — для −3 к атакам против него (attack.mjs) и проверки в начале хода (combat.mjs)
    const fear = t.effects.find(e => e.statuses?.has("frightened"));
    if (fear) await fear.update({ [`flags.${SYS}.fearSource`]: vampire.uuid, [`flags.${SYS}.fearDc`]: safeDc });
  }
});

/** Продлить форму на 1d6 раундов за 10 ОК — один раз за превращение, без действия. */
export async function extendForm(actor) {
  const eff = trueFormEffect(actor);
  if (!eff) return null;
  const f = eff.flags[SYS][FLAG];
  if (f.frenzy) return ui.notifications.warn("Во время Срыва форму не продлевают: она длится до третьего успеха.");
  if (f.extended) return ui.notifications.warn("Форму уже продлевали — продлить можно один раз за превращение.");
  const blood = actor.system.blood?.value ?? 0;
  if (blood < EXTEND_COST) return ui.notifications.warn(`Нужно ${EXTEND_COST} ОК, есть ${blood}.`);
  const roll = await new Roll("1d6").evaluate();
  await actor.update({ "system.blood.value": blood - EXTEND_COST });
  const timed = eff.flags[SYS].timed;
  const upd = { [`flags.${SYS}.${FLAG}.extended`]: true };
  if (timed?.rounds > 0) upd[`flags.${SYS}.timed.rounds`] = timed.rounds + roll.total;
  else {
    const left = Math.max(0, Math.ceil((eff.updateDuration().remaining ?? 0) / (CONFIG.time.roundTime || 3)));
    Object.assign(upd, { start: { time: game.time.worldTime }, duration: { ...roundsAsTime(left + roll.total), expired: false } });
  }
  await eff.update(upd);
  await postCard(actor, "Истинная форма продлена", `<p>−${EXTEND_COST} ОК, ещё ${roll.total} раундов (1d6).</p>`, { icon: "fa-solid fa-hourglass-half", rolls: [roll] });
  return true;
}

/** Выйти из формы досрочно (во время Срыва — только ведущий). */
export async function endForm(actor) {
  const eff = trueFormEffect(actor);
  if (!eff) return null;
  if (eff.flags[SYS][FLAG].frenzy && !game.user.isGM) return ui.notifications.warn("Во время Срыва из формы не выйти: сначала верните разум.");
  await eff.delete();
  return true;
}

/** СЛ возврата разума при Срыве — постоянная. */
export const regainDc = () => REGAIN_DC;

/** Срыв: попытка вернуть разум — 3 успеха Сопротивления Жажде крови СЛ 14, не обязательно подряд. */
export async function regainControl(actor, { bonus = 0 } = {}) {
  const eff = trueFormEffect(actor);
  const f = eff?.flags[SYS][FLAG];
  if (!f?.frenzy) return null;
  const tier = formTier(f.level ?? 0);
  const res = await beastCheck(actor, { dc: REGAIN_DC, bonus: tier.beastBonus + bonus,
    subtitle: `Срыв: ${f.streak ?? 0} из 3 успехов, СЛ ${REGAIN_DC}` });
  if (!res) return null;
  const streak = (f.streak ?? 0) + (res.success ? 1 : 0);
  if (streak < 3) { await eff.update({ [`flags.${SYS}.${FLAG}.streak`]: streak }); return res; }
  // Разум вернулся: сразу выход из формы, Шкала — 5, ОК — вдвое (вниз), откат Превращения заново, −3 до конца сцены
  const blood = actor.system.blood?.value ?? 0;
  const level = actor.system.race?.system.power?.("trueForm")?.value ?? 0;
  await actor.update({ "system.beast.value": Math.min(actor.system.beast?.value ?? 0, 5), "system.blood.value": Math.floor(blood / 2) },
    { vedmakBeastHandled: true });
  await actor.setFlag(SYS, "trueFormReady", game.time.worldTime + Math.round(formTier(level).cooldownDays * DAY));
  await eff.delete();
  await sceneDebuff(actor, "После Срыва");
  await postCard(actor, "Разум вернулся", `<p>Три успеха: вампир снова владеет собой и возвращается к обычному облику.</p>
    <ul><li>Шкала Зверя — 5</li><li>ОК вдвое меньше: ${Math.floor(blood / 2)}</li><li>до конца сцены −3 ко всем действиям</li><li>откат Превращения начинается заново</li></ul>`,
    { icon: "fa-solid fa-brain" });
  return res;
}

/** «−3 ко всем действиям до конца сцены» (после Срыва, после возвращения из небытия в бою): эффект с правкой бросков. */
export async function sceneDebuff(actor, name) {
  await actor.createEmbeddedDocuments("ActiveEffect", [{
    name, img: IMG, transfer: false,
    description: "<p>−3 ко всем действиям до конца сцены.</p>",
    duration: roundsAsTime(game.combat?.started ? 20 : 200),
    flags: { [SYS]: { rollMods: { all: -3 } } }
  }]);
}

/** Ключ сцены для пределов «раз за сцену»: бой или отрезок вне боя (10 минут мира). */
export function sceneKey() {
  return game.combat?.started ? `c:${game.combat.id}` : `t:${Math.floor(game.time.worldTime / 600)}`;
}

/**
 * Высасывание крови (homebrew v3): за сцену не больше 10 ОК (у Заклинателя крови — 20, выпитое вдвое); ПЗ этот
 * предел не тратят. Первое Высасывание в сцене — проверка Жажды СЛ 12. Возвращает {gain, lines}.
 */
export async function drainAfterHit(actor, amount, mode) {
  const lines = [];
  const key = sceneKey();
  const st = actor.getFlag(SYS, "drainScene");
  const used = st?.key === key ? st.used ?? 0 : 0;
  const first = st?.key !== key;
  const mage = actor.system.race?.system.activeRoles?.includes("bloodMage");
  let gain = 0;
  if (mode === "hp") {
    const hp = Math.min(actor.system.hp.max, actor.system.hp.value + amount);
    gain = hp - actor.system.hp.value;
    await actor.update({ "system.hp.value": hp });
    lines.push(`${actor.name}: высасывание крови +${gain} ПЗ (${hp}/${actor.system.hp.max}).`);
  } else {
    const cap = mage ? 20 : 10;
    const want = amount * (mage ? 2 : 1);
    gain = Math.max(0, Math.min(want, cap - used, actor.system.blood.max - actor.system.blood.value));
    const blood = actor.system.blood.value + gain;
    await actor.update({ "system.blood.value": blood });
    lines.push(`${actor.name}: высасывание крови +${gain} ОК (${blood}/${actor.system.blood.max})${mage ? ", Кровавый сосуд — вдвое" : ""}`
      + `${gain < want ? ` — предел ${cap} ОК за сцену` : ""}.`);
  }
  await actor.setFlag(SYS, "drainScene", { key, used: used + (mode === "hp" ? 0 : gain) });
  if (first) {
    const eff = trueFormEffect(actor);
    if (!eff?.flags[SYS][FLAG]?.frenzy) {
      const bonus = eff ? formTier(eff.flags[SYS][FLAG].level ?? 0).beastBonus : 0;
      const res = await beastCheck(actor, { dc: 12, bonus, subtitle: "Первое Высасывание в сцене" });
      if (res && !res.success) {
        const beast = Math.min(10, (actor.system.beast?.value ?? 0) + 1);
        await actor.update({ "system.beast.value": beast });
        lines.push(`${actor.name}: проверка Жажды провалена — Шкала Зверя ${beast}/10.`);
      } else if (res) lines.push(`${actor.name}: проверка Жажды — Зверь сдержан.`);
    }
  }
  return lines;
}

/** Вампир в форме ранил существо с кровью — для усиленной регенерации в начале следующего хода. */
export async function markFed(actor) {
  const eff = trueFormEffect(actor);
  if (!eff?.active || !game.combat?.started) return;
  await eff.setFlag(SYS, "fedRound", game.combat.round);
}

/** Начало хода: регенерация формы (усиленная — если в этом или прошлом раунде вампир ранил существо с кровью). */
export async function trueFormStartOfTurn(actor) {
  const eff = trueFormEffect(actor);
  if (!eff?.active) return [];
  const f = eff.flags[SYS][FLAG];
  const fedRound = eff.flags[SYS].fedRound;
  const fed = f.regenFed && fedRound !== undefined && game.combat && game.combat.round - fedRound <= 1;
  const formula = fed ? f.regenFed : (f.regen || "2");
  const roll = await new Roll(formula).evaluate();
  const hp = actor.system.hp;
  const heal = Math.min(roll.total, Math.max(0, hp.max - hp.value));
  if (heal) await actor.update({ "system.hp.value": hp.value + heal });
  const lines = [`Истинная форма: регенерация ${formula}${fed ? " (ранил существо с кровью)" : ""} = ${roll.total}${heal < roll.total ? `, восстановлено ${heal}` : ""} ПЗ.`];
  if (f.frenzy) lines.push(`Срыв: Зверь кидается на ближайшую цель с кровью; в конце раунда — попытка вернуть разум (СЛ ${REGAIN_DC}, успехов ${f.streak ?? 0} из 3).`);
  return lines;
}

/** Форма закончилась: оружие формы уходит, на уровнях 1–4 — −1d6 Вын. */
async function formEnded(effect) {
  const actor = effect.parent;
  const f = effect.flags[SYS][FLAG];
  const ids = actor.items.filter(i => i.getFlag(SYS, "trueFormWeapon")).map(i => i.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  let text = "<p>Вампир возвращается к обычному облику: оружие формы убрано, временные ПЗ ушли, надетая броня снова учитывается.</p>";
  let rolls = [];
  if (formTier(f.level ?? 0).exitTired) {
    const r = await new Roll("1d6").evaluate();
    await actor.update({ "system.sta.value": Math.max(0, actor.system.sta.value - r.total) });
    text += `<p>Усталость выхода из формы: −${r.total} Вын (1d6).</p>`;
    rolls = [r];
  }
  await postCard(actor, "Истинная форма спадает", text, { icon: "fa-solid fa-person", rolls });
}

/** Шкала Зверя заполнилась: Срыв — насильственная Истинная форма (уже в форме — потеря контроля). */
async function beastFull(actor) {
  const eff = trueFormEffect(actor);
  if (eff) {
    if (eff.flags[SYS][FLAG].frenzy) return;
    await eff.update({ [`flags.${SYS}.${FLAG}.frenzy`]: true, [`flags.${SYS}.${FLAG}.streak`]: 0,
      [`flags.${SYS}.timed.rounds`]: eff.flags[SYS].timed?.rounds > 0 ? FRENZY_ROUNDS : 0,
      duration: { value: null, expiry: null, expired: false } });
    return postCard(actor, "Срыв", `<p>Шкала Зверя заполнена: вампир теряет контроль в Истинной форме. Форма длится до возврата разума: в конце каждого раунда — Сопротивление Жажде крови СЛ ${REGAIN_DC}, нужно 3 успеха, не обязательно подряд.</p>`,
      { icon: "fa-solid fa-skull" });
  }
  return transform(actor, { forced: true });
}

export function registerTrueFormHooks() {
  Hooks.on("deleteActiveEffect", (effect, options, userId) => {
    if (userId !== game.user.id || !effect.flags?.[SYS]?.[FLAG] || effect.parent?.documentName !== "Actor") return;
    formEnded(effect).catch(err => console.error("vedmak | конец Истинной формы", err));
  });
  Hooks.on("updateActor", (actor, changes, options, userId) => {
    if (userId !== game.user.id || options?.vedmakBeastHandled) return;
    const v = foundry.utils.getProperty(changes, "system.beast.value");
    if (v === undefined || v < 10 || !actor.system.race?.system.power?.("trueForm")) return;
    beastFull(actor).catch(err => console.error("vedmak | Шкала Зверя", err));
  });
  // Превращение выросло — естественное оружие пересчитывается
  Hooks.on("updateItem", (item, changes, options, userId) => {
    if (userId !== game.user.id || item.type !== "race" || !item.parent || !foundry.utils.hasProperty(changes, "system.powers")) return;
    syncNaturalWeapons(item.parent).catch(err => console.error("vedmak | естественное оружие", err));
  });
  Hooks.on("createItem", (item, options, userId) => {
    if (userId !== game.user.id || !item.parent || !(item.type === "race" || Object.values(NATURAL_WEAPONS).includes(item.name))) return;
    syncNaturalWeapons(item.parent).catch(err => console.error("vedmak | естественное оружие", err));
  });
}

registerCombatHook("sceneDebuff", sceneDebuff);
registerCombatHook("markFed", markFed);
registerCombatHook("drainAfterHit", drainAfterHit);
