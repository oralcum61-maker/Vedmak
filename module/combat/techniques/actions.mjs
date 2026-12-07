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

  registerChatAction("ctReaction", async (message, button, event) => {
    const actor = resolveActor(button.dataset.actor) ?? resolveActor(button.dataset.fallback);
    if (!actor) return refuse("Персонаж не найден.");
    const item = actor.items.get(button.dataset.itemId) ?? findTechnique(actor, button.dataset.key);
    if (!item) return refuse("Боевой приём не найден у персонажа.");
    const def = message?.flags?.vedmak?.defense;
    let targets = null;
    const tTokUuid = button.dataset.targetToken || "";
    const tActUuid = button.dataset.targetActor || "";
    if (tTokUuid || tActUuid) {
      const tActor = resolveActor(tTokUuid) ?? resolveActor(tActUuid);
      if (tActor) {
        targets = [{
          tokenUuid: tTokUuid || tActor.token?.uuid || null,
          actorUuid: tActUuid || tActor.uuid,
          name: tActor.name,
          img: tActor.img
        }];
      }
    } else if (def) {
      const defActor = resolveActor(def.defender?.tokenUuid) ?? resolveActor(def.defender?.actorUuid);
      const opp = actor === defActor ? def.attack?.attacker : def.defender;
      if (opp?.actorUuid || opp?.tokenUuid) targets = [opp];
    }
    const weaponId = button.dataset.weaponId || "";
    const excludeWeaponId = button.dataset.excludeWeaponId || "";
    await useTechniqueReaction(actor, item, {
      skipDialog: !!event?.shiftKey,
      note: button.dataset.note ?? "",
      targets,
      weaponId,
      excludeWeaponId
    });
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
