// Истинная форма высшего вампира («Высший вампир», homebrew v3): превращение за 20 ОК с откатом по уровню
// Превращения, бонусы и шкура по таблице уровней, временные ПЗ, регенерация в начале хода, Укус и Когти формы,
// страх Истинной формы, проверки контроля и Срыв при полной Шкале Зверя: вернуть разум — 3 успеха Сопротивления
// Жажде крови против СЛ 14, не обязательно подряд; после Срыва вампир выходит из формы, Шкала — 5, ОК — вдвое.
// Форма — эффект актора с флагом `trueForm` и сроком `timed` (раунды в бою отсчитывает magicStartOfTurn,
// вне боя срок — время мира, timed.mjs); снятие эффекта убирает оружие формы и даёт усталость выхода.

import { performCheck } from "../dice/check.mjs";
import { postCard, inCombat, roundsAsTime } from "../util.mjs";
import { itemsForLabel } from "./item-lookup.mjs";
import { asGM, registerGMHandler, userOwnsAny, resolveActor, actorVisibleOnScene } from "../core/sockets.mjs";
import { displayActorName } from "../combat/common.mjs";
import { statusRollMods } from "../combat/statuses.mjs";
import { applyStatus } from "../combat/damage.mjs";
import { registerCombatHook } from "../combat/combat-hooks.mjs";
import { immuneStatuses } from "../crafting/alchemy-triggers.mjs";
import { regenBlocked } from "../combat/monster-traits.mjs";
import {
  TRUE_FORM_KEY, TRUE_FORM_WEAPONS, NATURAL_WEAPONS, REGAIN_DC,
  trueFormEffect, inTrueForm, formTier, trueFormState
} from "./forms-state.mjs";
export {
  TRUE_FORM_KEY, TRUE_FORM_WEAPONS, NATURAL_WEAPONS, REGAIN_DC,
  trueFormEffect, inTrueForm, formTier, trueFormState
};

const FLAG = "trueForm";
const SYS = "vedmak";
const COST = 20, FAIL_COST = 5, EXTEND_COST = 10;
const DAY = 86400;
const IMG = "icons/creatures/abilities/wing-batlike-red-pink.webp";
/** Срок насильственной формы при Срыве: до третьего успеха, раунды не кончаются сами. */
const FRENZY_ROUNDS = 999;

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

/** Срок в словах: «2 дн. 4 ч», «35 мин». */
function timeLeft(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / DAY), h = Math.floor((s % DAY) / 3600), m = Math.ceil((s % 3600) / 60);
  if (d) return `${d} дн.${h ? ` ${h} ч` : ""}`;
  if (h) return `${h} ч${m ? ` ${m} мин` : ""}`;
  return `${m} мин`;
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
    // «Лунная пыль» (homebrew v4): 20 раундов без превращения и регенерации; уже принявший форму остаётся в ней
    if (regenBlocked(actor)) return ui.notifications.warn("«Лунная пыль» не даёт превратиться, пока действует.");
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
  // Если ведущий в игре — СЛ и проверки целей считаются на сервере (activeGM) из реальных статов вампира
  if (game.users.activeGM) {
    const res = await asGM("trueFormFear", { vampireUuid: actor.uuid, targets: targets.map(t => ({ uuid: t.uuid })) });
    if (res?.ok) {
      const rows = (res.results ?? []).map(r => (r.scared
        ? `<li>${foundry.utils.escapeHTML(r.name)}: ${r.total} — <b>страх</b>${r.immune ? " (иммунитет)" : ""}</li>`
        : `<li>${foundry.utils.escapeHTML(r.name)}: ${r.total} — устоял</li>`));
      return {
        html: `<p><b>Страх формы:</b> ${res.power} (Воля ${res.will} + Запугивание ${res.intim} + d10 ${res.own} + 3${res.fearBonus ? ` + ${res.fearBonus}` : ""}) против Воли + Храбрости + d10.</p><ul>${rows.join("")}</ul>`
          + "<p class=\"hint\">Провал: до конца следующего раунда −3 к атакам против вампира и нельзя добровольно к нему приблизиться. Низшие вампиры и животные отступают или замирают.</p>",
        rolls: []
      };
    }
  }
  const will = actor.system.stats.will.effective, intim = actor.system.skills.intimidation?.total ?? 0;
  const own = await new Roll("1d10").evaluate();
  const power = will + intim + own.total + 3 + tier.fearBonus;
  const rows = [], rolls = [own];
  for (const t of targets) {
    const base = (t.system.stats?.will?.effective ?? 0) + (t.system.skills?.courage?.total ?? 0);
    const r = await new Roll("1d10").evaluate();
    rolls.push(r);
    const total = base + r.total;
    if (power > total) rows.push(`<li>${foundry.utils.escapeHTML(t.name)}: ${total} — <b>страх</b></li>`);
    else rows.push(`<li>${foundry.utils.escapeHTML(t.name)}: ${total} — устоял</li>`);
  }
  return { html: `<p><b>Страх формы:</b> ${power} (Воля ${will} + Запугивание ${intim} + d10 ${own.total} + 3${tier.fearBonus ? " + 2" : ""}) против Воли + Храбрости + d10.</p><ul>${rows.join("")}</ul>`
    + "<p class=\"hint\">Провал: до конца следующего раунда −3 к атакам против вампира и нельзя добровольно к нему приблизиться. Низшие вампиры и животные отступают или замирают.</p>", rolls };
}

registerGMHandler("trueFormFear", async ({ vampireUuid, targets }, userId) => {
  const vampire = resolveActor(vampireUuid);
  const form = vampire && trueFormEffect(vampire);
  // Проверяем активный эффект/флаг trueForm на вампире и владение отправителем
  if (!form?.active || !form.flags?.[SYS]?.[FLAG] || !userOwnsAny(userId, vampire)) return null;
  // Страх — строго 1 раз на трансформацию (флаг fearUsed)
  if (form.getFlag(SYS, "fearUsed") || form.getFlag(SYS, "fearApplied")) {
    console.warn(`vedmak | повторный страх Истинной формы от ${game.users.get(userId)?.name ?? userId}`);
    return null;
  }
  await form.update({ [`flags.${SYS}.fearUsed`]: true, [`flags.${SYS}.fearApplied`]: true });

  // СЛ вычисляется строго на сервере из реальных статов вампира (клиентское dc игнорируется)
  const will = Number(vampire.system?.stats?.will?.effective ?? 0) || 0;
  const intim = Number(vampire.system?.skills?.intimidation?.total ?? 0) || 0;
  const level = Number(form.flags?.[SYS]?.[FLAG]?.level ?? vampire.system?.race?.system?.power?.("trueForm")?.value ?? 0) || 0;
  const tier = formTier(level);
  const ownRoll = await new Roll("1d10").evaluate();
  const power = will + intim + ownRoll.total + 3 + tier.fearBonus;
  const safeDc = Math.max(10, Math.round(power));

  const user = game.users.get(userId);
  const vampScene = vampire.token?.parent
    ?? game.scenes?.find(s => (s.active || s === canvas?.scene) && s.tokens.some(td => td.actorId === vampire.id))
    ?? canvas?.scene
    ?? game.scenes?.find(s => s.active)
    ?? null;
  const onSameVisibleScene = t => {
    if (!actorVisibleOnScene(t)) return false;
    if (!vampScene) return true;
    if (t.token) return t.token.parent === vampScene && !t.token.hidden;
    return vampScene.tokens.some(td => td.actorId === t.id && !td.hidden);
  };

  const seen = new Set();
  const results = [];
  for (const entry of (Array.isArray(targets) ? targets : []).slice(0, 30)) {
    const uuid = typeof entry === "string" ? entry : entry?.uuid;
    const t = resolveActor(uuid);
    if (!t || t === vampire || seen.has(t.uuid) || !["character", "monster"].includes(t.type)) continue;
    if (!user?.isGM && !onSameVisibleScene(t)) continue;
    seen.add(t.uuid);
    const base = (t.system?.stats?.will?.effective ?? 0) + (t.system?.skills?.courage?.total ?? 0);
    const r = await new Roll("1d10").evaluate();
    const total = base + r.total;
    const scared = power > total;
    const immune = immuneStatuses(t).has("frightened");
    results.push({ uuid: t.uuid, name: displayActorName(t, { forGM: Boolean(user?.isGM), token: t.token }), total, scared, immune });
    if (!scared || immune) continue;
    await applyStatus(t, "frightened", 2);
    // Источник страха и СЛ Храбрости — для −3 к атакам против него (attack.mjs) и проверки в начале хода (combat.mjs)
    const fear = t.effects.find(e => e.statuses?.has("frightened"));
    if (fear) await fear.update({ [`flags.${SYS}.fearSource`]: vampire.uuid, [`flags.${SYS}.fearDc`]: safeDc });
  }
  return { ok: true, power, safeDc, will, intim, own: ownRoll.total, fearBonus: tier.fearBonus, results };
}, {
  lockKey: ({ vampireUuid }) => resolveActor(vampireUuid)?.uuid ?? (vampireUuid ? String(vampireUuid) : null)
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
  if (regenBlocked(actor)) {
    const lines = ["Истинная форма: регенерация не действует — «Лунная пыль»."];
    if (f.frenzy) lines.push(`Срыв: Зверь кидается на ближайшую цель с кровью; в конце раунда — попытка вернуть разум (СЛ ${REGAIN_DC}, успехов ${f.streak ?? 0} из 3).`);
    return lines;
  }
  const roll = await new Roll(formula).evaluate();
  const hp = actor.system.hp;
  const heal = Math.min(roll.total, Math.max(0, hp.max - hp.value));
  if (heal) await actor.update({ "system.hp.value": hp.value + heal });
  const lines = [`Истинная форма: регенерация ${formula}${fed ? " (ранил существо с кровью)" : ""} = ${roll.total}${heal < roll.total ? `, восстановлено ${heal}` : ""} ПЗ.`];
  if (f.frenzy) lines.push(`Срыв: Зверь кидается на ближайшую цель с кровью; в конце раунда — попытка вернуть разум (СЛ ${REGAIN_DC}, успехов ${f.streak ?? 0} из 3).`);
  return lines;
}

/** Форма закончилась: оружие формы уходит, на уровнях 1–4 — −1d6 Вын. */
export async function formEnded(effect) {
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
export async function beastFull(actor) {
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

registerCombatHook("sceneDebuff", sceneDebuff);
registerCombatHook("markFed", markFed);
registerCombatHook("drainAfterHit", drainAfterHit);
