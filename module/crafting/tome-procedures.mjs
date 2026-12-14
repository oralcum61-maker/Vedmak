// Интерактивный мастер процедур «Тома Хаоса» (PLAN 4.362, закрывает хвост PLAN 4.24/4.37):
//  1. Процедура «Слот зачарования / Дополнительный слот улучшения» — выбор конкретного оружия/брони,
//     проверка материалов (или доплата), бросок Ремесла (СЛ 25) и реальное +1 к `system.enhancementSlots`.
//  2. Алхимико-магические процедуры мутаций «Тома Хаоса» — выбор исполнителя, субъекта, ритуала мутации,
//     проверка Алхимии/Ритуалов + испытание Уст субъекта, создание ActiveEffect v14 или осложнение при провале.

import { SYSTEM_ID, esc, normName, refuse, renderTemplate, partyActors, defaultMessageMode, once } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import { SUBSTANCES } from "../config/crafting.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { performCheck } from "../dice/check.mjs";
import { bindDialog, commonFields, readCommon } from "../dice/dialog-ui.mjs";
import { playSound } from "../fx/sounds.mjs";
import { resolveActor } from "../core/sockets.mjs";
import { itemsNamed, substanceItems, hasTool, effectiveComponents } from "./craft.mjs";

const { DialogV2 } = foundry.applications.api;

const MAX_ENHANCEMENT_SLOTS = 3;

const SLOT_PROCEDURE_RE = /(?:слот\s+зачарования|дополнительный\s+слот\s+улучшения)/i;

/** Является ли чертёж процедурой добавления слота зачарования/улучшения (а не обычным предметом). */
export function isSlotProcedureRecipe(recipe) {
  if (!recipe || recipe.type !== "recipe") return false;
  const nm = String(recipe.name ?? "");
  const res = String(recipe.system?.result?.name ?? "");
  return SLOT_PROCEDURE_RE.test(nm) || SLOT_PROCEDURE_RE.test(res);
}

const v14Change = (key, value) => ({ key, type: "add", value, phase: "initial" });

/**
 * Процедуры мутаций «Тома Хаоса»: аутентичные алхимико-магические вмешательства с ценой, риском и реальными эффектами.
 */
export const TOME_MUTATIONS = {
  mutagenGraft: {
    id: "mutagenGraft",
    label: "Прививка мутагена чудовища",
    skill: "alchemy",
    dc: 18,
    costCrowns: 180,
    substances: { fulgur: 1, vermilion: 1 },
    summary: "+1 к Телосложению (+5 ПЗ макс.), лёгкая физическая метаморфоза (Эмп −1).",
    img: "systems/vedmak/assets/icons/status-frightened.svg",
    effectName: "Мутация: Прививка мутагена",
    changes: [v14Change("system.stats.body.mod", 1), v14Change("system.stats.emp.mod", -1)],
    failToxicity: 35,
    failNote: "Отторжение мутагена: резкая интоксикация (+35% токсичности) и 2d6 урона мимо брони."
  },
  venomAdaptation: {
    id: "venomAdaptation",
    label: "Закалка плоти (адаптация к ядам)",
    skill: "alchemy",
    dc: 20,
    costCrowns: 220,
    substances: { vitriol: 1, hydragenum: 1, quebrith: 1 },
    summary: "+2 к Стойкости и +1 к Воле; кровь темнеет и медленнее поддаётся токсинам.",
    img: "systems/vedmak/assets/fan/status/st-poisoned.webp",
    effectName: "Мутация: Закалка против ядов",
    changes: [v14Change("system.skills.endurance.mod", 2), v14Change("system.stats.will.mod", 1)],
    failToxicity: 45,
    failNote: "Перенасыщение витриолом: +45% токсичности и временное отравление."
  },
  catEyes: {
    id: "catEyes",
    label: "Кошачьи зрачки (сумеречное зрение)",
    skill: "alchemy",
    dc: 18,
    costCrowns: 160,
    substances: { aether: 1, rebis: 1 },
    summary: "+2 к Вниманию, вертикальные зрачки — видит в сумерках без факела (−1 к Этикету среди суеверных).",
    img: "systems/vedmak/assets/fan/status/st-invisible.webp",
    effectName: "Мутация: Кошачьи зрачки",
    changes: [v14Change("system.skills.awareness.mod", 2), v14Change("system.skills.etiquette.mod", -1)],
    failToxicity: 25,
    failNote: "Болезненная светобоязнь: +25% токсичности и временное ослепление."
  },
  nerveQuicken: {
    id: "nerveQuicken",
    label: "Ускорение нервных узлов",
    skill: "alchemy",
    dc: 22,
    costCrowns: 320,
    substances: { fulgur: 2, aether: 1, sol: 1 },
    summary: "+1 к Реакции и +1 к Скорости, но эмоциональное выгорание (Эмп −1).",
    img: "systems/vedmak/assets/fan/status/st-activeDodge.webp",
    effectName: "Мутация: Ускоренные рефлексы",
    changes: [v14Change("system.stats.ref.mod", 1), v14Change("system.stats.spd.mod", 1), v14Change("system.stats.emp.mod", -1)],
    failToxicity: 50,
    failNote: "Судороги и тремор: +50% токсичности и дезориентация."
  },
  chaosVessel: {
    id: "chaosVessel",
    label: "Чародейская трансмутация сосуда Силы",
    skill: "ritualCrafting",
    dc: 22,
    costCrowns: 350,
    substances: { caelum: 1, sol: 1, aether: 2 },
    summary: "+2 к Энергии (Vigor) и +1 к Сотворению заклинаний, но тело слабеет (Тел −1).",
    img: "systems/vedmak/assets/icons/status-flying.svg",
    effectName: "Мутация: Сосуд Хаоса",
    changes: [v14Change("system.fx.vigor", 2), v14Change("system.skills.spellCasting.mod", 1), v14Change("system.stats.body.mod", -1)],
    failToxicity: 40,
    failNote: "Выброс Хаоса: +40% токсичности и 2d6 стихийного урона."
  }
};

/* -------------------------------------------------------------------------- */
/*  Вспомогательное списание материалов                                        */
/* -------------------------------------------------------------------------- */

function isIntactGear(item) {
  const s = item?.system;
  if (!s) return false;
  if (item.type === "armor") {
    const parts = Object.values(s.sp ?? {}).filter(p => (p?.max ?? 0) > 0);
    if (parts.some(p => (Number(p.value) || 0) < p.max)) return false;
  }
  return !(s.reliability?.max > 0) || (Number(s.reliability.value) || 0) >= s.reliability.max;
}

async function consumeNamedComponents(actor, compList) {
  const remById = new Map();
  const deleteIds = new Set();
  const consumed = [];
  for (const c of compList) {
    let need = Math.max(0, Math.floor(Number(c.quantity) || 0));
    for (const item of itemsNamed(actor, c.name)) {
      if (need <= 0) break;
      const have = remById.has(item.id) ? remById.get(item.id) : (Number(item.system.quantity ?? 1) || 0);
      if (have <= 0) continue;
      const take = Math.min(have, need);
      need -= take;
      const left = have - take;
      remById.set(item.id, left);
      if (left <= 0) deleteIds.add(item.id);
      const snap = item.toObject();
      delete snap._id;
      consumed.push({ data: snap, quantity: take });
    }
  }
  const updates = [];
  for (const [_id, left] of remById.entries()) {
    if (left > 0 && !deleteIds.has(_id)) updates.push({ _id, "system.quantity": left });
  }
  const deletes = [...deleteIds];
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (deletes.length) await actor.deleteEmbeddedDocuments("Item", deletes);
  return consumed;
}

async function consumeSubstances(actor, subsMap) {
  const remById = new Map();
  const deleteIds = new Set();
  for (const [key, needRaw] of Object.entries(subsMap ?? {})) {
    let need = Math.max(0, Math.floor(Number(needRaw) || 0));
    for (const item of substanceItems(actor, key)) {
      if (need <= 0) break;
      const have = remById.has(item.id) ? remById.get(item.id) : (Number(item.system.quantity ?? 1) || 0);
      if (have <= 0) continue;
      const take = Math.min(have, need);
      need -= take;
      const left = have - take;
      remById.set(item.id, left);
      if (left <= 0) deleteIds.add(item.id);
    }
  }
  const updates = [];
  for (const [_id, left] of remById.entries()) {
    if (left > 0 && !deleteIds.has(_id)) updates.push({ _id, "system.quantity": left });
  }
  const deletes = [...deleteIds];
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (deletes.length) await actor.deleteEmbeddedDocuments("Item", deletes);
}

/* -------------------------------------------------------------------------- */
/*  Процедура 1: Добавление слота зачарования / улучшения                     */
/* -------------------------------------------------------------------------- */

export async function runSlotProcedure(actor, recipe = null, { skipDialog = false, targetItemId = "", mod = 0 } = {}) {
  if (!actor) return refuse("Не выбран мастер для процедуры.");
  if (!game.user.isGM && !actor.isOwner) return refuse("Нет прав управлять этим персонажем.");

  return once(actor, "tomeSlotProc", async () => {
    const eligible = actor.items.filter(i =>
      ["weapon", "armor"].includes(i.type)
      && i.system?.category !== "natural"
      && isIntactGear(i)
    );
    if (!eligible.length) {
      return ui.notifications.warn("У персонажа нет целого не-естественного оружия или брони, которым можно добавить слот улучшения.");
    }

    const dc = Number(recipe?.system?.dc) || 25;
    const comps = recipe
      ? effectiveComponents(recipe)
      : [{ name: "Метеорит", quantity: 4 }, { name: "Дымная пыль", quantity: 2 }];
    const surcharge = Number(recipe?.system?.surcharge) || 350;
    const crowns = actor.system.money?.crowns ?? 0;

    const compRows = comps.map(c => {
      const have = itemsNamed(actor, c.name).reduce((s, i) => s + (i.system.quantity ?? 1), 0);
      return { name: c.name, need: c.quantity, have, ok: have >= c.quantity };
    });
    const materialsOk = compRows.every(c => c.ok);
    const toolsOk = hasTool(actor, "craftsman");

    const targetChoices = eligible.map(i => {
      const cur = Number(i.system.enhancementSlots) || 0;
      const maxed = cur >= MAX_ENHANCEMENT_SLOTS;
      return {
        id: i.id,
        name: i.name,
        typeLabel: i.type === "weapon" ? "Оружие" : "Броня",
        cur,
        next: cur + 1,
        maxed,
        selected: targetItemId ? i.id === targetItemId : !maxed
      };
    });

    let cfg = {
      mode: "slot",
      targetItemId: targetItemId || targetChoices.find(c => !c.maxed)?.id || targetChoices[0].id,
      surcharge: !materialsOk && crowns >= surcharge,
      toolsOverride: !toolsOk,
      blueprint: Boolean(recipe),
      mod: Number(mod) || 0,
      luck: 0,
      messageMode: game.settings.get("core", "messageMode")
    };

    if (!skipDialog) {
      const base = actor.system.skills?.crafting?.base ?? 0;
      const content = await renderTemplate("systems/vedmak/templates/dialog/tome-procedure.hbs", {
        mode: "slot",
        title: recipe?.name || "Процедура: Слот зачарования / улучшения",
        actor,
        dc,
        base,
        crowns,
        surcharge,
        canSurcharge: crowns >= surcharge,
        compRows,
        materialsOk,
        toolsOk,
        hasRecipe: Boolean(recipe),
        targetChoices,
        maxSlots: MAX_ENHANCEMENT_SLOTS,
        ...commonFields({ luckMax: actor.system.luck?.value ?? 0 })
      });
      const picked = await DialogV2.wait({
        window: { title: "Процедура: Слот зачарования", icon: "fa-solid fa-gem" },
        classes: ["vedmak", "vedmak-dialog", "check-dialog"],
        position: { width: 540 },
        content,
        render: (_ev, dialog) => bindDialog(dialog),
        buttons: [
          {
            action: "run",
            label: "Провести процедуру",
            default: true,
            callback: (_e, btn) => {
              const f = btn.form.elements;
              return {
                ...readCommon(f, actor.system.luck?.value ?? 0),
                targetItemId: f.targetItemId?.value ?? "",
                surcharge: !!f.surcharge?.checked,
                toolsOverride: !!f.toolsOverride?.checked,
                blueprint: !!f.blueprint?.checked
              };
            }
          },
          { action: "cancel", label: "Отмена" }
        ],
        rejectClose: false
      });
      if (!picked || picked === "cancel") return null;
      cfg = { ...cfg, ...picked };
    }

    // Повторно проверяем предмет, инструменты и материалы прямо перед списанием
    const targetItem = actor.items.get(cfg.targetItemId);
    if (!targetItem || !["weapon", "armor"].includes(targetItem.type)) {
      return ui.notifications.warn("Выберите оружие или броню для добавления слота.");
    }
    if (targetItem.system?.category === "natural") {
      return ui.notifications.warn("Нельзя добавить слот зачарования к естественному оружию.");
    }
    if (!isIntactGear(targetItem)) {
      return ui.notifications.warn(`«${targetItem.name}» повреждено — сначала почините предмет до полной надёжности и ПБ.`);
    }
    const curSlots = Number(targetItem.system.enhancementSlots) || 0;
    if (curSlots >= MAX_ENHANCEMENT_SLOTS) {
      return ui.notifications.warn(`У предмета «${targetItem.name}» уже максимум ячеек (${curSlots}/${MAX_ENHANCEMENT_SLOTS}).`);
    }
    const toolsNow = hasTool(actor, "craftsman");
    if (!toolsNow && !cfg.toolsOverride) {
      return ui.notifications.warn("Нужны инструменты ремесленника (или отметьте наличие мастерской).");
    }
    const materialsNow = comps.every(c =>
      itemsNamed(actor, c.name).reduce((s, i) => s + (i.system.quantity ?? 1), 0) >= c.quantity
    );
    if (!materialsNow && !cfg.surcharge) {
      return ui.notifications.warn("Не хватает материалов (можно отметить доплату кронами в поселении).");
    }

    let consumed = [];
    if (cfg.surcharge) {
      const curMoney = actor.system.money?.crowns ?? 0;
      if (curMoney < surcharge) return ui.notifications.warn(`Недостаточно крон (${curMoney}/${surcharge}).`);
      await actor.update({ "system.money.crowns": curMoney - surcharge });
    } else {
      consumed = await consumeNamedComponents(actor, comps);
    }

    const extra = [];
    if (cfg.blueprint) extra.push({ label: "Чертёж перед глазами", value: 2 });
    if (cfg.mod) extra.push({ label: "Модификатор", value: cfg.mod });
    const parts = buildSkillParts(actor, "crafting", { extra });
    const roll = await performCheck({
      actor,
      title: `Слот зачарования: ${targetItem.name}`,
      parts,
      dc,
      luck: cfg.luck,
      toChat: false
    });

    let finalSlots = curSlots;
    if (roll.success) {
      const liveTarget = actor.items.get(targetItem.id);
      const liveSlots = Number(liveTarget?.system?.enhancementSlots) || 0;
      if (liveTarget && liveSlots < MAX_ENHANCEMENT_SLOTS) {
        const prevCount = Number(liveTarget.getFlag?.(SYSTEM_ID, "slotProcedureCount")) || 0;
        finalSlots = liveSlots + 1;
        await liveTarget.update({
          "system.enhancementSlots": finalSlots,
          [`flags.${SYSTEM_ID}.slotProcedureCount`]: prevCount + 1
        });
        playSound("craft-forge");
      }
    }

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      rolls: roll.rolls ?? (roll.roll ? [roll.roll] : []),
      content: `<div class="vedmak-card">
        <header class="card-head">
          <span class="card-glyph"><i class="fa-solid fa-gem"></i></span>
          <div class="card-ident">
            <span class="card-name">Процедура: Слот зачарования</span>
            <span class="card-sub">${esc(targetItem.name)} · СЛ ${dc}</span>
          </div>
          <div class="card-value"><b>${roll.total}</b><span class="cap">${roll.success ? "Успех" : "Провал"}</span></div>
        </header>
        <div class="card-body">
          ${roll.success
            ? `<p><b>${esc(actor.name)}</b> успешно вырезал и пропитал новый слот на <b>${esc(targetItem.name)}</b>: ячеек усилений теперь <b>${curSlots} → ${finalSlots}</b>.</p>`
            : `<p><b>Провал!</b> Материалы потрачены впустую, структура <b>${esc(targetItem.name)}</b> не приняла новое гнездо (${curSlots} яч.).</p>`}
        </div>
      </div>`,
      flags: {
        vedmak: {
          craft: {
            actorUuid: actor.uuid,
            recipeName: recipe?.name || "Слот зачарования",
            resultName: `Слот зачарования (${targetItem.name})`,
            dc,
            skill: "crafting",
            formula: false,
            blueprint: !!cfg.blueprint,
            consumed: roll.success ? [] : consumed,
            recycled: false
          }
        }
      }
    }, { messageMode: defaultMessageMode(cfg.messageMode) });

    return { success: roll.success, targetItem, slots: finalSlots };
  });
}

/* -------------------------------------------------------------------------- */
/*  Процедура 2: Мутации «Тома Хаоса»                                          */
/* -------------------------------------------------------------------------- */

export async function runMutationProcedure(actor, { mutationId = "mutagenGraft", subjectUuid = "", skipDialog = false } = {}) {
  if (!actor) return refuse("Не выбран исполнитель процедуры мутации.");
  if (!game.user.isGM && !actor.isOwner) return refuse("Нет прав управлять этим персонажем.");

  return once(actor, "tomeMutationProc", async () => {
    const subjects = [actor, ...partyActors().filter(a => a.id !== actor.id)];
    const crowns = actor.system.money?.crowns ?? 0;

    let cfg = {
      mutationId,
      subjectUuid: subjectUuid || actor.uuid,
      surcharge: false,
      mod: 0,
      luck: 0,
      messageMode: game.settings.get("core", "messageMode")
    };

    if (!skipDialog) {
      const mutList = Object.values(TOME_MUTATIONS).map(m => {
        const subText = Object.entries(m.substances)
          .map(([k, n]) => `${SUBSTANCES[k]?.label ?? k} ×${n}`)
          .join(", ");
        const subOk = Object.entries(m.substances).every(([k, n]) =>
          substanceItems(actor, k).reduce((s, i) => s + (i.system.quantity ?? 1), 0) >= n
        );
        return {
          ...m,
          skillLabel: SKILLS[m.skill]?.label ?? m.skill,
          subText,
          subOk,
          selected: m.id === mutationId
        };
      });
      const content = await renderTemplate("systems/vedmak/templates/dialog/tome-procedure.hbs", {
        mode: "mutation",
        title: "Процедура мутации (Том Хаоса)",
        actor,
        crowns,
        mutList,
        subjects: subjects.map(s => ({
          uuid: s.uuid,
          name: s.name,
          stun: s.system.derived?.stun ?? 5,
          selected: s.uuid === cfg.subjectUuid
        })),
        ...commonFields({ luckMax: actor.system.luck?.value ?? 0 })
      });
      const picked = await DialogV2.wait({
        window: { title: "Процедуры мутаций «Тома Хаоса»", icon: "fa-solid fa-dna" },
        classes: ["vedmak", "vedmak-dialog", "check-dialog"],
        position: { width: 580 },
        content,
        render: (_ev, dialog) => bindDialog(dialog),
        buttons: [
          {
            action: "run",
            label: "Начать ритуал мутации",
            default: true,
            callback: (_e, btn) => {
              const f = btn.form.elements;
              return {
                ...readCommon(f, actor.system.luck?.value ?? 0),
                mutationId: f.mutationId?.value || "mutagenGraft",
                subjectUuid: f.subjectUuid?.value || actor.uuid,
                surcharge: !!f.surcharge?.checked
              };
            }
          },
          { action: "cancel", label: "Отмена" }
        ],
        rejectClose: false
      });
      if (!picked || picked === "cancel") return null;
      cfg = { ...cfg, ...picked };
    }

    const mut = TOME_MUTATIONS[cfg.mutationId] ?? TOME_MUTATIONS.mutagenGraft;
    const subject = resolveActor(cfg.subjectUuid) ?? actor;
    if (!game.user.isGM && !subject.isOwner) {
      return refuse("Для проведения мутации над чужим персонажем нужен ведущий.");
    }

    // Не допускаем бесконечного стака одной и той же мутации на субъекте
    const alreadyHasMutation = () => subject.effects.some(e => e.flags?.[SYSTEM_ID]?.tomeMutation === mut.id);
    if (alreadyHasMutation()) {
      return refuse(`У «${subject.name}» уже есть мутация «${mut.effectName}» — повторное наложение невозможно.`);
    }

    const subOk = Object.entries(mut.substances).every(([k, n]) =>
      substanceItems(actor, k).reduce((s, i) => s + (i.system.quantity ?? 1), 0) >= n
    );
    if (!subOk && !cfg.surcharge) {
      return ui.notifications.warn("Не хватает алхимических субстанций (отметьте доплату кронами или пополните запасы).");
    }

    if (cfg.surcharge) {
      const curMoney = actor.system.money?.crowns ?? 0;
      if (curMoney < mut.costCrowns) {
        return ui.notifications.warn(`Недостаточно крон для реагентов (${curMoney}/${mut.costCrowns}).`);
      }
      await actor.update({ "system.money.crowns": curMoney - mut.costCrowns });
    } else {
      await consumeSubstances(actor, mut.substances);
    }

    const extra = cfg.mod ? [{ label: "Модификатор", value: cfg.mod }] : [];
    const parts = buildSkillParts(actor, mut.skill, { extra });
    const procRoll = await performCheck({
      actor,
      title: `Мутация: ${mut.label}`,
      parts,
      dc: mut.dc,
      luck: cfg.luck,
      toChat: false
    });

    // Испытание Устойчивости субъекта (d10 < Уст)
    const stunThreshold = Number(subject.system.derived?.stun ?? 5);
    const stunDie = await new Roll("1d10").evaluate();
    const stunTotal = stunDie.total;
    const stunPassed = stunTotal < stunThreshold;

    const fullSuccess = procRoll.success && stunPassed;
    let effectCreated = null;

    if (fullSuccess) {
      if (!alreadyHasMutation()) {
        const [eff] = await subject.createEmbeddedDocuments("ActiveEffect", [{
          name: mut.effectName,
          img: mut.img,
          description: `<p>${esc(mut.summary)}</p>`,
          system: { changes: foundry.utils.deepClone(mut.changes) },
          flags: { [SYSTEM_ID]: { tomeMutation: mut.id } }
        }]);
        effectCreated = eff ?? null;
      }
      playSound("craft-alch");
    } else {
      // Осложнение: добавляем токсичность субъекту
      const curTox = Number(subject.system.toxicity?.value ?? 0);
      const maxTox = Number(subject.system.toxicity?.max ?? 100) || 100;
      const nextTox = Math.min(maxTox, curTox + mut.failToxicity);
      if ("toxicity" in (subject.system ?? {})) {
        await subject.update({ "system.toxicity.value": nextTox });
      }
    }

    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      rolls: [...(procRoll.rolls ?? (procRoll.roll ? [procRoll.roll] : [])), stunDie],
      content: `<div class="vedmak-card">
        <header class="card-head">
          <span class="card-glyph"><i class="fa-solid fa-dna"></i></span>
          <div class="card-ident">
            <span class="card-name">Том Хаоса: ${esc(mut.label)}</span>
            <span class="card-sub">Мастер: ${esc(actor.name)} · Субъект: ${esc(subject.name)}</span>
          </div>
          <div class="card-value"><b>${procRoll.total}</b><span class="cap">${fullSuccess ? "Успех" : "Осложнение"}</span></div>
        </header>
        <div class="card-body">
          <p><b>Процедура (${esc(SKILLS[mut.skill]?.label ?? mut.skill)} СЛ ${mut.dc}):</b> ${procRoll.total} — ${procRoll.success ? "<b>Успех</b>" : "<b>Провал</b>"}.</p>
          <p><b>Испытание Уст (${esc(subject.name)}, порог &lt; ${stunThreshold}):</b> d10 = <b>${stunTotal}</b> — ${stunPassed ? "<b>Выдержал</b>" : "<b>Не выдержал</b>"}.</p>
          ${fullSuccess
            ? `<p><b>Мутация прижилась!</b> На <b>${esc(subject.name)}</b> наложен постоянный эффект «<b>${esc(mut.effectName)}</b>»: ${esc(mut.summary)}</p>`
            : `<p><b>Осложнение мутации:</b> ${esc(mut.failNote)}</p>`}
        </div>
      </div>`,
      flags: {
        vedmak: {
          tomeMutation: {
            actorUuid: actor.uuid,
            subjectUuid: subject.uuid,
            mutationId: mut.id,
            success: fullSuccess
          }
        }
      }
    }, { messageMode: defaultMessageMode(cfg.messageMode) });

    return { success: fullSuccess, procRoll, stunPassed, effect: effectCreated };
  });
}

/** Универсальная точка входа: выбор между процедурой слота и мутацией Тома Хаоса. */
export async function openTomeProcedureDialog(actor = null, { mode = "choose", recipe = null } = {}) {
  const who = actor
    ?? (canvas?.tokens?.controlled?.[0]?.actor?.type === "character" ? canvas.tokens.controlled[0].actor : null)
    ?? game.user?.character
    ?? partyActors()[0];
  if (!who) return refuse("Нет доступного персонажа для проведения процедуры Тома Хаоса.");
  if (mode === "slot" || recipe) return runSlotProcedure(who, recipe);
  if (mode === "mutation") return runMutationProcedure(who);

  const pick = await DialogV2.wait({
    window: { title: "Процедуры «Тома Хаоса»", icon: "fa-solid fa-flask-vial" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 460 },
    content: `<p style="margin:0 0 8px">Выберите процедуру для персонажа <b>${esc(who.name)}</b>:</p>
      <p class="hint" style="margin:0">• <b>Слот зачарования</b> — вырезает и пропитывает дополнительную ячейку усиления (+1) на выбранном оружии или броне (СЛ 25).<br>
      • <b>Ритуал мутации</b> — алхимико-магическое изменение тела с проверкой СЛ и испытанием Уст субъекта.</p>`,
    buttons: [
      { action: "slot", label: "Слот зачарования (+1)", icon: "fa-solid fa-gem", default: true },
      { action: "mutation", label: "Ритуал мутации", icon: "fa-solid fa-dna" },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (pick === "slot") return runSlotProcedure(who);
  if (pick === "mutation") return runMutationProcedure(who);
  return null;
}
