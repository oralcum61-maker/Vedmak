// Регистрация обработчиков кнопок чата и ленивого сокета хоумрула «Боевые приёмы» (ctReaction, ctMishap, ctMishapCrit).

import { CRIT_LEVELS } from "../../config/combat.mjs";
import { resolveActor, asGM, registerLazyGMHandler } from "../../core/sockets.mjs";
import { registerChatAction } from "../../core/chat-actions.mjs";
import { refuse } from "../../util.mjs";
import { findTechnique } from "./common.mjs";
import { useTechniqueReaction } from "./reactions.mjs";

const SYS = "vedmak";
let mishapPromise = null;
const loadMishap = () => (mishapPromise ??= import("./mishap.mjs"));

export function registerCombatTechniqueHandlers() {
  registerLazyGMHandler("applyMishapCrit", loadMishap);

  registerChatAction("ctReaction", async (_message, button, event) => {
    const actor = resolveActor(button.dataset.actor) ?? resolveActor(button.dataset.fallback);
    if (!actor) return refuse("Персонаж не найден.");
    const item = actor.items.get(button.dataset.itemId) ?? findTechnique(actor, button.dataset.key);
    if (!item) return refuse("Боевой приём не найден у персонажа.");
    await useTechniqueReaction(actor, item, { skipDialog: !!event?.shiftKey, note: button.dataset.note ?? "" });
  });

  registerChatAction("ctMishap", async (_message, button, event) => {
    const actor = resolveActor(button.dataset.actor) ?? resolveActor(button.dataset.fallback)
      ?? canvas?.tokens?.controlled?.[0]?.actor ?? game.user?.character;
    if (!actor) return refuse("Выделите токен жертвы для броска несчастного случая.");
    const { rollMishap } = await loadMishap();
    await rollMishap(actor, {
      skill: button.dataset.skill || "athletics",
      label: button.dataset.label || "Несчастный случай",
      skipDialog: !!event?.shiftKey
    });
  });

  registerChatAction("ctMishapCrit", async (message, button) => {
    const actor = resolveActor(button.dataset.actor) ?? resolveActor(button.dataset.fallback);
    if (!actor) return refuse("Персонаж не найден.");
    if (!actor.isOwner && !game.user?.isGM) return refuse(`Применить крит несчастного случая к «${actor.name}» может владелец или ведущий.`);
    if (message.flags?.[SYS]?.mishap?.applied) return ui.notifications.info("Крит несчастного случая уже применён.");
    const level = message.flags?.[SYS]?.mishap?.critLevel ?? button.dataset.level;
    if (!CRIT_LEVELS[level]) return;
    await asGM("applyMishapCrit", { actorUuid: actor.token?.uuid ?? actor.uuid, level, messageId: message.id });
    button.dataset.done = "1";
    button.disabled = true;
    button.textContent = "✓ Крит нанесён";
  });
}
