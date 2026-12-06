// Адреналин (корник, доп. правила стр. 175):
// - Каждое критическое попадание даёт +1 кость d6 («Лес Марибора» — +2), максимум — Телосложение (raw/total).
// - Потратив N костей (по −10 Вын за кость), персонаж может:
//   1) добавить +Nd6 к урону атаки (заявляется до удара или в окне урона);
//   2) получить +Nd6 временных ПЗ на время боя (поглощают урон до основных ПЗ);
//   3) мгновенно восстановить +Nd6 ПЗ («Второе дыхание»), если атака или эффект опустили ПЗ ниже 0.
// - В конце боя оставшиеся кости адреналина и временные ПЗ сгорают.

import { worldSetting, esc, refuse, postSimpleCard, defaultMessageMode } from "../util.mjs";
import { resolveActor } from "./common.mjs";
import { adrenalinePerCrit } from "../crafting/alchemy-triggers.mjs";
import { registerChatAction } from "./chat-actions.mjs";
import { playSound } from "../fx/sounds.mjs";

const STA_PER_DIE = 10;

/** Включено ли дополнительное правило «Адреналин» в настройках мира. */
export const adrenalineEnabled = () => !!worldSetting("adrenaline", false);

/** Максимум костей адреналина персонажа (Телосложение). */
export function adrenalineMax(actor) {
  if (!actor || actor.type !== "character") return 0;
  return Math.max(0, Number(actor.system.stats?.body?.total ?? actor.system.stats?.body?.base ?? 0));
}

/** Полное состояние адреналина персонажа для листа, HUD, диалогов и Экрана ведущего. */
export function adrenalineState(actor) {
  const isChar = actor?.type === "character";
  const enabled = adrenalineEnabled() && isChar;
  const max = isChar ? adrenalineMax(actor) : 0;
  const value = isChar ? Math.max(0, Number(actor.system.adrenaline?.value ?? 0)) : 0;
  const tempHp = isChar ? Math.max(0, Number(actor.system.adrenaline?.tempHp ?? 0)) : 0;
  const sta = isChar ? Math.max(0, Number(actor.system.sta?.value ?? 0)) : 0;
  const hp = isChar ? Number(actor.system.hp?.value ?? 0) : 0;
  const perCrit = isChar ? adrenalinePerCrit(actor) : 1;
  const pips = Array.from({ length: Math.max(max, value) }, (_, i) => ({
    index: i + 1,
    on: i < value,
    over: i >= max
  }));
  return {
    enabled,
    value,
    max,
    tempHp,
    sta,
    staPerDie: STA_PER_DIE,
    staMaxDice: Math.floor(sta / STA_PER_DIE),
    perCrit,
    doubled: perCrit > 1,
    canSpend: value > 0,
    canSurvive: value > 0 && hp < 0 && !actor.statuses?.has("dead"),
    pips
  };
}

/** Установить число костей адреналина вручную (ручная правка ведущего/игрока). */
export async function setAdrenaline(actor, value) {
  if (!actor || actor.type !== "character") return 0;
  if (!actor.isOwner && !game.user?.isGM) return refuse("Менять адреналин может владелец персонажа или ведущий.");
  const max = adrenalineMax(actor);
  const cap = game.user?.isGM ? Math.max(max, 20) : max;
  const next = Math.max(0, Math.min(cap, Math.round(Number(value) || 0)));
  await actor.update({ "system.adrenaline.value": next });
  return next;
}

/** Сдвинуть число костей адреналина на +1 / −1 (в пределах 0..Тел). */
export async function adjustAdrenaline(actor, delta = 1) {
  if (!actor || actor.type !== "character") return 0;
  if (!actor.isOwner && !game.user?.isGM) return refuse("Менять адреналин может владелец персонажа или ведущий.");
  const cur = Number(actor.system.adrenaline?.value ?? 0);
  const max = adrenalineMax(actor);
  const next = Math.max(0, Math.min(max, cur + (Number(delta) || 0)));
  await actor.update({ "system.adrenaline.value": next });
  return next;
}

/**
 * Потратить кости адреналина на временные ПЗ до конца боя (корник, стр. 175):
 * +1d6 временных ПЗ и −10 Вын за каждую кость.
 */
export async function spendAdrenalineTempHp(actor, count = 1, { messageMode } = {}) {
  if (!actor || actor.type !== "character") return null;
  if (!actor.isOwner && !game.user?.isGM) return refuse("Тратить адреналин может владелец персонажа или ведущий.");
  const cur = Number(actor.system.adrenaline?.value ?? 0);
  const dice = Math.max(1, Math.min(cur, Math.round(Number(count) || 1)));
  if (cur <= 0) return refuse("У персонажа нет костей адреналина.");

  const roll = await new Roll(`${dice}d6`).evaluate();
  const staBefore = Number(actor.system.sta?.value ?? 0);
  const staCost = dice * STA_PER_DIE;
  const staAfter = Math.max(0, staBefore - staCost);
  const tempBefore = Number(actor.system.adrenaline?.tempHp ?? 0);
  const tempAfter = tempBefore + roll.total;

  await actor.update({
    "system.adrenaline.value": cur - dice,
    "system.adrenaline.tempHp": tempAfter,
    "system.sta.value": staAfter
  });

  playSound(dice >= 2 ? "fury" : "will");
  const lines = [
    `Потрачено костей адреналина: ${dice} (осталось ${cur - dice}), Вын ${staBefore} → ${staAfter} (−${staCost}).`,
    `Получено +${roll.total} временных ПЗ на время боя (всего временных ПЗ: ${tempAfter}).`
  ];
  if (staBefore < staCost) lines.push("Внимание: Выносливости было меньше требуемого — обнулена до 0 (по решению ведущего).");

  await postSimpleCard(
    actor,
    `Адреналин: +${roll.total} врем. ПЗ`,
    lines.map(l => `<p>${esc(l)}</p>`).join(""),
    {
      subtitle: `${actor.name} · ${dice}d6`,
      img: "icons/skills/wounds/blood-cells-red.webp",
      rolls: [roll],
      messageMode: messageMode ?? defaultMessageMode(),
      cls: "adren-card"
    }
  );
  return { dice, gained: roll.total, tempHp: tempAfter, roll };
}

/**
 * «Второе дыхание» (корник, стр. 175): мгновенно восстановить +Nd6 ПЗ при падении ниже 0
 * за N костей адреналина (по −10 Вын за кость). Если ПЗ поднялись выше 0 — снимает «При смерти».
 */
export async function spendAdrenalineSurvive(actor, count = 1, { messageMode } = {}) {
  if (!actor || actor.type !== "character") return null;
  if (!actor.isOwner && !game.user?.isGM) return refuse("Тратить адреналин может владелец персонажа или ведущий.");
  if (actor.statuses?.has("dead")) return refuse("Персонаж мёртв — «Второе дыхание» невозможно.");
  const hpBefore = Number(actor.system.hp?.value ?? 0);
  if (hpBefore >= 0) return refuse("«Второе дыхание» доступно только при падении ПЗ ниже 0.");
  const cur = Number(actor.system.adrenaline?.value ?? 0);
  const dice = Math.max(1, Math.min(cur, Math.round(Number(count) || 1)));
  if (cur <= 0) return refuse("У персонажа нет костей адреналина.");

  const roll = await new Roll(`${dice}d6`).evaluate();
  const hpMax = Number(actor.system.hp?.max ?? 30);
  const hpAfter = Math.min(hpMax, hpBefore + roll.total);
  const staBefore = Number(actor.system.sta?.value ?? 0);
  const staCost = dice * STA_PER_DIE;
  const staAfter = Math.max(0, staBefore - staCost);

  await actor.update({
    "system.adrenaline.value": cur - dice,
    "system.hp.value": hpAfter,
    "system.sta.value": staAfter
  });

  // Статус «При смерти» снимается при выходе ПЗ ≥ 0
  const savedFromDeath = hpBefore < 0 && hpAfter >= 0;

  playSound("fury");
  const lines = [
    `Второе дыхание: потрачено ${dice} кост. адреналина (осталось ${cur - dice}), Вын ${staBefore} → ${staAfter} (−${staCost}).`,
    `Мгновенно восстановлено +${roll.total} ПЗ (${hpBefore} → ${hpAfter}).`
  ];
  if (savedFromDeath) lines.push("Персонаж удержался на ногах — состояние «При смерти» снято!");
  if (staBefore < staCost) lines.push("Внимание: Выносливости было меньше требуемого — обнулена до 0 (по решению ведущего).");

  await postSimpleCard(
    actor,
    `Второе дыхание: +${roll.total} ПЗ`,
    lines.map(l => `<p>${esc(l)}</p>`).join(""),
    {
      subtitle: `${actor.name} · Адреналин ${dice}d6`,
      img: "icons/skills/wounds/anatomy-organ-heart-red.webp",
      rolls: [roll],
      messageMode: messageMode ?? defaultMessageMode(),
      cls: "adren-card"
    }
  );
  return { dice, healed: roll.total, hp: hpAfter, savedFromDeath, roll };
}

/**
 * Диалог траты костей адреналина: выбор режима («Временные ПЗ» / «Второе дыхание») и числа костей.
 */
export async function openAdrenalineDialog(actor, { mode = "auto", skipDialog = false } = {}) {
  if (!actor || actor.type !== "character") return null;
  if (!actor.isOwner && !game.user?.isGM) return refuse("Тратить адреналин может владелец персонажа или ведущий.");
  const st = adrenalineState(actor);
  if (!st.canSpend) return refuse("Нет костей адреналина — они копятся за критические попадания в бою.");
  if (mode === "survive" && !st.canSurvive) {
    return refuse(actor.statuses?.has("dead")
      ? "Персонаж мёртв — «Второе дыхание» невозможно."
      : "«Второе дыхание» доступно только при падении ПЗ ниже 0.");
  }

  const resolvedMode = mode === "auto"
    ? (st.canSurvive ? "survive" : "tempHp")
    : (mode === "survive" && !st.canSurvive ? "tempHp" : mode);
  if (skipDialog) {
    return resolvedMode === "survive"
      ? spendAdrenalineSurvive(actor, 1)
      : spendAdrenalineTempHp(actor, 1);
  }

  const diceButtons = Array.from({ length: st.value }, (_, i) => {
    const n = i + 1;
    const cost = n * STA_PER_DIE;
    const lowSta = cost > st.sta;
    return `<label class="adren-pick${lowSta ? " low-sta" : ""}">
      <input type="radio" name="dice" value="${n}" ${n === 1 ? "checked" : ""}>
      <span><b>${n}d6</b><small>−${cost} Вын</small></span>
    </label>`;
  }).join("");

  const content = `
    <div class="vedmak-roll-dialog adren-dlg">
      <div class="adren-dlg-head">
        <span class="adren-dlg-ico"><i class="fa-solid fa-fire-flame-curved" aria-hidden="true"></i></span>
        <div>
          <b>${esc(actor.name)} · Адреналин</b>
          <small>В запасе ${st.value} из ${st.max} кост. · Вын ${st.sta}${st.tempHp ? ` · Врем. ПЗ +${st.tempHp}` : ""}</small>
        </div>
      </div>
      <div class="dlg-group">
        <span class="dlg-label">КАК ПОТРАТИТЬ</span>
        <div class="adren-modes">
          <label class="adren-mode">
            <input type="radio" name="mode" value="tempHp" ${resolvedMode === "tempHp" ? "checked" : ""}>
            <span><i class="fa-solid fa-shield-heart" aria-hidden="true"></i><b>Временные ПЗ</b><small>+1d6 за кость до конца боя</small></span>
          </label>
          <label class="adren-mode${st.canSurvive ? " is-urgent" : " is-disabled"}">
            <input type="radio" name="mode" value="survive" ${resolvedMode === "survive" ? "checked" : ""} ${st.canSurvive ? "" : "disabled"}>
            <span><i class="fa-solid fa-heart-pulse" aria-hidden="true"></i><b>Второе дыхание</b><small>${st.canSurvive ? "восст. ПЗ при падении ниже 0" : "только при ПЗ < 0 (и жив)"}</small></span>
          </label>
        </div>
      </div>
      <div class="dlg-group">
        <span class="dlg-label">КОСТЕЙ АДРЕНАЛИНА (−10 Вын ЗА КОСТЬ)</span>
        <div class="adren-pick-row">${diceButtons}</div>
      </div>
      <p class="hint adren-dlg-preview" data-adren-preview>Бросок 1d6 · Вын ${st.sta} → ${Math.max(0, st.sta - 10)}</p>
    </div>
  `;

  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: "Адреналин", icon: "fa-solid fa-fire-flame-curved" },
    classes: ["vedmak", "vedmak-dialog", "adren-dialog"],
    position: { width: 440 },
    content,
    render: (_ev, dialog) => {
      const form = dialog.element?.querySelector("form");
      const preview = dialog.element?.querySelector("[data-adren-preview]");
      const update = () => {
        if (!form || !preview) return;
        const n = Number(form.elements.dice?.value) || 1;
        const m = form.elements.mode?.value || "tempHp";
        const cost = n * STA_PER_DIE;
        const left = Math.max(0, st.sta - cost);
        const warn = cost > st.sta ? " · не хватает Вын (обнулится)" : "";
        preview.textContent = `${m === "survive" ? "Второе дыхание" : "Временные ПЗ"}: ${n}d6 · Вын ${st.sta} → ${left}${warn}`;
        preview.classList.toggle("warn", cost > st.sta);
      };
      form?.addEventListener("change", update);
      update();
    },
    buttons: [{
      action: "spend",
      label: "Потратить",
      icon: "fa-solid fa-fire-flame-curved",
      default: true,
      callback: (_ev, button) => ({
        mode: button.form.elements.mode?.value || "tempHp",
        dice: Number(button.form.elements.dice?.value) || 1
      })
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });

  if (!picked || picked === "cancel") return null;
  return picked.mode === "survive"
    ? spendAdrenalineSurvive(actor, picked.dice)
    : spendAdrenalineTempHp(actor, picked.dice);
}

/** Регистрация обработчика кнопки «Второе дыхание» на карточках урона. */
export function registerAdrenalineHandlers() {
  registerChatAction("adrenalineSurge", async (_message, button) => {
    const actor = resolveActor(button.dataset.actor) ?? resolveActor(button.dataset.fallback);
    if (!actor) return refuse("Персонаж не найден.");
    if (!actor.isOwner && !game.user?.isGM) return refuse(`Использовать «Второе дыхание» за «${actor.name}» может владелец или ведущий.`);
    await openAdrenalineDialog(actor, { mode: "survive" });
  });
}
