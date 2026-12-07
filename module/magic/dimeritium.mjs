// Касание двимерита (стр. 167): Энергия падает до 0 (common.mjs), Стойкость СЛ 16, итог броска выбирает строку таблицы
// эффектов. Пока длится контакт — эффект «Касание двимерита» с номером строки; проверка повторяется каждые полчаса
// (кнопка на вкладке «Магия»), ход в бою напоминает о последствиях строки (combat.mjs). Двимерит рядом, без касания,
// снимает по 1 Энергии за единицу в 5 м — это поле окна сотворения.

import { DIMERITIUM_DC, DIMERITIUM_TOUCH } from "../config/magic.mjs";
import { STATS } from "../config/stats.mjs";
import { postCard, esc, defaultMessageMode } from "../util.mjs";
import { performCheck } from "../dice/check.mjs";
import { statusRollMods } from "../combat/statuses.mjs";
import { proxyMessageMode } from "../combat/common.mjs";
import { resolveActor } from "../core/sockets.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { abilityLevel } from "../crafting/craft.mjs";
import { hasGiftKey } from "../config/tome-of-chaos-core.mjs";

/** «Устойчивость к двимериту» (Маг, Маг воды и огня, Некромант): Воля + способность против СЛ 16. */
const RESIST = { name: "Устойчивость к двимериту", dc: 16,
  text: "Устойчивость к двимериту: кружится голова, дискомфорт, но половина Энергии и сотворение сохраняются." };

const SYS = "vedmak";
const IMG = "systems/vedmak/assets/fan/components/t3-dimeritium-ingot.webp";

export const dimeritiumEffect = actor => actor?.effects?.find(e => e.flags?.[SYS]?.dimeritium);
/** Строка таблицы для текущего контакта (или null); устоял благодаря способности — {text, resisted}. */
export function dimeritiumRow(actor) {
  const eff = dimeritiumEffect(actor);
  if (!eff) return null;
  if (eff.flags[SYS].dimeritium.resisted) return { text: RESIST.text, resisted: true };
  return DIMERITIUM_TOUCH[eff.flags[SYS].dimeritium.row] ?? null;
}

/** Касание или проверка через полчаса: Стойкость СЛ 16, строка по итогу броска. */
export async function touchDimeritium(actor) {
  if (!actor) return null;
  const existing = dimeritiumEffect(actor);
  // Маг со способностью сначала пробует устоять: успех — половина Энергии, таблица не нужна
  const resistLevel = abilityLevel(actor, RESIST.name);
  if (resistLevel) {
    const parts = [
      { label: STATS.will.label, value: actor.system.stats.will.effective, always: true },
      { label: RESIST.name, value: resistLevel, always: true },
      ...statusRollMods(actor, "skill")
    ];
    const check = await performCheck({ actor, title: RESIST.name, subtitle: "Касание двимерита", parts, dc: RESIST.dc });
    if (check?.success) {
      const prevStatus = existing ? DIMERITIUM_TOUCH[existing.flags[SYS].dimeritium.row]?.status : null;
      const flags = { [SYS]: { dimeritium: { row: -1, resisted: true, nextSpasm: 0 } } };
      if (existing) await existing.update({ description: RESIST.text, flags });
      else await actor.createEmbeddedDocuments("ActiveEffect", [{ name: "Касание двимерита", img: IMG, description: RESIST.text, flags }]);
      if (prevStatus && actor.statuses.has(prevStatus)) await actor.toggleStatusEffect(prevStatus, { active: false });
      return postCard(actor, "Двимерит: устоял", `<p>${RESIST.text}</p><p>Проверка — каждые полчаса контакта.</p>`,
        { icon: "fa-solid fa-link-slash" });
    }
  }
  const fortifyPen = hasGiftKey(actor, "fortify") ? [{ label: "Побочный эффект «Укрепление»", value: -3 }] : [];
  const result = await actor.rollSkill("endurance", {
    subtitle: existing ? "Двимерит: проверка через полчаса" : "Касание двимерита",
    dc: DIMERITIUM_DC, extraParts: fortifyPen
  });
  if (!result) return null;
  const rowIndex = DIMERITIUM_TOUCH.findIndex(r => result.total >= r.min);
  const row = DIMERITIUM_TOUCH[rowIndex];
  const prevStatus = existing && !existing.flags[SYS].dimeritium.resisted ? DIMERITIUM_TOUCH[existing.flags[SYS].dimeritium.row]?.status : null;
  const flags = { [SYS]: { dimeritium: { row: rowIndex, resisted: false, nextSpasm: 0 } } };
  const description = `${row.text} Энергия 0, пока длится касание.`;
  if (existing) await existing.update({ description, flags });
  else await actor.createEmbeddedDocuments("ActiveEffect", [{ name: "Касание двимерита", img: IMG, description, flags }]);
  // Состояние строки — на время контакта; прежнее снимаем, если новая строка его не даёт
  if (prevStatus && prevStatus !== row.status && actor.statuses.has(prevStatus)) await actor.toggleStatusEffect(prevStatus, { active: false });
  if (row.status && !actor.statuses.has(row.status)) await actor.toggleStatusEffect(row.status, { active: true });
  const spasmBtn = row.spasms
    ? `<div class="card-buttons"><button type="button" data-vedmak="dimeritiumSpasm" data-actor="${esc(actor.token?.uuid ?? actor.uuid)}" data-fallback="${esc(actor.uuid)}" data-dc="${row.spasms}">Проверка спазмов (Стойкость СЛ ${row.spasms})</button></div>`
    : "";
  return postCard(actor, existing ? "Двимерит: полчаса контакта" : "Касание двимерита",
    `<p>Стойкость ${result.total}: ${row.text}</p><p>Энергия 0, пока длится касание; проверка — каждые полчаса.</p>${spasmBtn}`,
    { icon: "fa-solid fa-link-slash", flags: { [SYS]: { dimeritiumSpasm: row.spasms ? { actorUuid: actor.uuid, dc: row.spasms } : null } } });
}

/** Контакт прерван: Энергия возвращается, состояние строки снимается. */
export async function endDimeritium(actor) {
  const eff = dimeritiumEffect(actor);
  if (!eff) return null;
  const status = eff.flags[SYS].dimeritium.resisted ? null : DIMERITIUM_TOUCH[eff.flags[SYS].dimeritium.row]?.status;
  await eff.delete();
  if (status && actor.statuses.has(status)) await actor.toggleStatusEffect(status, { active: false });
  return postCard(actor, "Двимерит убран", `<p>${foundry.utils.escapeHTML(actor.name)} больше не касается двимерита: Энергия возвращается.</p>`,
    { icon: "fa-solid fa-link" });
}

/**
 * Начало хода в бою: урон, испытание Уст и спазмы строки таблицы.
 * @returns {Promise<{loss: number, lines: string[], stun: boolean}>}
 */
export async function dimeritiumTurn(actor, round) {
  const out = { loss: 0, lines: [], stun: false, spasm: null };
  const eff = dimeritiumEffect(actor);
  const row = eff && !eff.flags[SYS].dimeritium.resisted ? DIMERITIUM_TOUCH[eff.flags[SYS].dimeritium.row] : null;
  if (!row) return out;
  if (row.damage) {
    const r = await new Roll(row.damage).evaluate();
    out.loss = r.total;
    out.lines.push(`Двимерит возжигает магию: ${r.total} урона.`);
  }
  if (row.stunEachRound) { out.stun = true; out.lines.push("Двимерит: испытание Устойчивости."); }
  if (row.spasms) {
    // Спазмы каждые 1d6 ходов: следующий раунд храним в эффекте, первый — бросаем при первом ходе
    const next = eff.flags[SYS].dimeritium.nextSpasm;
    if (next && round >= next) {
      out.spasm = { dc: row.spasms };
      out.lines.push(`Двимерит: спазмы — Стойкость СЛ ${row.spasms}, иначе ошеломление.`);
      const actorRef = actor.token?.uuid ?? actor.uuid;
      await postCard(actor, "Двимерит: спазмы",
        `<p><b>${esc(actor.name)}</b> скручивают спазмы от контакта с двимеритом — проверка Стойкости СЛ <b>${row.spasms}</b>, иначе ошеломление.</p>`
        + `<div class="card-buttons"><button type="button" data-vedmak="dimeritiumSpasm" data-actor="${esc(actorRef)}" data-fallback="${esc(actor.uuid)}" data-dc="${row.spasms}">Стойкость СЛ ${row.spasms} (спазмы)</button></div>`,
        {
          icon: "fa-solid fa-link-slash",
          flags: { [SYS]: { dimeritiumSpasm: { actorUuid: actor.uuid, dc: row.spasms } } },
          messageMode: proxyMessageMode(actor, defaultMessageMode())
        });
    }
    if (!next || round >= next) {
      const r = await new Roll("1d6").evaluate();
      await eff.update({ [`flags.${SYS}.dimeritium.nextSpasm`]: round + r.total });
    }
  }
  return out;
}

registerChatAction("dimeritiumSpasm", async (message, button) => {
  const actor = resolveActor(button?.dataset.actor)
    ?? resolveActor(button?.dataset.fallback)
    ?? resolveActor(message.flags?.[SYS]?.dimeritiumSpasm?.actorUuid)
    ?? (message.speaker?.actor ? game.actors.get(message.speaker.actor) : null);
  if (!actor) return ui.notifications.warn("Персонаж не найден.");
  if (!actor.isOwner) return ui.notifications.warn(`Проверку спазмов за «${actor.name}» делает владелец или ведущий.`);
  const dc = Number(button?.dataset.dc) || Number(message.flags?.[SYS]?.dimeritiumSpasm?.dc) || 15;
  const fortifyPen = hasGiftKey(actor, "fortify") ? [{ label: "Побочный эффект «Укрепление»", value: -3 }] : [];
  const res = await actor.rollSkill("endurance", { subtitle: "Двимерит: спазмы", dc, extraParts: fortifyPen });
  if (!res) return null;
  if (!res.success) {
    if (!actor.statuses.has("staggered")) await actor.toggleStatusEffect("staggered", { active: true });
    ui.notifications.warn(`${actor.name}: спазмы двимерита не сдержаны — Ошеломление!`);
  } else {
    ui.notifications.info(`${actor.name}: Стойкость против спазмов двимерита пройдена.`);
  }
  return res;
});
