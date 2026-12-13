// Бросок несчастного случая (хоумрул «Боевые приёмы», стр. 7): 3d10 без взрыва против навыка жертвы
// и защищённый обработчик сокета `applyMishapCrit` для нанесения критического ранения на стороне ГМ.

import { CRIT_LEVELS, CRIT_WOUNDS, locationsForActor, critLevelFor, critWoundFor } from "../../config/combat.mjs";
import { SKILLS } from "../../config/skills.mjs";
import { resolveActor, registerGMHandler, userOwnsAny } from "../../core/sockets.mjs";
import { postCard } from "../../core/cards.mjs";
import { buildSkillParts } from "../../core/skill-parts.mjs";
import { markDead, proxyMessageMode } from "../common.mjs";
import { getCombatHook } from "../combat-hooks.mjs";
import { isImmortalPC, immortalDamageNote } from "../immortality.mjs";
import { flightAfterDamage, withDeferredFlight } from "../monster-traits.mjs";
import { steelAfterDamage } from "../tree-abilities.mjs";
import { dialogCheck } from "../../dice/check.mjs";
import { esc, refuse, ringHtml, defaultMessageMode } from "../../util.mjs";

const SYS = "vedmak";
const MISHAP_SKILLS = ["athletics", "dodge", "awareness", "brawling", "riding", "endurance"];

/**
 * Атакующий бросок несчастного случая (стр. 7): немодифицированный 3d10 БЕЗ взрыва против проверки навыка жертвы.
 * Если 3d10 > проверки на 7+/10+/13+/15+ — наносит критическое ранение соответствующего уровня!
 */
export async function rollMishap(actor, { skill = "athletics", label = "Несчастный случай", extraDice = 0, avoidDamage = false, skipDialog = false } = {}) {
  if (!actor) return refuse("Выберите персонажа для броска несчастного случая.");
  if (!actor.isOwner && !game.user?.isGM) return refuse("Бросок за персонажа делает его владелец или ведущий.");

  let cfg = { skill, extraDice: Math.max(0, Number(extraDice) || 0), avoidDamage: !!avoidDamage, label };
  if (!skipDialog) {
    const skillOpts = MISHAP_SKILLS.map(k => {
      const base = actor.system.skills?.[k]?.base ?? 0;
      return `<option value="${k}"${k === cfg.skill ? " selected" : ""}>${esc(SKILLS[k]?.label ?? k)} (основа ${base})</option>`;
    }).join("");
    const content = `
      <div class="vedmak-roll-dialog ct-mishap-dlg">
        <header class="dlg-head">
          <div class="dlg-ident">
            <span class="dlg-title">Бросок несчастного случая</span>
            <span class="dlg-sub">${esc(actor.name)} · не взрывающиеся 3d10 против навыка</span>
          </div>
          <div class="dlg-base"><span class="cap">КОСТИ</span><b>${3 + cfg.extraDice}d10</b></div>
        </header>
        <div class="dlg-body">
          <div class="form-group">
            <label>Причина</label>
            <input type="text" name="label" value="${esc(cfg.label)}">
          </div>
          <div class="form-group">
            <label>Навык защиты</label>
            <select name="skill">${skillOpts}</select>
          </div>
          <div class="form-group">
            <label>Дополнительные d10 (очень большая высота / тяжёлая опасность)</label>
            <input type="number" name="extraDice" value="${cfg.extraDice}" min="0" max="5" step="1">
          </div>
          <label class="ct-check-row">
            <input type="checkbox" name="avoidDamage" ${cfg.avoidDamage ? "checked" : ""}>
            <span>При успехе избегает не только крита, но и всего урона (на усмотрение ведущего)</span>
          </label>
        </div>
      </div>`;
    const res = await foundry.applications.api.DialogV2.wait({
      window: { title: "Бросок несчастного случая (3d10)", icon: "fa-solid fa-triangle-exclamation" },
      classes: ["vedmak", "vedmak-dialog", "ct-dialog"],
      position: { width: 460 },
      content,
      buttons: [{
        action: "roll", label: "Бросить 3d10", default: true,
        callback: (_ev, btn) => {
          const f = btn.form.elements;
          return {
            label: f.label.value.trim() || "Несчастный случай",
            skill: f.skill.value,
            extraDice: Math.max(0, Math.min(5, Number(f.extraDice.value) || 0)),
            avoidDamage: !!f.avoidDamage.checked
          };
        }
      }, { action: "cancel", label: "Отмена" }],
      rejectClose: false
    });
    if (!res || res === "cancel") return null;
    cfg = res;
  }

  const diceCount = 3 + cfg.extraDice;
  const mishapRoll = await new Roll(`${diceCount}d10`).evaluate();
  const parts = buildSkillParts(actor, cfg.skill);
  const check = await dialogCheck({
    actor, title: `Защита: ${SKILLS[cfg.skill]?.label ?? cfg.skill}`,
    subtitle: `${cfg.label} (против ${diceCount}d10 = ${mishapRoll.total})`,
    parts, dc: mishapRoll.total, skipDialog: true, toChat: false
  });
  const checkTotal = check?.total ?? 0;
  const margin = mishapRoll.total - checkTotal;
  const critLevel = margin > 0 ? critLevelFor(margin) : null;
  const critCfg = critLevel ? CRIT_LEVELS[critLevel] : null;
  const diceVals = mishapRoll.dice[0]?.results?.map(r => r.result).join(" + ") ?? "";

  const outcomeHtml = margin <= 0
    ? `<div class="outcome success">${cfg.avoidDamage ? "Успех — избегает урона и критического ранения!" : "Успех — критического ранения нет."}</div>`
    : critLevel
      ? `<div class="outcome failure">Превышение на ${margin} — <b>${esc(critCfg.label)} критическое ранение</b> (+${critCfg.bonus} урона мимо брони)!</div>`
      : `<div class="outcome failure">Несчастный случай выше на ${margin}, но до критического ранения (7+) не дотянуло.</div>`;

  const applyBtn = critLevel
    ? `<div class="card-buttons"><button type="button" class="primary" data-vedmak="ctMishapCrit" data-actor="${esc(actor.token?.uuid ?? actor.uuid)}" data-fallback="${esc(actor.uuid)}" data-level="${critLevel}">Нанести крит (${esc(critCfg.label)}, +${critCfg.bonus} ПЗ)</button></div>`
    : "";

  const content = `<div class="vedmak-card defense ${critLevel ? "is-hit is-crit" : margin <= 0 ? "is-miss" : "is-hit"}">
    <header class="card-head">
      <img src="${esc(actor.img)}" alt="">
      <div class="card-ident">
        <span class="card-name">Несчастный случай: ${esc(cfg.label)}</span>
        <span class="card-sub">${esc(actor.name)} · ${esc(SKILLS[cfg.skill]?.label ?? cfg.skill)} ${checkTotal} против ${diceCount}d10 (${diceVals})</span>
      </div>
      <div class="card-value">${ringHtml()}<b>${mishapRoll.total}</b><span class="cap">${diceCount}d10</span></div>
    </header>
    <div class="card-body">${outcomeHtml}</div>
    ${applyBtn}
  </div>`;

  const card = await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content,
    rolls: [mishapRoll, ...(check?.rolls ?? [])],
    flags: {
      [SYS]: {
        mishap: {
          actorUuid: actor.uuid,
          tokenUuid: actor.token?.uuid ?? null,
          mishapTotal: mishapRoll.total,
          checkTotal, margin, critLevel, applied: false
        }
      }
    }
  }, { messageMode: defaultMessageMode() });

  return { card, mishapTotal: mishapRoll.total, checkTotal, margin, critLevel };
}

registerGMHandler("applyMishapCrit", async ({ actorUuid, level, messageId }, userId) => {
  const user = game.users.get(userId);
  const msg = messageId ? game.messages.get(messageId) : null;
  const mishap = msg?.flags?.[SYS]?.mishap;
  if (mishap?.applied) return;
  const verifiedLevel = user?.isGM ? (mishap?.critLevel ?? level) : mishap?.critLevel;
  const lvl = CRIT_LEVELS[verifiedLevel];
  if (!lvl) return;
  const targetUuid = user?.isGM ? (actorUuid || mishap?.tokenUuid || mishap?.actorUuid) : (mishap?.tokenUuid || mishap?.actorUuid);
  const actor = resolveActor(targetUuid) ?? resolveActor(mishap?.actorUuid);
  if (!actor) return;
  if (!user?.isGM && (!mishap || !userOwnsAny(userId, actor))) return;

  const run = async () => {
    const r = await new Roll("2d6").evaluate();
    const woundKey = critWoundFor(verifiedLevel, r.total, actor.system.effectiveAnatomy ?? "fourNoTail");
    const cfg = woundKey ? CRIT_WOUNDS[woundKey] : null;
    const table = locationsForActor(actor);
    const loc = Object.keys(table).find(k => table[k].crit === cfg?.zone) ?? "torso";
    const organless = cfg?.organ && actor.system.lacksAnatomy;
    const bonus = organless ? lvl.spiritBonus : lvl.bonus;

    const sys = actor.system;
    const hpBefore = sys.hp?.value ?? 0;
    const wasDying = hpBefore < 0;
    const updates = {};
    const mishapLines = [];
    let dmgLeft = bonus;
    if ((sys.adrenaline?.tempHp ?? 0) > 0 && dmgLeft > 0) {
      const absorbed = Math.min(dmgLeft, sys.adrenaline.tempHp);
      dmgLeft -= absorbed;
      const leftTemp = sys.adrenaline.tempHp - absorbed;
      updates["system.adrenaline.tempHp"] = leftTemp;
      mishapLines.push(`Временные ПЗ (адреналин) поглотили ${absorbed} (осталось ${leftTemp}).`);
    }
    const hpAfter = hpBefore - dmgLeft;
    updates["system.hp.value"] = hpAfter;
    mishapLines.push(`Дополнительный урон мимо брони: −${dmgLeft} ПЗ (${hpBefore} → ${hpAfter}).`);

    let deathSave = false;
    let steelSave = null;
    if (dmgLeft > 0) {
      if (hpAfter < 0 && isImmortalPC(actor)) {
        mishapLines.push(...immortalDamageNote(actor, hpAfter).lines);
      } else if (hpAfter < 0 && (steelSave = await steelAfterDamage(actor, hpAfter))) {
        mishapLines.push(`Крепче стали: проверка СЛ ${steelSave.dc} — успех: сражается, как ниже порога ранения; провал: при смерти.`);
      } else if (hpAfter < 0) {
        deathSave = true;
        if (wasDying) updates["system.deathSaves.penalty"] = (sys.deathSaves?.penalty ?? 0) + 1;
        mishapLines.push(wasDying ? "Ранен при смерти: порог испытания −1, новое испытание против смерти." : "При смерти! Испытание против смерти.");
      }
    }
    await actor.update(updates);

    let forcedFlight = null;
    if (cfg && !organless) {
      const woundSys = { wound: woundKey, location: loc, state: "fresh" };
      if (woundKey === "lostTeeth") woundSys.teeth = (await new Roll("1d10").evaluate()).total;
      if (cfg.states.fresh.mods.stunEvery === "1d6" && game.combat?.started) {
        woundSys.nextStunRound = game.combat.round + (await new Roll("1d6").evaluate()).total;
      }
      const [createdWound] = await actor.createEmbeddedDocuments("Item", [{
        name: cfg.label, type: "critWound", img: cfg.img ?? "icons/skills/wounds/injury-body-pain-gray.webp",
        system: woundSys
      }]);
      if (woundSys.teeth) mishapLines.push(`Выбито зубов: ${woundSys.teeth}.`);
      const m = cfg.states.fresh.mods;
      const golemAuto = actor.effects.some(e => e.active && e.flags?.[SYS]?.golemAutoStabilize);
      if (golemAuto && (m.bleeding || m.poisoned)) {
        if (createdWound) await createdWound.update({ "system.state": "stabilized" });
        mishapLines.push("Отвар из голема: критическое ранение с кровотечением/ядом стабилизировано автоматически.");
      } else {
        if (m.bleeding) await actor.toggleStatusEffect("bleeding", { active: true });
        if (m.poisoned) await actor.toggleStatusEffect("poisoned", { active: true });
      }
      if (m.suffocating) await actor.toggleStatusEffect("suffocating", { active: true });
      // Падение летящего после крита крыла выполняем ПОСЛЕ освобождения serialByActor (иначе deadlock в fallDamage!)
      if (m.noFlight && actor.statuses.has("flying")) {
        forcedFlight = { reason: cfg.label };
      }
      if (isImmortalPC(actor) && (m.deathSave || m.death)) {
        mishapLines.push("Бессмертие: смертельное ранение не убивает высшего вампира.");
      } else {
        if (m.deathSave) { deathSave = true; mishapLines.push("Травма сердца: немедленное испытание против смерти."); }
        if (m.death) {
          await markDead(actor);
          mishapLines.push("Смертельное ранение — мгновенная смерть.");
          deathSave = false;
          steelSave = null;
        }
      }
      if (cfg.states.fresh.text) mishapLines.push(cfg.states.fresh.text);
    } else if (organless) {
      mishapLines.push("У существа нет органов — применён повышенный бонусный урон.");
    }

    return { cfg, r, mishapLines, forcedFlight, deathSave, steelSave, dealt: Math.max(0, hpBefore - (actor.system.hp?.value ?? hpAfter)) };
  };

  const serial = getCombatHook("serialByActor");
  const res = await (serial ? serial(actor, () => withDeferredFlight(actor, run)) : withDeferredFlight(actor, run));
  if (!res) return;
  if (res.forcedFlight) {
    res.mishapLines.push(...await flightAfterDamage(actor, 0, { forced: true, reason: res.forcedFlight.reason }));
  } else {
    res.mishapLines.push(...await flightAfterDamage(actor, res.dealt));
  }
  if (msg) await msg.update({ [`flags.${SYS}.mishap.applied`]: true });
  const btns = [];
  const tokAttr = esc(actor.token?.uuid ?? actor.uuid);
  const actAttr = esc(actor.uuid);
  if (res.steelSave) {
    btns.push(`<button type="button" class="primary" data-vedmak="treeSteel" data-actor="${tokAttr}" data-fallback="${actAttr}">Крепче стали (СЛ ${res.steelSave.dc})</button>`);
  }
  if (res.deathSave) {
    btns.push(`<button type="button" class="primary" data-vedmak="deathSave" data-actor="${tokAttr}" data-fallback="${actAttr}">Испытание против смерти</button>`);
  }
  const bodyHtml = res.mishapLines.map(l => `<p>${esc(l)}</p>`).join("")
    + (btns.length ? `<div class="card-buttons">${btns.join("")}</div>` : "");
  await postCard(
    actor,
    `Несчастный случай: ${res.cfg?.label ?? lvl.label}`,
    bodyHtml,
    {
      subtitle: `${actor.name} · 2d6 = ${res.r.total}`,
      icon: "fa-solid fa-skull",
      cls: "ct-card is-crit",
      rolls: [res.r],
      messageMode: proxyMessageMode(actor, defaultMessageMode())
    }
  );
}, { lockKey: ({ messageId }) => messageId || null });
