// Обучение и тренировка боевых приёмов (стр. 3): СЛ 14/18/22, 2/4/6 проверок, списание О.У.

import { TECHNIQUE_TIERS, MELEE_FENCING_SKILLS } from "../../config/combat-techniques.mjs";
import { SKILLS } from "../../config/skills.mjs";
import { playSound } from "../../fx/sounds.mjs";
import { esc, refuse } from "../../util.mjs";

const SYS = "vedmak";

/** Список ключей навыков для тренировки приёма. */
export function trainingSkillKeys(item) {
  const raw = item.system?.training?.skills ?? [];
  const out = [];
  for (const s of raw) {
    if (s === "anyFencing" || s === "fencing") {
      for (const k of MELEE_FENCING_SKILLS) if (!out.includes(k)) out.push(k);
    } else {
      const mapped = s === "sleightOfHand" ? "sleight" : s;
      if (SKILLS[mapped] && !out.includes(mapped)) out.push(mapped);
    }
  }
  return out.length ? out : [...MELEE_FENCING_SKILLS, "athletics", "courage", "physique"];
}

/**
 * Проверка обучения боевому приёму (стр. 3): СЛ 14/18/22, 2/4/6 проверок, опциональное списание О.У.
 */
export async function rollTechniqueTraining(actor, item, { skipDialog = false } = {}) {
  if (!actor || !item || item.type !== "technique") return null;
  if (!actor.isOwner && !game.user?.isGM) return refuse("Проходить тренировку может владелец персонажа или ведущий.");
  if (item.system.learned) {
    ui.notifications?.info?.(`Приём «${item.name}» уже освоен.`);
    return null;
  }
  const tr = item.system.training ?? {};
  const tier = TECHNIQUE_TIERS[item.system.tier] ?? TECHNIQUE_TIERS.novice;
  const dc = tr.dc || tier.dc;
  const needed = tr.checksNeeded || tier.checks;
  const passed = tr.checksPassed || 0;
  const ipCost = tr.ip ?? tier.ip;
  const ipPaid = !!item.getFlag(SYS, "ctIpPaid");
  const actorIp = Number(actor.system.improvementPoints?.value ?? 0);
  const candidates = trainingSkillKeys(item).sort((a, b) => (actor.system.skills[b]?.base ?? 0) - (actor.system.skills[a]?.base ?? 0));

  let skillKey = candidates[0] ?? "swordsmanship";
  let payIp = false;
  if (!skipDialog) {
    const opts = candidates.map(k => {
      const sk = SKILLS[k];
      const base = actor.system.skills[k]?.base ?? 0;
      return `<option value="${k}"${k === skillKey ? " selected" : ""}>${esc(sk?.label ?? k)} (основа ${base})</option>`;
    }).join("");
    const content = `
      <div class="vedmak-roll-dialog ct-train-dlg">
        <header class="dlg-head">
          <div class="dlg-ident">
            <span class="dlg-title">Тренировка: ${esc(item.name)}</span>
            <span class="dlg-sub">${esc(tier.label)} · пройдено ${passed} из ${needed} · ${esc(tr.days || tier.days)}</span>
          </div>
          <div class="dlg-base"><span class="cap">СЛ</span><b>${dc}</b></div>
        </header>
        <div class="dlg-body">
          ${tr.checksText ? `<p class="hint">Требования: ${esc(tr.checksText)}.</p>` : ""}
          <div class="form-group">
            <label>Навык проверки</label>
            <select name="skill">${opts}</select>
          </div>
          ${!ipPaid && ipCost > 0 ? `
          <label class="ct-check-row">
            <input type="checkbox" name="payIp" ${actorIp >= ipCost ? "checked" : ""}>
            <span>Списать стоимость обучения: <b>${ipCost} О.У.</b> (у персонажа сейчас ${actorIp} О.У.)</span>
          </label>` : ""}
        </div>
      </div>`;
    const chosen = await foundry.applications.api.DialogV2.wait({
      window: { title: `Обучение приёму: ${item.name}`, icon: "fa-solid fa-swords" },
      classes: ["vedmak", "vedmak-dialog", "ct-dialog"],
      position: { width: 460 },
      content,
      buttons: [{
        action: "roll", label: "Тренироваться", default: true,
        callback: (_ev, btn) => ({ skill: btn.form.elements.skill.value, payIp: !!btn.form.elements.payIp?.checked })
      }, { action: "cancel", label: "Отмена" }],
      rejectClose: false
    });
    if (!chosen || chosen === "cancel") return null;
    skillKey = chosen.skill;
    payIp = chosen.payIp;
  }

  if (payIp && !ipPaid && ipCost > 0) {
    if (actorIp < ipCost) return refuse(`Не хватает О.У.: нужно ${ipCost}, есть ${actorIp}.`);
    await actor.update({ "system.improvementPoints.value": actorIp - ipCost });
    await item.setFlag(SYS, "ctIpPaid", true);
  }

  const res = await actor.rollSkill(skillKey, {
    dc, skipDialog,
    subtitle: `Обучение приёму «${item.name}» (${passed + 1}/${needed})`
  });
  if (!res) return null;

  if (res.success) {
    const nextPassed = Math.min(needed, passed + 1);
    const done = nextPassed >= needed;
    await item.update({
      "system.training.checksPassed": nextPassed,
      ...(done ? { "system.learned": true } : {})
    });
    if (done) {
      playSound("will");
      ui.notifications?.info?.(`${actor.name} освоил боевой приём «${item.name}»!`);
    } else {
      ui.notifications?.info?.(`Тренировка «${item.name}»: ${nextPassed} из ${needed} проверок пройдено.`);
    }
  }
  return res;
}
