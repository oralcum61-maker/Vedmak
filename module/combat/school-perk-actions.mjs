// Кнопки критических свойств брони ведьмачьих школ на карточке защиты (PLAN 4.292): бесплатный приём владельцу брони —
// Разоружение или Подсечка (Кот), Знак (Грифон), удар (Волк), ответный удар (Змея), Атака щитом (Мантикора).
// Приём не считается дополнительным действием: без −3 и 3 Вын. Один раз на карточку: после броска отметку ставит
// владелец карточки или ведущий, кнопки гаснут. Что предлагать — решает school-perks.mjs при броске защиты.

import { attack } from "./attack.mjs";
import { castSpell } from "../magic/cast.mjs";
import { resolveActor, asGM, registerGMHandler } from "./common.mjs";
import { registerChatAction } from "./chat-actions.mjs";
import { esc } from "../util.mjs";

const SYS = "vedmak";
const used = message => !!message?.flags?.[SYS]?.schoolPerkUsed;
const offerOf = message => message?.flags?.[SYS]?.defense?.schoolPerk ?? null;
const actorOf = offer => resolveActor(offer?.actor?.tokenUuid) ?? resolveActor(offer?.actor?.actorUuid);

/** Отметить карточку: свойство использовано (чужую карточку отмечает ведущий). */
async function markUsed(message) {
  if (message.isOwner) return message.update({ [`flags.${SYS}.schoolPerkUsed`]: true });
  if (game.users.activeGM) return asGM("schoolPerkUsed", { messageId: message.id });
}

registerGMHandler("schoolPerkUsed", async ({ messageId }, userId) => {
  const message = game.messages.get(messageId);
  const offer = offerOf(message);
  if (!offer || used(message)) return;
  // Отмечать может владелец того, кто пользуется свойством, или ведущий
  const user = game.users.get(userId);
  if (!user?.isGM && !actorOf(offer)?.testUserPermission(user, "OWNER")) return;
  await message.update({ [`flags.${SYS}.schoolPerkUsed`]: true });
});

/** Знак для «Критической магии»: единственный — сразу, иначе окно выбора. */
async function pickSign(actor, label) {
  const signs = (actor.itemTypes.spell ?? []).filter(i => i.system.kind === "sign");
  if (!signs.length) {
    ui.notifications.warn(`${label}: у «${actor.name}» нет Знаков.`);
    return null;
  }
  if (signs.length === 1) return signs[0];
  const options = signs.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
  const id = await foundry.applications.api.DialogV2.wait({
    window: { title: `${label}: Знак` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog"],
    position: { width: 380 },
    content: `<div class="vedmak-roll-dialog"><div class="dlg-body"><p class="hint">Знак без дополнительных штрафов и затрат Вын — платится только стоимость самого Знака.</p>
      <label class="dlg-row"><span class="cap">Знак</span><select name="sign">${options}</select></label></div></div>`,
    buttons: [
      { action: "ok", label: "Сотворить", default: true, callback: (event, button) => button.form.elements.sign.value },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  return id && id !== "cancel" ? actor.items.get(id) ?? null : null;
}

registerChatAction("schoolPerk", async (message, button) => {
  const offer = offerOf(message);
  if (!offer) return;
  if (used(message)) return ui.notifications.warn(`${offer.label}: по этой карточке уже использовано.`);
  const actor = actorOf(offer);
  if (!actor?.isOwner) return ui.notifications.warn(`${offer.label}: воспользоваться может владелец «${offer.actor?.name ?? "?"}».`);
  const targets = offer.target ? [offer.target] : [];
  let card = null;
  if (offer.key === "griffin") {
    const sign = await pickSign(actor, offer.label);
    if (!sign) return;
    card = await castSpell(actor, sign, { targets, keepArea: true });
  } else if (offer.key === "manticore") {
    card = await attack(actor, { kind: "shield", itemId: offer.itemId }, { targets, perk: offer.key });
  } else {
    const opts = { targets, perk: offer.key };
    if (offer.key === "cat") opts.attackType = button.dataset.mode === "trip" ? "trip" : "disarm";
    card = await attack(actor, { kind: "weapon", itemId: offer.itemId }, opts);
  }
  // Отмена окна — свойство не потрачено
  if (card) await markUsed(message);
});

/** Погасить кнопки свойства на уже использованной карточке. */
export function registerSchoolPerkHooks() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!used(message)) return;
    for (const button of html.querySelectorAll('[data-vedmak="schoolPerk"]')) {
      button.disabled = true;
      button.dataset.done = "1";
      button.dataset.tooltip = "Свойство школы уже использовано";
    }
  });
}
