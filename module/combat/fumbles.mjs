// Последствия критических провалов в бою (стр. 152–153). Таблица — FUMBLES в config/combat.mjs; кнопка «Применить»
// на карточке атаки или защиты делает то, что считается само: состояние, урон надёжности, выбитое оружие,
// испытание Уст, удар по себе (окно урона без атаки — ведущий может поправить). Застрявшее оружие и рикошет
// в союзника остаются текстом: кого задело и сколько раундов — решает ведущий.

import { FUMBLES, fumbleEffect } from "../config/combat.mjs";
import { resolveActor } from "./common.mjs";
import { asGM, registerGMHandler, userOwnsAny, findRecentMessage } from "../core/sockets.mjs";
import { registerChatAction } from "./chat-actions.mjs";
import { rollStunSave } from "./saves.mjs";
import { postCard, esc } from "../util.mjs";
import { isProstheticItem, wearProsthesis, wearLine } from "./prosthetics.mjs";

const applyingFumbles = new Set();

registerGMHandler("markFumbleApplied", async ({ messageId }, userId) => {
  if (!messageId) return false;
  const message = game.messages.get(messageId)
    ?? await findRecentMessage(m => m.id === messageId, { tries: 4, delayMs: 80 });
  const flags = message?.flags?.vedmak;
  const data = flags?.attack ?? flags?.defense;
  if (!data?.fumble) return false;
  const who = flags.attack ? data.attacker : data.defender;
  const actor = resolveActor(who?.tokenUuid) ?? resolveActor(who?.actorUuid);
  if (!game.users.get(userId)?.isGM && !userOwnsAny(userId, actor)) return false;
  if (!flags.fumbleApplied) await message.update({ "flags.vedmak.fumbleApplied": true });
  return true;
}, { lockKey: ({ messageId }) => (messageId ? String(messageId) : null) });

/** Применить последствия провала с карточки атаки или защиты. */
export async function applyFumble(message) {
  if (!message?.id || applyingFumbles.has(message.id)) return null;
  const flags = message.flags.vedmak ?? {};
  const data = flags.attack ?? flags.defense;
  const f = data?.fumble;
  const fx = f ? fumbleEffect(f.kind, f.value) : null;
  if (!fx) return null;
  const who = flags.attack ? data.attacker : data.defender;
  const actor = resolveActor(who?.tokenUuid) ?? resolveActor(who?.actorUuid);
  if (!actor) return ui.notifications.warn("Персонаж не найден.");
  if (!actor.isOwner) return ui.notifications.warn("Последствия провала применяет владелец персонажа или ведущий.");
  applyingFumbles.add(message.id);
  try {
    const freshFlags = (game.messages.get(message.id) ?? message).flags?.vedmak ?? {};
    if (freshFlags.fumbleApplied) {
      const again = await foundry.applications.api.DialogV2.confirm({
        classes: ["vedmak", "vedmak-dialog"],
        window: { title: "Последствия провала" }, content: "<p>Последствия уже применены. Применить ещё раз?</p>"
      });
      if (!again) return null;
    }
    if (message.isOwner || game.user.isGM) await message.update({ "flags.vedmak.fumbleApplied": true });
    else if (game.users.activeGM) await asGM("markFumbleApplied", { messageId: message.id });

    const item = f.itemId ? actor.items.get(f.itemId) : null;
    const lines = [];
    const rolls = [];
    if (fx.status && !actor.statuses.has(fx.status)) {
      await actor.toggleStatusEffect(fx.status, { active: true });
      lines.push(`${CONFIG.statusEffects.find(e => e.id === fx.status)?.name ?? fx.status}.`);
    }
    if (fx.reliability) {
      const r = await new Roll(fx.reliability).evaluate();
      rolls.push(r);
      if (isProstheticItem(item)) {
        const wear = await wearProsthesis(actor, item, r.total);
        lines.push(wear ? `Надёжность −${r.total}. ${wearLine(item, wear)}` : `${esc(item.name)}: у протеза нет Надёжности.`);
      } else if (item?.system.reliability?.max) {
        // В исходное значение, как блок: в system уже прибавлены модификации
        const src = item._source.system.reliability;
        await item.update({ "system.reliability.value": Math.max(0, src.value - r.total) });
        const rel = item.system.reliability;
        lines.push(`${esc(item.name)}: надёжность −${r.total} → ${rel.value}/${rel.max}${rel.value ? "" : " — сломано"}.`);
      } else lines.push(`Надёжность оружия −${r.total} (оружие не найдено — вычесть вручную).`);
    }
    if (fx.disarm) {
      const r = await new Roll("1d6").evaluate();
      rolls.push(r);
      if (item && "equipped" in item.system) await item.update({ "system.equipped": false });
      lines.push(`Из рук выбито оружие${item ? ` «${esc(item.name)}»` : ""}: отлетает на ${r.total} м${item ? ", на листе — убрано из рук" : ""}.`);
    }
    if (lines.length || rolls.length) {
      await postCard(actor, "Критический провал", lines.map(l => `<p>${l}</p>`).join(""),
        { icon: "fa-solid fa-skull-crossbones", subtitle: FUMBLES[f.kind]?.label ?? "", rolls });
    }
    if (fx.stun) await rollStunSave(actor, { reason: "Критический провал" });
    if (fx.head) {
      const { manualDamage } = await import("./manual.mjs");
      await manualDamage([actor], { formula: fx.head, where: "head", nonLethal: !!fx.nonLethal, damageType: "bludgeoning",
        reason: "Критический провал: удар головой" });
    }
    if (fx.selfHit) {
      const { manualDamage } = await import("./manual.mjs");
      const formula = (flags.attack ? data.damageFormula : item?.system.damage) || item?.system.damage || "1d6";
      await manualDamage([actor], { formula, where: "roll", damageType: item?.system.damageTypes?.[0] ?? "slashing",
        reason: flags.attack ? "Критический провал: ранил сам себя" : "Критический провал: оружие рикошетит" });
    }
    return true;
  } finally {
    applyingFumbles.delete(message.id);
  }
}

registerChatAction("applyFumble", message => applyFumble(message));
