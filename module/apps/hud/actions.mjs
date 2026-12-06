// Обработчики действий (data-action) боевого худа «Медальон на цепи».
// Функции on* передаются в CombatHud.DEFAULT_OPTIONS.actions и вызываются ApplicationV2 с this = экземпляр CombatHud.

import { SYSTEM_ID, esc } from "../../util.mjs";
import { MOUNTS } from "../../config/combat.mjs";
import { reloadWeapon } from "../../combat/attack.mjs";
import { controlCheck } from "../../combat/mounted.mjs";
import { escapeGrapple } from "../../combat/saves.mjs";
import { removeZones } from "../../combat/zones.mjs";
import { openReactionDialog, useTechniqueReaction } from "../../combat/combat-techniques.mjs";
import { castSpell } from "../../magic/cast.mjs";
import { endMaintained, extendOptionalSpell } from "../../magic/effects.mjs";
import { useAlchemical } from "../../crafting/alchemy.mjs";
import { applyIgniSlime } from "../../character/snail-school.mjs";
import { flipToken } from "../token-flip.mjs";

export function onTogglePop(event, target) {
  const raw = target.dataset.pop;
  const id = raw === "alchemy" ? "alc" : raw;
  if (this.collapsed && id) game.settings.set(SYSTEM_ID, "combatHudCollapsed", false);
  this.setPop(this.pop === id ? null : id);
}

export async function onAttack(event, target) {
  await this.actor?.attack({ kind: target.dataset.kind, itemId: target.dataset.itemId || undefined }, { skipDialog: event.shiftKey });
}

export async function onReloadWeapon(event, target) {
  const item = this.actor?.items.get(target.dataset.itemId);
  if (item) await reloadWeapon(this.actor, item);
}

export async function onSpendAdrenaline(event) {
  if (!this.actor) return;
  const { openAdrenalineDialog } = await import("../../combat/adrenaline.mjs");
  await openAdrenalineDialog(this.actor, { mode: "auto", skipDialog: event.shiftKey });
}

/** Гнездо: удар или заклинание. */
export async function onSocket(event, target) {
  if (!this.actor) return;
  if (target.dataset.type === "spell") {
    const item = this.actor.items.get(target.dataset.itemId);
    if (item) await castSpell(this.actor, item, { skipDialog: event.shiftKey });
    return;
  }
  await this.actor.attack({ kind: target.dataset.kind, itemId: target.dataset.itemId || undefined }, { skipDialog: event.shiftKey });
}

export async function onRollSkill(event, target) {
  await this.actor?.rollSkill(target.dataset.skill, { skipDialog: event.shiftKey });
}

export async function onCastSpell(event, target) {
  const item = this.actor?.items.get(target.dataset.itemId);
  if (item) await castSpell(this.actor, item, { skipDialog: event.shiftKey });
}

export async function onEndMaintained(event, target) {
  if (this.actor) await endMaintained(this.actor, target.dataset.effectId);
}

export async function onUseAlchemical(event, target) {
  const item = this.actor?.items.get(target.dataset.itemId);
  if (!item) return;
  this.setPop(null);
  await useAlchemical(this.actor, item);
}

/** Щелчок по значку в полосе активных эффектов: статус → «Состояния», поддержание/зона → снять, эффект → открыть. */
export async function onBuffClick(event, target) {
  const actor = this.actor;
  if (!actor) return;
  const kind = target.dataset.buffKind;
  if (kind === "status") {
    if (this.pop !== "act") this.setPop("act");
    requestAnimationFrame(() => this.element?.querySelector(".hm-states")?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    return;
  }
  if (kind === "optMaintain") {
    const effect = actor.effects.get(target.dataset.effectId);
    if (effect) await extendOptionalSpell(actor, effect.id);
    return;
  }
  if (kind === "maintain") {
    const effect = actor.effects.get(target.dataset.effectId);
    if (!effect) return;
    if (event.shiftKey) return endMaintained(actor, effect.id);
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: effect.name },
      content: `<p>Прекратить поддержание «${esc(effect.name.replace(/^Поддержание:\s*/, ""))}»?</p>`
    });
    if (ok) await endMaintained(actor, effect.id);
    return;
  }
  if (kind === "zone") {
    const region = canvas.scene?.regions.get(target.dataset.regionId);
    if (!region) return;
    if (event.shiftKey) return removeZones([region]);
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: region.name },
      content: `<p>Убрать зону «${esc(region.name)}» со сцены?</p>`
    });
    if (ok) await removeZones([region]);
    return;
  }
  const effect = actor.effects.get(target.dataset.effectId);
  effect?.sheet?.render(true);
}

export async function onIgniSlime() {
  if (this.actor) return applyIgniSlime(this.actor);
}

/** Медвежья форма берсерка: обратиться (съесть мардрём) или вернуться в человеческий облик. */
export async function onBearForm(event, target) {
  if (!this.actor) return;
  const { bearTransform, bearRevert } = await import("../../character/bear-form.mjs");
  return target.dataset.form === "go" ? bearTransform(this.actor) : bearRevert(this.actor);
}

/** Истинная форма: превратиться, вернуть разум при срыве или выйти (Shift — продлить). */
export async function onTrueForm(event, target) {
  const actor = this.actor;
  if (!actor) return;
  const { transform, extendForm, endForm, regainControl } = await import("../../character/true-form.mjs");
  const what = target.dataset.form;
  if (what === "go") return transform(actor, { skipDialog: event.shiftKey });
  if (what === "regain") return regainControl(actor);
  return event.shiftKey ? extendForm(actor) : endForm(actor);
}

export async function onRestTurn() {
  if (!this.actor) return;
  const { restTurn } = await import("../../combat/manual.mjs");
  await restTurn(this.actor);
}

export async function onAimTurn() {
  if (!this.actor) return;
  const { aimTurn } = await import("../../combat/manual.mjs");
  await aimTurn(this.actor);
}

export async function onManualDamage() {
  if (!this.actor) return;
  const { manualDamage } = await import("../../combat/manual.mjs");
  await manualDamage([this.actor]);
}

export async function onControlCheck() { if (this.actor) await controlCheck(this.actor); }

/** Таран: выбрать скакуна или транспорт, затем обычное окно атаки (как на листе). */
export async function onRam() {
  if (!this.actor) return;
  const options = Object.entries(MOUNTS).map(([k, m]) => `<option value="${k}">${m.label} (${m.ram})</option>`).join("");
  const key = await foundry.applications.api.DialogV2.wait({
    window: { title: "Таран" }, classes: ["vedmak", "vedmak-dialog"],
    content: `<div class="vedmak-roll-dialog"><div class="form-group"><label>Чем таранить</label><select name="mount">${options}</select></div></div>`,
    buttons: [
      { action: "ok", label: "Далее", default: true, callback: (e, b) => b.form.elements.mount.value },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!key || key === "cancel") return;
  await this.actor.attack({ kind: "ram", key }, { chargeMeters: 10 });
}

export async function onGrappleManeuver(event, target) {
  const attackType = target.dataset.maneuver || "grapple";
  await this.actor?.attack({ kind: "unarmed" }, { attackType, skipDialog: event.shiftKey });
}

export async function onEscapeGrapple(event) {
  if (this.actor) await escapeGrapple(this.actor, { skipDialog: event.shiftKey });
}

export async function onFlipToken() {
  const token = this.actor?.token ?? canvas.tokens.controlled.find(t => t.actor?.id === this.actor?.id)?.document;
  if (token) await flipToken(token);
}

export async function onVerbal(event, target) {
  if (!this.actor) return;
  const { verbalAction } = await import("../../combat/verbal.mjs");
  await verbalAction(this.actor, target.dataset.verbal, { skipDialog: event.shiftKey });
}

export async function onStunSave() { await this.actor?.rollStunSave(); }

export async function onDeathSave() { await this.actor?.rollDeathSave(); }

export async function onToggleStatus(event, target) { await this.actor?.toggleStatusEffect(target.dataset.status); }

export async function onNextTurn() { await game.combat?.nextTurn(); }

/** Снять свою зону (у игрока — через ведущего, если область не его). */
export async function onEndZone(event, target) {
  const region = canvas.scene?.regions.get(target.dataset.regionId);
  if (region) await removeZones([region]);
}

/** Вид магии в гримуаре: Все, Избранное, Знаки, Заклинания… — без перерисовки. */
export function onMagicKind(event, target) {
  this.magicKind = target.dataset.kind;
  this.magicQuery = "";
  for (const k of this.element.querySelectorAll(".hm-kind")) k.classList.toggle("on", k === target);
  const input = this.element.querySelector(".hm-grim .hm-find");
  if (input) { input.value = ""; input.dispatchEvent(new Event("input")); }
}

export async function onToggleCollapse() {
  await game.settings.set(SYSTEM_ID, "combatHudCollapsed", !this.collapsed);
  this.pop = null;
  this.render();
}

export async function onUseMonsterAbility(event, target) {
  if (!this.actor) return;
  const { triggerMonsterAbility } = await import("../../combat/tactics.mjs");
  await triggerMonsterAbility(this.actor, Number(target.dataset.index), { rollSkillNow: event.shiftKey });
}

export async function onTargetEnemy(event, target) {
  const tok = canvas?.tokens?.get(target.dataset.tokenId);
  if (!tok) return;
  tok.setTarget(true, { releaseOthers: !event.shiftKey });
  await canvas.animatePan({ x: tok.center.x, y: tok.center.y, duration: 240 });
  ui.notifications.info(`Цель взята в прицел: ${tok.name}.`);
}

export async function onAskMonsterLore() {
  if (!this.actor) return;
  const { promptMonsterKnowledge } = await import("../../combat/tactics.mjs");
  await promptMonsterKnowledge(this.actor);
}

export async function onHarvestMonster() {
  if (!this.actor) return;
  const { harvestMonsterLoot } = await import("../../combat/tactics.mjs");
  await harvestMonsterLoot(this.actor);
  this.render();
}

export async function onSpendReaction() {
  if (!this.actor) return;
  await openReactionDialog(this.actor, { label: "Реакция" });
  this.render();
}

export async function onUseCtReaction(event, target) {
  if (!this.actor) return;
  const item = this.actor.items.get(target.dataset.itemId);
  if (item) await useTechniqueReaction(this.actor, item, { skipDialog: event.shiftKey });
}

export async function onRollMishap(event) {
  if (!this.actor) return;
  const { rollMishap } = await import("../../combat/techniques/mishap.mjs");
  await rollMishap(this.actor, { skipDialog: event.shiftKey });
}
