// Профессия и её древо для листа (PLAN 4.259): персонаж и НИП — один блок (templates/actor/parts/profession.hbs).

import { STATS } from "../config/stats.mjs";
import { abilityBonus } from "../config/character.mjs";
import { planProfessionTarget } from "../character/advancement.mjs";
import { hasTreeAbilityHandler } from "../combat/tree-abilities-core.mjs";
import { abilityText } from "./ability-text.mjs";

/** Способности древа с пассивной/боевой автоматикой в системе (сверх прямых обработчиков броска). */
const AUTO_TREE_ABILITIES = new Set([
  "witcher|Подготовка ведьмака",
  "witcher|Ярость",
  "warrior|Крепче стали",
  "warrior|Двуручник",
  "warrior|Двойной выстрел",
  "warrior|Максимальная дистанция",
  "medic|Лечащее прикосновение",
  "medic|Калечащая рана",
  "criminal|Прямо в глаз",
  "swordmaster|Двуручник",
  "swordmaster|Калечащий удар",
  "swordmaster|Крыло сокола",
  "poacher|Разделяющиеся снаряды",
  "poacher|Орлиный взор",
  "hunter|Мёртвый глаз",
  "fistfighter|Пьяный вояка",
  "barbarian|Ярость",
  "mercenary-leo|Избранное оружие",
  "mercenary-leo|Профессиональный трюк",
  "mercenary-leo|Боевая ясность",
  "secret-agent-leo|Coup De Grace"
]);

function hasAbilityAutomation(actor, profKey, ab) {
  if (!ab) return false;
  if (ab.mechanic) return true;
  if (profKey && AUTO_TREE_ABILITIES.has(`${profKey}|${ab.name}`)) return true;
  return hasTreeAbilityHandler(actor, ab);
}

function buildFormulaText(statKey, statVal, skillVal) {
  if (!statKey) return "Пассивная";
  const abbr = STATS[statKey]?.abbr ?? statKey;
  return `1d10 + ${abbr} ${statVal} + ${skillVal} = ${statVal + skillVal}`;
}

/**
 * Данные блока профессии или null (профессии нет).
 * @param {Actor} actor
 * @param {{definingOffer?: Function, abilityOffer?: Function}} [offers] — развитие за О.У (у персонажа в режиме развития)
 * @param {{planTarget?: object|null, planRank?: number|null, isCharacter?: boolean}} [opts] — состояние интерактивного планировщика О.У
 */
export function professionContext(actor, offers = {}, { planTarget = null, planRank = null, isCharacter = false } = {}) {
  const system = actor.system;
  const prof = system.profession;
  if (!prof) return null;
  const ps = prof.system;
  const ds = ps.definingSkill;
  const profKey = ps.key ?? "";
  const isChar = Boolean(isCharacter);

  // Планировщик О.У (только на листе персонажа, при выбранном узле древа)
  let planner = null;
  if (isChar && planTarget) {
    const rawPlan = planProfessionTarget(actor, planTarget, planRank);
    if (rawPlan.targetLabel) {
      planner = {
        ...rawPlan,
        kind: rawPlan.target?.kind ?? planTarget.kind,
        branch: rawPlan.target?.branch ?? null,
        index: rawPlan.target?.index ?? null,
        canStepDown: rawPlan.valid && rawPlan.desiredRank > rawPlan.currentRank + 1,
        canStepUp: rawPlan.valid && rawPlan.desiredRank < 10,
        canJump5: rawPlan.currentRank < 5,
        isJump5Active: rawPlan.valid && rawPlan.desiredRank === 5,
        canJump10: rawPlan.currentRank < 10,
        isJump10Active: rawPlan.valid && rawPlan.desiredRank === 10,
        hasPrereqs: rawPlan.steps.some(st => st.isPrereq),
        hasMechanicChange: Boolean(rawPlan.mechanicBefore || rawPlan.mechanicAfter),
        formulaChanged: Boolean(rawPlan.statAbbr && rawPlan.valid)
      };
    }
  }

  const defPlanStep = planner?.steps?.find(st => st.kind === "defining") ?? null;
  const abPlanMap = new Map();
  for (const st of planner?.steps ?? []) {
    if (st.kind === "ability") abPlanMap.set(`${st.branch}:${st.index}`, st);
  }

  const defStatVal = Number(system.stats[ds.stat]?.effective ?? 0);
  const defVal = Number(ds.value) || 0;
  const out = {
    id: prof.id, name: prof.name, img: prof.img, vigor: ps.vigor,
    isCharacter: isChar,
    ipHave: Math.max(0, Number(system.improvementPoints?.value ?? 0)),
    planner,
    hasPlan: Boolean(planner),
    // «Нет» в данных профессии — то же, что пусто: в шапке не писать «магия: Нет»
    magicAbilities: /^\s*(нет|—|-)?\s*$/i.test(ps.magicAbilities ?? "") ? "" : ps.magicAbilities,
    // Описание с таблицами — способности ссылаются на него («таблица … в описании профессии», PLAN 4.270)
    description: ps.description ?? "",
    defining: {
      name: ds.name, value: defVal, effect: ds.effect, statLabel: STATS[ds.stat]?.label ?? "",
      statAbbr: STATS[ds.stat]?.abbr ?? "", base: defStatVal + defVal,
      pct: Math.min(100, defVal * 10),
      gateOpen: defVal >= 5,
      isSelected: Boolean(isChar && planner?.kind === "defining"),
      inPlanChain: Boolean(defPlanStep),
      planTo: defPlanStep ? defPlanStep.to : null,
      planPct: defPlanStep ? Math.min(100, defPlanStep.to * 10) : 0,
      planCost: defPlanStep ? defPlanStep.cost : null,
      formulaText: buildFormulaText(ds.stat, defStatVal, defVal),
      hasAutomation: hasAbilityAutomation(actor, profKey, ds),
      offer: offers.definingOffer?.(actor) ?? null
    },
    branches: ps.branches.map((b, bi) => ({
      name: b.name, index: bi,
      // Колонка ветви в сетке «ветвь × уровень» (PLAN 4.277): ступени одного уровня — в одной строке
      col: bi + 1,
      // Прогресс ветви (PLAN 4.275): изучено ступеней и полоса под названием
      learned: b.abilities.filter(a => a.value > 0).length, total: b.abilities.length,
      pct: b.abilities.length ? Math.round(b.abilities.filter(a => a.value > 0).length / b.abilities.length * 100) : 0,
      abilities: b.abilities.map((ab, ai) => {
        const abVal = Number(ab.value) || 0;
        const bonus = abilityBonus(ab.mechanic, abVal);
        const unlocked = ps.isUnlocked(bi, ai);
        const prev = ai === 0 ? ds.name : b.abilities[ai - 1].name;
        // Текст карточки (PLAN 4.304): суть и пункты «Правила», как у навыков вампира
        const text = abilityText(ab.description);
        const stVal = ab.stat ? Number(system.stats[ab.stat]?.effective ?? 0) : 0;
        const planStep = abPlanMap.get(`${bi}:${ai}`) ?? null;
        const isSelected = Boolean(isChar && planner?.kind === "ability" && planner.branch === bi && planner.index === ai);
        const hasDeeperInBranch = Boolean(planner?.steps?.some(st => st.kind === "ability" && st.branch === bi && st.index > ai));
        return {
          summaryHtml: text.summary, rulesHtml: text.rules,
          ...ab, index: ai, unlocked,
          // Открыта, но ещё пуста — сюда можно вкладывать дальше
          next: unlocked && !abVal,
          // Номер ступени и полоса уровня (вкладка профессии, PLAN 4.276)
          tier: ["I", "II", "III", "IV", "V"][ai] ?? String(ai + 1), row: ai + 2, pct: Math.min(100, abVal * 10),
          lockNote: `Откроется после 5 очков в «${prev}»`,
          // Застёжка к следующей ступени: открыта, когда вложено 5
          gate: ai < b.abilities.length - 1, gateOpen: abVal >= 5,
          statAbbr: STATS[ab.stat]?.abbr ?? "",
          base: ab.stat ? stVal + abVal : null,
          mechanicNote: bonus.vigor ? `+${bonus.vigor} Эн.` : bonus.toxicity ? `+${bonus.toxicity}%` : "",
          formulaText: buildFormulaText(ab.stat, stVal, abVal),
          hasAutomation: hasAbilityAutomation(actor, profKey, ab),
          isSelected,
          inPlanChain: Boolean(planStep),
          planTo: planStep ? planStep.to : null,
          planPct: planStep ? Math.min(100, planStep.to * 10) : 0,
          planCost: planStep ? planStep.cost : null,
          planGate: Boolean(hasDeeperInBranch && (abVal >= 5 || (planStep && planStep.to >= 5))),
          offer: offers.abilityOffer?.(actor, bi, ai) ?? null
        };
      })
    }))
  };
  out.altBranches = (ps.altBranches ?? []).map((a, ai) => ({
    ...a, index: ai,
    abilities: a.abilities.map(x => ({ ...x, statAbbr: STATS[x.stat]?.abbr ?? "" })),
    targets: ps.branches.map((b, bi) => ({ index: bi, name: b.name }))
  }));
  const abilities = out.branches.flatMap(b => b.abilities);
  out.learned = abilities.filter(ab => ab.value > 0).length;
  out.total = abilities.length;
  return out;
}

/**
 * Аудит R3 (SEC-5): описание профессии и пояснения ветвей выводятся сырым HTML ({{{…}}}) — пропускаем их через
 * enrichHTML (чистка разметки и ссылки @UUID), как остальные описания листа.
 * @param {object|null} prof — результат professionContext
 * @param {Actor} actor
 */
const PROF_ENRICH_CACHE = new Map();
async function cachedEnrichProf(TE, raw, opts, scopeId) {
  if (!raw) return "";
  const key = `${opts.secrets ? 1 : 0}:${scopeId}:${raw}`;
  if (PROF_ENRICH_CACHE.has(key)) return PROF_ENRICH_CACHE.get(key);
  const out = await TE.enrichHTML(raw, opts);
  if (PROF_ENRICH_CACHE.size >= 64) PROF_ENRICH_CACHE.clear();
  PROF_ENRICH_CACHE.set(key, out);
  return out;
}

export async function enrichProfessionContext(prof, actor) {
  if (!prof) return prof;
  const TE = foundry.applications.ux.TextEditor.implementation;
  const rel = actor.system.profession ?? actor;
  const scopeId = rel?.uuid ?? "";
  const opts = { secrets: actor.isOwner, relativeTo: rel };
  const [desc, ...alts] = await Promise.all([
    cachedEnrichProf(TE, prof.description, opts, scopeId),
    ...(prof.altBranches ?? []).map(alt => cachedEnrichProf(TE, alt.extra, opts, scopeId))
  ]);
  prof.description = desc;
  (prof.altBranches ?? []).forEach((alt, i) => { alt.extra = alts[i] ?? ""; });
  return prof;
}

/** Взять другую ветвь древа вместо ветви bi (прежняя уходит в «Другие ветви» с очками — её можно вернуть). */
export async function swapBranch(actor, ai, bi) {
  const prof = actor.system.profession;
  if (!prof) return;
  const data = prof.system.toObject();
  const alt = data.altBranches[ai], old = data.branches[bi];
  if (!alt || !old) return;
  if (old.abilities.some(a => a.value > 0)) {
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Сменить ветвь" },
      content: `<p>В ветви «${foundry.utils.escapeHTML(old.name)}» уже вложены очки. Ветвь уйдёт в «Другие ветви» вместе с ними — её можно вернуть. Сменить на «${foundry.utils.escapeHTML(alt.name)}»?</p>`
    });
    if (!ok) return;
  }
  data.branches[bi] = { name: alt.name, extra: alt.extra ?? "", source: alt.source ?? "", abilities: alt.abilities };
  // Своя книга ветви; у основной ветви профессии её нет — книга профессии
  data.altBranches[ai] = { name: old.name, source: old.source || prof.system.source?.book || "", extra: old.extra ?? "", abilities: old.abilities };
  await prof.update({ "system.branches": data.branches, "system.altBranches": data.altBranches });
}
