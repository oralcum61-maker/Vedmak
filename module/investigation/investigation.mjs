// Расследование («Журнал ведьмака», стр. 145–151) — логика. Окно — module/apps/investigation-app.mjs,
// справочники — config/investigation.mjs.
//
// Тайны лежат в настройке мира `mysteries` (пишет только ведущий). Игрок проверяет улику своим персонажем:
// бросок навыка — у себя (окно с модификаторами и Удачей), итог — ведущему по сокету; ведущий сверяет его со СЛ
// улики, бросает урон Сложности или урон Фокусу и пишет карточку в чат. Фокус персонаж восстанавливает сном сам.

import { CLUE_TYPES, MYSTERY_DIFFICULTY, DEDUCTION_HINT, MYSTERY_PRESETS } from "../config/investigation.mjs";
import { SKILLS } from "../config/skills.mjs";
import { asGM, resolveActor, userOwnsAny, doneKey, setWorldSetting } from "../core/sockets.mjs";
import { registerPipeline } from "../core/pipeline.mjs";
import { postCard, esc, refuse, worldSetting, renderTemplate } from "../util.mjs";
import { bindDialog } from "../dice/dialog-ui.mjs";

const SYS = "vedmak";

/** Тайны мира (копия — правится и сохраняется целиком). */
export function mysteries() {
  try { return foundry.utils.deepClone(game.settings.get(SYS, "mysteries")?.list ?? []); } catch { return []; }
}

/** Сохранить тайны (только ведущий). */
export async function saveMysteries(list) {
  if (!game.user.isGM) return;
  await setWorldSetting("mysteries", { list });
}

/** Новая тайна по сложности. */
export function newMystery(difficulty = "average", extra = {}) {
  const c = MYSTERY_DIFFICULTY[difficulty]?.complexity ?? 50;
  return {
    id: foundry.utils.randomID(), goal: "Новая тайна", difficulty, complexity: { value: c, max: c },
    clues: [], suspects: [], participants: [], deadline: "", notes: "", visible: false, solved: false, contractId: "",
    monsterUuid: "", monsterName: "",
    // PLAN 4.357 + 4.363: заготовленные подсказки, ход дела, срок по времени мира, подозреваемые
    hints: [], log: [], deadlineAt: null, startedAt: game.time?.worldTime ?? 0,
    ...extra
  };
}

/** Новая тайна по заготовке (`MYSTERY_PRESETS`): цель, сложность и типовые улики. */
export function presetMystery(key) {
  const p = MYSTERY_PRESETS[key];
  if (!p) return newMystery();
  const m = newMystery(p.difficulty, { goal: p.goal });
  m.clues = p.clues.map(c => ({ ...newClue(), ...c }));
  return m;
}

/** Запись в ход дела (последние 200): кто, что, итог. */
export function addLog(m, text, { who = "", kind = "" } = {}) {
  m.log = [...(m.log ?? []), { t: game.time?.worldTime ?? 0, who, text, kind }].slice(-200);
}

/** Сколько осталось до срока: {left: секунд, label} или null (срок не задан). */
export function deadlineLeft(m) {
  if (!Number.isFinite(m?.deadlineAt)) return null;
  const left = m.deadlineAt - (game.time?.worldTime ?? 0);
  if (left <= 0) return { left, label: "срок вышел", over: true };
  const d = Math.floor(left / 86400), h = Math.floor((left % 86400) / 3600);
  return { left, label: `осталось ${d ? `${d} дн. ` : ""}${h} ч.`.replace(" 0 ч.", "").trim(), over: false };
}

/** Привязать тайну к заказу с Доски заказов (`contractId`). */
export async function linkMysteryContract(mysteryId, contractId) {
  if (!game.user?.isGM || !mysteryId) return null;
  return invQueued(async () => {
    const list = mysteries();
    const m = list.find(x => x.id === mysteryId);
    if (!m) return null;
    m.contractId = String(contractId ?? "");
    await saveMysteries(list);
    return m;
  });
}

/** Новая улика. */
export function newClue(extra = {}) {
  // description — что видят игроки, reveal — что открывает разгаданная улика (PLAN 4.357)
  // keyClue (×1.5 урона Сложности), redHerring (ложный след), unlocksClueId (цепочка улик), suspectId (связь с подозреваемым) — PLAN 4.363
  return {
    id: foundry.utils.randomID(), name: "Улика", type: "scene", dc: 14, obf: 0,
    revealed: false, found: false, damaged: false,
    keyClue: false, redHerring: false, unlocksClueId: "", suspectId: "",
    description: "", reveal: "",
    ...extra
  };
}

/** Новый подозреваемый / версия для доски расследования (PLAN 4.363). */
export function newSuspect(extra = {}) {
  return {
    id: foundry.utils.randomID(),
    name: "Подозреваемый",
    actorUuid: "",
    img: "icons/svg/mystery-man.svg",
    motive: "",
    alibi: "",
    status: "suspect", // suspect | prime | cleared
    visible: false,
    ...extra
  };
}

/** Является ли персонаж ведьмаком (для автобонуса «Ведьмачье чутьё +2» при осмотре следов/тел/места). */
export function isWitcherInvestigator(actor) {
  if (!actor || actor.type !== "character") return false;
  if (actor.system?.professionKey === "witcher") return true;
  const profName = String(actor.system?.profession?.name ?? "").toLowerCase();
  const raceName = String(actor.system?.race?.name ?? "").toLowerCase();
  return profName.includes("ведьмак") || raceName.includes("ведьмак");
}

const WITCHER_SENSE_CLUE_TYPES = new Set(["body", "scene", "evidence", "trace", "track", "analysis"]);

/** Бонус ведьмачьего чутья (+2) для данной улики и персонажа. */
export function witcherSenseBonus(actor, clue) {
  if (!isWitcherInvestigator(actor) || !clue) return 0;
  return WITCHER_SENSE_CLUE_TYPES.has(clue.type) ? 2 : 0;
}

/** Сбросить дневные попытки проверки улик для дела (только ведущий). */
export async function resetDailyTries(mysteryId) {
  if (!game.user?.isGM) return false;
  return invQueued(async () => {
    const list = mysteries();
    const m = list.find(x => x.id === mysteryId);
    if (!m) return false;
    for (const c of m.clues ?? []) c.tries = {};
    addLog(m, "Ведущий сбросил суточные попытки проверки улик.", { kind: "ok" });
    await saveMysteries(list);
    return true;
  });
}

/** Разместить метку ведьмачьего чутья (Region) на активной сцене, привязанную к улике (PLAN 4.363). */
export async function placeCluePin(mysteryId, clueId, { scene = canvas?.scene } = {}) {
  if (!game.user?.isGM) return refuse("Размещать метки улик на сцене может только ведущий.");
  if (!scene) return refuse("Нет активной сцены.");
  const m = mysteries().find(x => x.id === mysteryId);
  const clue = m?.clues?.find(c => c.id === clueId);
  if (!m || !clue) return null;
  const grid = Number(scene.grid?.size || canvas?.grid?.size) || 100;
  const cx = Math.round(canvas?.ready && canvas.scene?.id === scene.id && Number.isFinite(canvas.stage?.pivot?.x)
    ? canvas.stage.pivot.x : ((scene.width || 1000) / 2));
  const cy = Math.round(canvas?.ready && canvas.scene?.id === scene.id && Number.isFinite(canvas.stage?.pivot?.y)
    ? canvas.stage.pivot.y : ((scene.height || 1000) / 2));
  const lvl = (canvas?.scene?.id === scene.id ? canvas.level : null) ?? scene.initialLevel ?? null;
  const created = await scene.createEmbeddedDocuments("Region", [{
    name: `Улика: ${clue.name}`,
    color: "#c9a352",
    levels: lvl ? [lvl.id] : [],
    elevation: lvl ? { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top } : { bottom: null, top: null },
    shapes: [{ type: "ellipse", x: cx, y: cy, radiusX: Math.round(grid * 0.65), radiusY: Math.round(grid * 0.65) }],
    flags: { vedmak: { cluePin: { mysteryId: m.id, clueId: clue.id, label: clue.name } } }
  }]);
  ui.notifications.info(`Метка ведьмачьего чутья «${clue.name}» добавлена на сцену «${scene.name}».`);
  return created?.[0] ?? null;
}

/** Фокус персонажа: {value, max}. У чудовищ Фокуса нет. */
export function focusOf(actor) {
  const f = actor?.system?.focus;
  return f ? { value: f.value ?? 0, max: f.max ?? 0, lost: f.lost ?? 0 } : null;
}

/** Изменить Фокус: delta < 0 — урон, > 0 — восстановление (в пределах 0…максимум). */
async function changeFocus(actor, delta) {
  const f = focusOf(actor);
  if (!f) return null;
  const lost = Math.max(0, Math.min(f.max, f.lost - delta));
  await actor.update({ "system.focus.lost": lost });
  return Math.max(0, f.max - lost);
}

/** Игровой день (по времени мира): одну улику персонаж проверяет не чаще раза в день. */
export const gameDay = () => Math.floor((game.time?.worldTime ?? 0) / 86400);

/** Проверял ли персонаж эту улику сегодня. */
export const checkedToday = (clue, actorUuid) => clue?.tries?.[doneKey(actorUuid)] === gameDay();

/** Персонаж, которым действует пользователь: назначенный, иначе выделенный свой токен. */
export function actingActor() {
  const own = game.user.character;
  if (own) return own;
  const token = canvas?.tokens?.controlled?.find(t => t.actor?.isOwner && t.actor.type === "character");
  return token?.actor ?? null;
}

/** Навыки улики для выбора: ключ → подпись. Определяющий навык профессии — всегда можно (стр. 148). */
export function clueSkills(actor, typeKey) {
  const type = CLUE_TYPES[typeKey];
  const out = [];
  for (const key of type?.skills ?? []) {
    if (key === "defining") continue;
    if (SKILLS[key]) out.push({ key, label: SKILLS[key].label });
  }
  const ds = actor?.system?.profession?.system.definingSkill;
  if (ds?.name) out.push({ key: "defining", label: `${ds.name} (определяющий навык)` });
  return out;
}

/* ---------------------------- Проверка улики ---------------------------- */

/**
 * Проверка улики персонажем: окно выбора навыка и лишнего времени у игрока, бросок — у ведущего (итог, присланный
 * игроком, можно было подделать из консоли).
 */
export async function evidenceCheck(actor, mysteryId, clueId) {
  const m = mysteries().find(x => x.id === mysteryId);
  const clue = m?.clues.find(c => c.id === clueId);
  if (!m || !clue || !actor) return null;
  if (clue.found) return ui.notifications.info(`Улика «${clue.name}» уже разгадана.`);
  if (checkedToday(clue, actor.uuid)) {
    return ui.notifications.warn(`${actor.name} уже проверял улику «${clue.name}» сегодня — следующая попытка завтра.`);
  }
  const focus = focusOf(actor);
  if (!focus) return ui.notifications.warn("Расследуют персонажи — у чудовищ нет Фокуса.");
  if (focus.value <= 0) return ui.notifications.warn(`${actor.name}: Фокус 0 — мысли путаются, проверять улики нельзя, пока не выспится.`);
  const type = CLUE_TYPES[clue.type] ?? CLUE_TYPES.scene;
  const skills = clueSkills(actor, clue.type);
  if (!skills.length) return ui.notifications.warn("Для этой улики у персонажа нет подходящего навыка.");
  // Окно в языке окон проверок (PLAN 4.357 + 4.363): навык плитками, ведьмачье чутьё +2, помощь спутника +2
  const wSense = witcherSenseBonus(actor, clue);
  const withBase = skills.map(s => ({ ...s, base: skillBase(actor, s.key) - (clue.damaged ? 5 : 0) + wSense }));
  const content = await renderTemplate("systems/vedmak/templates/dialog/investigation-check.hbs", {
    head: { title: clue.name, subtitle: `${type.label} · ${actor.name}`, note: type.example, img: actor.img, base: withBase[0].base },
    description: clue.description || "", skills: withBase, time: type.time, damaged: clue.damaged,
    witcherSense: wSense > 0, witcherSenseMod: wSense,
    interrogation: clue.type === "interrogation",
    times: [{ value: 0, label: "Нет" }, { value: 1, label: "+1 отрезок" }, { value: 2, label: "+2 отрезка" }, { value: 3, label: "+3 отрезка" }],
    total: { base: withBase[0].base, hint: "Бросает ведущий" }
  });
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title: `Улика: ${clue.name}` }, classes: ["vedmak", "vedmak-dialog", "check-dialog"], position: { width: 520 }, content,
    render: (event, dialog) => bindDialog(dialog),
    buttons: [{ action: "ok", label: "Проверить", default: true,
      callback: (e, b) => ({
        skill: b.form.elements.skill.value,
        time: Number(b.form.elements.time?.value) || 0,
        assisted: Boolean(b.form.elements.assisted?.checked)
      }) },
      { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (!choice || choice === "cancel") return null;
  return asGM("invEvidence", { mysteryId, clueId, actorUuid: actor.uuid, skill: choice.skill, time: choice.time, assisted: choice.assisted });
}

/** Основа проверки навыком (или определяющим навыком) — для окна; сам бросок у ведущего. */
function skillBase(actor, key) {
  if (key === "defining") {
    const ds = actor.system.profession?.system.definingSkill;
    return (actor.system.stats?.[ds?.stat]?.effective ?? 0) + (Number(ds?.value) || 0) + (actor.system.derived?.actionMod ?? 0);
  }
  const sk = actor.system.skills?.[key];
  if (!sk) return 0;
  if (Number.isFinite(sk.base)) return sk.base;
  return (actor.system.stats?.[SKILLS[key]?.stat]?.effective ?? 0) + (sk.total ?? 0);
}

/** Бросок улики у ведущего: навык — только из подходящих улике, поправки — по её состоянию, чутью и помощи. */
async function rollEvidence(actor, clue, type, skill, time, { assisted = false } = {}) {
  if (!clueSkills(actor, clue.type).some(s => s.key === skill)) return null;
  const extraParts = [];
  if (time) extraParts.push({ label: "Лишнее время", value: time });
  if (assisted) extraParts.push({ label: "Помощь спутника", value: 2 });
  const wSense = witcherSenseBonus(actor, clue);
  if (wSense) extraParts.push({ label: "Ведьмачье чутьё", value: wSense });
  if (clue.damaged) extraParts.push({ label: "Улика повреждена", value: -5 });
  const subtitle = `Улика: ${clue.name} · ${type.label}`;
  const result = skill === "defining"
    ? await actor.rollDefining({ subtitle, extraParts, skipDialog: true })
    : await actor.rollSkill(skill, { subtitle, extraParts, skipDialog: true });
  if (!result) return null;
  return { total: result.total, fumble: !!result.fumble };
}

let invQueue = Promise.resolve();
export function invQueued(fn) {
  const next = invQueue.then(fn, fn);
  invQueue = next.catch(() => {});
  return next;
}

export async function handleInvEvidence({ mysteryId, clueId, actorUuid, skill, time, duel, assisted }, userId) {
  return invQueued(async () => {
    const actor = resolveActor(actorUuid);
    const isGM = !!game.users.get(userId)?.isGM;
    if (!actor || !userOwnsAny(userId, actor)) return console.warn(`vedmak | отклонена проверка улики от ${game.users.get(userId)?.name ?? userId}`);
    // Победу в словесной дуэли засчитывает только ведущий
    if (duel && !isGM) return;
    const f = focusOf(actor);
    if (!duel && (!f || f.value <= 0)) return;
    const preList = mysteries();
    const preM = preList.find(x => x.id === mysteryId);
    const preClue = preM?.clues.find(c => c.id === clueId);
    if (!preM || !preClue || preClue.found || preM.solved) return;
    if (!isGM && (!preM.visible || !preClue.revealed)) return;
    if (!duel && checkedToday(preClue, actor.uuid)) return;
    const type = CLUE_TYPES[preClue.type] ?? CLUE_TYPES.scene;
    const t = type.time ? Math.max(0, Math.min(3, Math.floor(Number(time) || 0))) : 0;
    let total = 0, fumble = false;
    if (!duel) {
      const r = await rollEvidence(actor, preClue, type, skill, t, { assisted: Boolean(assisted) });
      if (!r) return console.warn(`vedmak | проверка улики: навык «${skill}» не подходит улике «${preClue.name}»`);
      ({ total, fumble } = r);
    }
    // Перечитываем тайны после асинхронных бросков, чтобы не затереть чужие правки
    const list = mysteries();
    const m = list.find(x => x.id === mysteryId);
    const clue = m?.clues.find(c => c.id === clueId);
    if (!m || !clue || clue.found || m.solved) return;
    if (!duel && checkedToday(clue, actor.uuid)) return;
    const lines = [];
    const rolls = [];
    if (!duel) clue.tries = { ...(clue.tries ?? {}), [doneKey(actor.uuid)]: gameDay() };
    if (duel) lines.push("<p>Допрос выигран словесной дуэлью.</p>");
    if (duel || Number(total) > clue.dc) {
      clue.found = true;
      clue.revealed = true;
      if (clue.redHerring) {
        // Ложный след: улика отработана, но Сложность тайны не падает (PLAN 4.363)
        lines.push(`<p><b>Ложный след!</b> Зацепка проверена, но ведёт в тупик (Сложность осталась <b>${m.complexity.value} / ${m.complexity.max}</b>).</p>`);
        if (clue.reveal) lines.push(`<blockquote class="inv-reveal">${esc(clue.reveal)}</blockquote>`);
        addLog(m, `«${clue.name}» оказалась ложным следом.`, { who: actor.name, kind: "bad" });
      } else {
        // Урон Сложности = бросок улики + параметр (+ лишнее время) − Запутанность (ключевая улика ×1.5, не меньше 1)
        const statValue = actor.system.stats?.[type.stat]?.total ?? 0;
        const roll = await new Roll(`${type.damage} + ${statValue}${t ? ` + ${t}` : ""}`).evaluate();
        rolls.push(roll);
        let dmg = Math.max(1, roll.total - (Number(clue.obf) || 0));
        if (clue.keyClue) dmg = Math.max(1, Math.round(dmg * 1.5));
        m.complexity.value = Math.max(0, m.complexity.value - dmg);
        lines.push(`<p><b>${clue.keyClue ? "Ключевая улика разгадана (×1.5)!" : "Улика разгадана."}</b> Сложность −${dmg} (${roll.total}${clue.obf ? ` − Запутанность ${clue.obf}` : ""}): `
          + `<b>${m.complexity.value} / ${m.complexity.max}</b>.</p>`);
        if (clue.reveal) lines.push(`<blockquote class="inv-reveal">${esc(clue.reveal)}</blockquote>`);
        if (!m.complexity.value) lines.push("<p><b>Улик достаточно — тайну можно раскрыть.</b></p>");
        addLog(m, `«${clue.name}» разгадана${duel ? " словесной дуэлью" : ""}${clue.keyClue ? " (ключевая)" : ""}: Сложность −${dmg}.`, { who: actor.name, kind: "ok" });
      }
      // Цепочка улик (PLAN 4.363): разгадка автоматически открывает связанную улику игрокам!
      if (clue.unlocksClueId) {
        const nextClue = m.clues.find(c => c.id === clue.unlocksClueId);
        if (nextClue && !nextClue.revealed) {
          nextClue.revealed = true;
          lines.push(`<p><b><i class="fa-solid fa-link"></i> Новая зацепка открыта:</b> «${esc(nextClue.name)}»!</p>`);
          addLog(m, `Разгадка «${clue.name}» открыла новую улику: «${nextClue.name}».`, { kind: "ok" });
        }
      }
    } else {
      const roll = await new Roll(type.focus).evaluate();
      rolls.push(roll);
      const left = await changeFocus(actor, -roll.total);
      const fMax = focusOf(actor)?.max ?? 0;
      lines.push(`<p><b>Улика не далась.</b> Фокус −${roll.total}: ${left} / ${fMax}.${left === 0 ? " Мысли путаются — до сна улики не проверить." : ""}</p>`);
      addLog(m, `«${clue.name}» не далась (бросок ${total}): Фокус −${roll.total}.${fumble && type.fumble ? ` Критический провал: ${type.fumble}` : ""}`,
        { who: actor.name, kind: "bad" });
      if (fumble && type.fumble) {
        lines.push(`<p class="bad-inline">Критический провал: ${esc(type.fumble)}</p>`);
        if (clue.type === "analysis" || clue.type === "body") clue.damaged = true;
      }
    }
    await saveMysteries(list);
    await postCard(actor, `${m.goal}: ${clue.name}`, lines.join(""),
      { subtitle: `${actor.name} · ${type.label}`, icon: "fa-solid fa-magnifying-glass", rolls, messageMode: "public" });
  });
}

/** Ведущий засчитывает допрос, выигранный словесной дуэлью: улика разгадана, Сложность — как при успехе. */
export async function interrogationDuel(mysteryId, clueId) {
  if (!game.user.isGM) return null;
  const m = mysteries().find(x => x.id === mysteryId);
  const clue = m?.clues.find(c => c.id === clueId);
  if (!m || !clue || clue.found) return null;
  const people = m.participants.map(u => resolveActor(u)).filter(Boolean);
  if (!people.length) return ui.notifications.warn("Сначала добавьте участников расследования.");
  const content = `<div class="vedmak-roll-dialog">
    <p>Кто выиграл словесную дуэль на допросе «${esc(clue.name)}»?</p>
    <div class="form-group"><label>Победитель</label><select name="actor">${people.map(a => `<option value="${a.uuid}">${esc(a.name)}</option>`).join("")}</select></div>
    <p class="hint">Улика станет разгаданной; урон Сложности — ${esc(CLUE_TYPES.interrogation.damage)} + Эмпатия победителя.</p>
  </div>`;
  const uuid = await foundry.applications.api.DialogV2.wait({
    window: { title: "Допрос дуэлью" }, classes: ["vedmak", "vedmak-dialog"], content,
    buttons: [{ action: "ok", label: "Засчитать", default: true, callback: (e, b) => b.form.elements.actor.value },
      { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (!uuid || uuid === "cancel") return null;
  return asGM("invEvidence", { mysteryId, clueId, actorUuid: uuid, duel: true });
}

/* ------------------------- Подсказка Дедукцией ------------------------- */

/** Застряли — Дедукция СЛ 15: при успехе ведущий даёт подсказку; Фокус −1d6 в любом случае (стр. 148). */
export async function deductionHint(actor, mysteryId) {
  const m = mysteries().find(x => x.id === mysteryId);
  const f = focusOf(actor);
  if (!m || !actor || !f) return null;
  if (f.value <= 0) return ui.notifications.warn(`${actor.name}: Фокус на нуле — до сна подсказку Дедукцией не получить.`);
  return asGM("invHint", { mysteryId, actorUuid: actor.uuid });
}

export async function handleInvHint({ mysteryId, actorUuid }, userId) {
  return invQueued(async () => {
    const actor = resolveActor(actorUuid);
    const f = focusOf(actor);
    if (!actor || !f || f.value <= 0 || !userOwnsAny(userId, actor)) return;
    const m = mysteries().find(x => x.id === mysteryId);
    const isGM = !!game.users.get(userId)?.isGM;
    if (!m || (!isGM && !m.visible) || m.solved) return;
    const result = await actor.rollSkill("deduction", { subtitle: `Подсказка: ${m.goal}`, dc: DEDUCTION_HINT.dc, skipDialog: true });
    if (!result) return;
    const success = !!result.success;
    const roll = await new Roll(DEDUCTION_HINT.focus).evaluate();
    const left = await changeFocus(actor, -roll.total);
    // Заготовленная ведущим подсказка (PLAN 4.357) открывается сама; нет заготовок — подсказку даёт ведущий
    const list = mysteries();
    const mm = list.find(x => x.id === mysteryId);
    const hint = success ? (mm?.hints ?? []).find(h => !h.revealed && h.text) : null;
    if (hint) hint.revealed = true;
    if (mm) {
      addLog(mm, success ? `Подсказка Дедукцией${hint ? `: ${hint.text}` : " — ведущий подсказывает"}.` : "Подсказка Дедукцией не далась.",
        { who: actor.name, kind: success ? "ok" : "bad" });
      await saveMysteries(list);
    }
    await postCard(actor, `${m.goal}: подсказка`,
      `<p>${success ? (hint ? "<b>Мысль сложилась:</b>" : "<b>Ведущий даёт подсказку</b>, куда двигаться дальше.") : "Подсказки нет — мысль ускользнула."} `
      + `Фокус −${roll.total}: ${left} / ${f.max}.</p>${hint ? `<blockquote class="inv-reveal">${esc(hint.text)}</blockquote>` : ""}`,
      { subtitle: `${actor.name} · Дедукция`, icon: "fa-solid fa-lightbulb", rolls: [roll], messageMode: "public" });
  });
}

/* -------------------------------- Помеха -------------------------------- */

/**
 * Помеха (ведущий): один участник проходит проверку против СЛ; успех — все участники дня −2 Фокуса, провал —
 * −(1d6 + 2), критический провал — бросавший ещё −3 (стр. 150).
 */
export async function obstacle(mysteryId, { actor, skill, dc, kind }) {
  if (!game.user.isGM) return null;
  const m = mysteries().find(x => x.id === mysteryId);
  if (!m || !actor) return null;
  const result = await actor.rollSkill(skill, { subtitle: `Помеха: ${kind}`, dc });
  if (!result) return null;
  const rolls = [];
  let loss = 2;
  if (!result.success) {
    const r = await new Roll("1d6 + 2").evaluate();
    rolls.push(r);
    loss = r.total;
  }
  const rows = [];
  for (const uuid of m.participants) {
    const p = resolveActor(uuid);
    if (!focusOf(p)) continue;
    const extra = p === actor && result.fumble ? 3 : 0;
    const left = await changeFocus(p, -(loss + extra));
    rows.push(`<li>${esc(p.name)}: −${loss + extra} → ${left} / ${focusOf(p).max}</li>`);
  }
  await invQueued(async () => {
    const list = mysteries();
    const mm = list.find(x => x.id === mysteryId);
    if (!mm) return;
    addLog(mm, `Помеха «${kind}»: ${result.success ? "справились" : "выбила из колеи"}, Фокус участников −${loss}.`, { who: actor.name, kind: "bad" });
    await saveMysteries(list);
  });
  return postCard(null, `${m.goal}: помеха`,
    `<p><b>${esc(kind)}</b> — ${result.success ? "справились, но время ушло" : "помеха выбила из колеи"}.</p><ul>${rows.join("")}</ul>`,
    { icon: "fa-solid fa-road-barrier", rolls, messageMode: "public" });
}

/* --------------------------------- Сон --------------------------------- */

/** Сон (не меньше 6 часов): Фокус + Воля, ещё +1 при Дедукции 5+, +2 при 8+ (стр. 151). */
export async function restFocus(actor, { silent = false } = {}) {
  if (!actor || (!actor.isOwner && !game.user?.isGM)) return refuse("Восстановить Фокус может владелец персонажа или ведущий.");
  const f = focusOf(actor);
  if (!f) return null;
  const will = actor.system.stats.will.total;
  const ded = actor.system.skills.deduction?.value ?? 0;
  const gain = will + (ded >= 8 ? 2 : ded >= 5 ? 1 : 0);
  const before = f.value;
  const left = await changeFocus(actor, gain);
  if (silent) return { before, after: left, max: f.max, gained: Math.max(0, left - before), gain };
  return postCard(actor, "Сон: Фокус восстановлен",
    `<p>+${gain} (Воля ${will}${ded >= 5 ? `, Дедукция ${ded}` : ""}): <b>${left} / ${f.max}</b>.</p>`,
    { icon: "fa-solid fa-bed" });
}

/** Восстановление Фокуса участников активных тайн при отдыхе на Привале (пайплайн `camp.rest`). */
export async function restFocusForCamp(ctx) {
  if (!worldSetting("investigation", true)) return;
  const actor = ctx?.actor;
  if (!actor || !(ctx.days > 0)) return;
  const f = focusOf(actor);
  if (!f || f.lost <= 0) return;
  const isGM = !!game.user?.isGM;
  const isParticipant = mysteries().some(m => !m.solved
    && (isGM || m.visible !== false)
    && Array.isArray(m.participants) && m.participants.includes(actor.uuid));
  if (!isParticipant) return;
  const res = await restFocus(actor, { silent: true });
  if (res?.gained > 0 && Array.isArray(ctx.notes)) {
    ctx.notes.push(`Фокус расследования +${res.gained} (${res.after}/${res.max})`);
  }
}

registerPipeline("camp.rest", restFocusForCamp, { id: "investigation-focus", priority: 50 });

/** Ведущий меняет Фокус вручную. */
export async function setFocus(actor, value) {
  const f = focusOf(actor);
  if (!f || !actor.isOwner) return;
  await actor.update({ "system.focus.lost": Math.max(0, Math.min(f.max, f.max - (Number(value) || 0))) });
}

/* ------------------------------ Участие и раскрытие (PLAN 4.357) ------------------------------ */

/** Игрок присоединяет своего персонажа к открытому делу (бросок и Фокус — через ведущего). */
export async function joinMystery(actor, mysteryId) {
  if (!actor) return ui.notifications.warn("Назначьте себе персонажа или выделите его токен.");
  if (!focusOf(actor)) return ui.notifications.warn("Расследуют персонажи — у чудовищ нет Фокуса.");
  return asGM("invJoin", { mysteryId, actorUuid: actor.uuid });
}

export async function handleInvJoin({ mysteryId, actorUuid }, userId) {
  return invQueued(async () => {
    const actor = resolveActor(actorUuid);
    if (!actor || !focusOf(actor) || !userOwnsAny(userId, actor)) return;
    const list = mysteries();
    const m = list.find(x => x.id === mysteryId);
    const isGM = !!game.users.get(userId)?.isGM;
    if (!m || m.solved || (!isGM && !m.visible) || m.participants.includes(actor.uuid)) return;
    m.participants = [...m.participants, actor.uuid];
    addLog(m, "Присоединился к расследованию.", { who: actor.name });
    await saveMysteries(list);
  });
}

/** Ведущий раскрывает тайну: отметка, ход дела и карточка всем (заметки ведущего остаются у него). */
export async function solveMystery(mysteryId) {
  if (!game.user.isGM) return null;
  let goal = "";
  await invQueued(async () => {
    const list = mysteries();
    const m = list.find(x => x.id === mysteryId);
    if (!m || m.solved) return;
    m.solved = true;
    goal = m.goal;
    addLog(m, "Тайна раскрыта.", { kind: "ok" });
    await saveMysteries(list);
  });
  if (!goal) return null;
  return postCard(null, "Тайна раскрыта", `<p><b>${esc(goal)}</b></p>`, { icon: "fa-solid fa-magnifying-glass", messageMode: "public" });
}
