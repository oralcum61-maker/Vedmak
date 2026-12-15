// Помощники действий базового листа актёра: предметы, эффекты, критраны, бой, магия и банк.
// Все обработчики объявлены через `function` / `async function`, чтобы ApplicationV2 вызывал их с `this` = лист.

import { CRIT_LEVELS, CRIT_WOUNDS, HEALING_DAYS, LOCATIONS_HUMANOID, LOCATIONS_MONSTER } from "../../config/combat.mjs";
import { reloadWeapon } from "../../combat/attack.mjs";
import { treatCritWound, escapeGrapple } from "../../combat/saves.mjs";
import { castSpell } from "../../magic/cast.mjs";
import { toggleLightSource } from "../../character/light.mjs";
import { endMaintained } from "../../magic/effects.mjs";
import { ensureRareCss } from "../../apps/lazy-ui.mjs";
import { openBankLazy, openMedicsLedgerLazy } from "../../apps/lazy-chronicles.mjs";
import { esc } from "../../util.mjs";

/* ----------------------------- Поиск документов ----------------------------- */

export function itemFromTarget(actor, target) {
  const id = target.closest("[data-item-id]")?.dataset.itemId;
  return actor.items.get(id);
}

export function effectFromTarget(actor, target) {
  const row = target.closest("[data-effect-id]");
  const parentId = row?.dataset.parentId;
  const parent = parentId ? actor.items.get(parentId) : actor;
  return parent?.effects.get(row?.dataset.effectId);
}

/** Обновить состояние критического ранения (при лечении проставить дни выздоровления по Тел). */
export async function updateCritWoundState(actor, item, state) {
  const update = { "system.state": state };
  if (state === "treated") {
    const body = Math.max(3, Math.min(13, actor.system.stats.body.raw));
    const idx = ["simple", "complex", "difficult"].indexOf(item.system.level);
    update["system.healingDays"] = idx >= 0 ? HEALING_DAYS[body][idx] : 0;
  }
  await item.update(update);
}

/* ----------------------------- Броски и предметы ----------------------------- */

export async function onRollSkill(event, target) {
  await this.actor.rollSkill(target.dataset.skill, { skipDialog: event.shiftKey });
}

export async function onRollStat(event, target) {
  await this.actor.rollStat(target.dataset.stat, { skipDialog: event.shiftKey });
}

export async function onItemCreate(event, target) {
  if (event?.detail > 1) return; // двойной щелчок — второй клик не создаёт дубль
  const type = target.dataset.type;
  const extra = target.dataset.kind ? { "system.kind": target.dataset.kind } : {};
  const label = game.i18n.localize(`TYPES.Item.${type}`);
  const [item] = await this.actor.createEmbeddedDocuments("Item", [{ name: `Новый: ${label}`, type, ...foundry.utils.expandObject(extra) }]);
  item?.sheet.render(true);
}

export function onItemEdit(_event, target) {
  itemFromTarget(this.actor, target)?.sheet.render(true);
}

export async function onItemDelete(_event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const ok = await foundry.applications.api.DialogV2.confirm({
    classes: ["vedmak", "vedmak-dialog"],
    window: { title: "Удалить предмет" },
    content: `<p>Удалить «${esc(item.name)}»?</p>`
  });
  if (!ok) return;
  if (item.system?.category === "tattoo" && item.system?.tattoo?.applied) {
    const { removeTattoo } = await import("../../crafting/tattoo.mjs");
    await removeTattoo(this.actor, item);
    return;
  }
  await item.delete();
}

export async function onItemToggleEquip(_event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const next = !item.system.equipped;
  await item.update(next ? { "system.equipped": true, "system.stored": false, "system.inside": "" } : { "system.equipped": false });
}

/** Не при себе (повозка, лошадь, дом) — вес не считается; взятое из хранилища снова при себе. */
export async function onItemToggleStored(_event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const stored = !item.system.stored;
  await item.update(stored ? { "system.stored": true, "system.equipped": false } : { "system.stored": false });
}

export async function onItemPost(_event, target) {
  await itemFromTarget(this.actor, target)?.toChat();
}

/** Снять набор усиления с брони (Изготовление СЛ 15): у чудовища броня с усилениями тоже бывает. */
export async function onDetachEnhancement(_event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const { detachEnhancement } = await import("../../crafting/enhancements.mjs");
  await detachEnhancement(this.actor, item, Number(target.dataset.index));
}

/** Снять модификацию арбалета — обратно в снаряжение. */
export async function onDetachCrossbowMod(_event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const { detachCrossbowMod } = await import("../../crafting/enhancements.mjs");
  await detachCrossbowMod(this.actor, item, Number(target.dataset.index));
}

export async function onToggleLight(_event, target) {
  const item = itemFromTarget(this.actor, target);
  if (item) await toggleLightSource(this.actor, item);
}

/** Открыть «Континентальный банк» (фильтр на счета персонажа). */
export function onOpenBank() {
  return openBankLazy({ actor: this.actor });
}

/** Обналичить предмет «Чек банка» в кошелёк предъявителя. */
export async function onCashBankCheck(_event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const { cashBankCheck } = await import("../../campaign/banking.mjs");
  await cashBankCheck(this.actor, item);
}

/* ----------------------- Эффекты, болезни и критраны ----------------------- */

export async function onEffectCreate(event) {
  if (event?.detail > 1) return; // двойной щелчок — второй клик не создаёт дубль
  const [effect] = await this.actor.createEmbeddedDocuments("ActiveEffect", [{
    name: "Новый эффект", img: "systems/vedmak/assets/icons/fx-aura.svg"
  }]);
  effect?.sheet.render(true);
}

export function onEffectEdit(_event, target) {
  const effect = effectFromTarget(this.actor, target);
  if (!effect) return;
  if (effect.flags?.vedmak?.disease && !game.user.isGM) {
    return ui.notifications.warn("Редактировать эффекты болезней может только ведущий.");
  }
  effect.sheet.render(true);
}

export async function onEffectDelete(_event, target) {
  const effect = effectFromTarget(this.actor, target);
  if (!effect) return;
  if (effect.flags?.vedmak?.disease && !game.user.isGM) {
    return ui.notifications.warn("Снимать болезни напрямую может только ведущий.");
  }
  // Эффект предмета удаляется из самого предмета — навсегда, а не только с персонажа: спрашиваем
  if (effect.parent?.documentName === "Item") {
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Удалить эффект предмета" },
      content: `<p>Эффект «${esc(effect.name)}» принадлежит предмету «${esc(effect.parent.name)}» и будет удалён из предмета.
        Чтобы только отключить его, нажмите переключатель.</p>`,
      rejectClose: false
    });
    if (!ok) return;
  }
  await effect.delete();
}

export async function onEffectToggle(_event, target) {
  const effect = effectFromTarget(this.actor, target);
  if (!effect) return;
  if (effect.flags?.vedmak?.disease && !game.user.isGM) {
    return ui.notifications.warn("Отключать эффекты болезней может только ведущий.");
  }
  await effect.update({ disabled: !effect.disabled });
}

/** Открыть «Журнал медика» для этого актёра. */
export function onOpenMedicsLedger() {
  return openMedicsLedgerLazy(this.actor);
}

/** Поставить диагноз неизвестному недугу (СЛ 14). */
export async function onDiagnoseDisease(_event, target) {
  const id = target.closest("[data-effect-id]")?.dataset.effectId;
  if (!id) return;
  const { diagnoseDisease } = await import("../../campaign/diseases.mjs");
  await diagnoseDisease(this.actor, id);
}

export async function onToggleStatus(_event, target) {
  const statusId = target.dataset.status;
  if (!statusId) return;
  if (!game.user?.isGM) {
    const providers = [...(this.actor.appliedEffects ?? this.actor.effects ?? [])]
      .filter(e => !e.disabled && e.statuses?.has(statusId));
    if (providers.length && providers.every(e => e.flags?.vedmak?.disease)) {
      return ui.notifications.warn("Снимать болезни напрямую может только ведущий.");
    }
  }
  await this.actor.toggleStatusEffect(statusId);
}

/** Добавить критическое ранение вручную. */
export async function onCritCreate(event) {
  if (event?.detail > 1) return; // двойной щелчок — второй клик не создаёт дубль
  const table = this.actor.system.derived.bodyType === "monster" ? LOCATIONS_MONSTER : LOCATIONS_HUMANOID;
  const groups = Object.entries(CRIT_LEVELS).map(([level, cfg]) => {
    const options = Object.entries(CRIT_WOUNDS).filter(([, w]) => w.level === level)
      .map(([key, w]) => `<option value="${key}">${w.label} (${w.roll[0] === w.roll[1] ? w.roll[0] : w.roll.join("–")})</option>`).join("");
    return `<optgroup label="${cfg.label}">${options}</optgroup>`;
  }).join("");
  const locations = Object.entries(table).map(([k, l]) => `<option value="${k}">${l.label}</option>`).join("");
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: "Критическое ранение" },
    classes: ["vedmak", "vedmak-dialog"],
    content: `<div class="vedmak-roll-dialog">
      <div class="form-group"><label>Ранение</label><select name="wound">${groups}</select></div>
      <div class="form-group"><label>Часть тела</label><select name="location">${locations}</select></div></div>`,
    buttons: [{
      action: "ok", label: "Добавить", default: true,
      callback: (_e, b) => ({ wound: b.form.elements.wound.value, location: b.form.elements.location.value })
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (!result || result === "cancel") return;
  const cfg = CRIT_WOUNDS[result.wound];
  await this.actor.createEmbeddedDocuments("Item", [{
    name: cfg.label, type: "critWound", img: cfg.img ?? "icons/skills/wounds/injury-body-pain-gray.webp",
    system: { wound: result.wound, location: result.location, state: "fresh" }
  }]);
}

export async function onCritStabilize(event, target) {
  const item = itemFromTarget(this.actor, target);
  if (item) await treatCritWound(this.actor, item, "stabilize", { skipDialog: event.shiftKey });
}

export async function onCritTreat(event, target) {
  const item = itemFromTarget(this.actor, target);
  if (item) await treatCritWound(this.actor, item, "treat", { skipDialog: event.shiftKey });
}

/* --------------------- Бой, адреналин, дуэль и приёмы --------------------- */

export async function onAttack(event, target) {
  const kind = target.dataset.kind;
  await this.actor.attack({ kind, itemId: target.dataset.itemId || target.closest("[data-item-id]")?.dataset.itemId },
    { skipDialog: event.shiftKey });
}

export async function onReloadWeapon(_event, target) {
  const item = this.actor.items.get(target.dataset.itemId || target.closest("[data-item-id]")?.dataset.itemId);
  if (item) await reloadWeapon(this.actor, item);
}

export async function onSetAdrenaline(_event, target) {
  const wanted = Number(target.dataset.value);
  if (!Number.isFinite(wanted)) return;
  const cur = Number(this.actor.system.adrenaline?.value ?? 0);
  const { setAdrenaline } = await import("../../combat/adrenaline.mjs");
  await setAdrenaline(this.actor, wanted === cur ? cur - 1 : wanted);
}

export async function onAdjustAdrenaline(_event, target) {
  const { adjustAdrenaline } = await import("../../combat/adrenaline.mjs");
  await adjustAdrenaline(this.actor, Number(target.dataset.delta) || 0);
}

export async function onOpenAdrenaline(event, target) {
  const mode = target.dataset.mode || "auto";
  const { openAdrenalineDialog } = await import("../../combat/adrenaline.mjs");
  await openAdrenalineDialog(this.actor, { mode, skipDialog: event.shiftKey });
}

export async function onStunSave() {
  await this.actor.rollStunSave();
}

export async function onDeathSave() {
  await this.actor.rollDeathSave();
}

export async function onResetSaves() {
  await this.actor.resetSaveThresholds();
}

export async function onRestTurn() {
  const { restTurn } = await import("../../combat/manual.mjs");
  await restTurn(this.actor);
}

export async function onAimTurn() {
  const { aimTurn } = await import("../../combat/manual.mjs");
  await aimTurn(this.actor);
}

export async function onRestDays() {
  const { restDays } = await import("../../combat/manual.mjs");
  await restDays(this.actor);
}

export async function onManualDamage() {
  const { manualDamage } = await import("../../combat/manual.mjs");
  await manualDamage([this.actor]);
}

export async function onControlCheck() {
  const { controlCheck } = await import("../../combat/mounted.mjs");
  await controlCheck(this.actor);
}

/** Таран: по умолчанию подставляет активного скакуна актёра, затем обычное окно атаки. */
export async function onRam(event) {
  if (event?.detail > 1) return; // двойной щелчок — второй клик не создаёт дубль
  const { ramAttack } = await import("../../combat/mounted.mjs");
  await ramAttack(this.actor, { skipDialog: event?.shiftKey });
}

export async function onGrappleManeuver(event, target) {
  const attackType = target.dataset.maneuver || "grapple";
  await this.actor.attack({ kind: "unarmed" }, { attackType, skipDialog: event.shiftKey });
}

export async function onEscapeGrapple(event) {
  await escapeGrapple(this.actor, { skipDialog: event.shiftKey });
}

export async function onVerbalAction(event, target) {
  const { verbalAction } = await import("../../combat/verbal.mjs");
  await verbalAction(this.actor, target.dataset.verbal, { skipDialog: event.shiftKey });
}

/** Новая словесная дуэль: Решительность снова полная (Shift+клик у ГМа — также снять стойкий штраф −5). */
export async function onDuelReset(event) {
  const { resetDuel } = await import("../../combat/verbal.mjs");
  await resetDuel(this.actor, { hard: Boolean(event?.shiftKey && game.user.isGM) });
}

/** Потворства (Переработка словесного боя): восстановление Решительности за кроны/время. */
export async function onDuelIndulgence() {
  const { openIndulgenceDialog } = await import("../../combat/verbal.mjs");
  await openIndulgenceDialog(this.actor);
}

export async function onCtSpendReaction() {
  const { openReactionDialog } = await import("../../combat/combat-techniques.mjs");
  await openReactionDialog(this.actor, { label: "Реакция" });
  this.render();
}

export async function onCtTrainTechnique(event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const { rollTechniqueTraining } = await import("../../combat/combat-techniques.mjs");
  await rollTechniqueTraining(this.actor, item, { skipDialog: event.shiftKey });
}

export async function onCtUseReaction(event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const { useTechniqueReaction } = await import("../../combat/combat-techniques.mjs");
  await useTechniqueReaction(this.actor, item, { skipDialog: event.shiftKey });
}

export async function onCtRollMishap(event) {
  const { rollMishap } = await import("../../combat/combat-techniques.mjs");
  await rollMishap(this.actor, { skipDialog: event.shiftKey });
}

export function openCatalogForActor(actor, tab = "gear") {
  game.vedmak?.browser?.open?.({ tab, actor });
}

export function onCtOpenCatalog() {
  openCatalogForActor(this.actor, "techniques");
}

const CRAFT_CATALOG_TABS = {
  alchemy: "alchemy",
  recipes: "recipes",
  components: "components",
  enhancements: "enhancements"
};

export function onOpenCatalog(_event, target) {
  const raw = target?.dataset?.tab;
  const tab = raw === "craft"
    ? (CRAFT_CATALOG_TABS[this.tabGroups?.craft] ?? "alchemy")
    : (raw || "gear");
  openCatalogForActor(this.actor, tab);
}

export async function onCtToggleArmorLimb(_event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const { toggleArmorLimb } = await import("../../combat/combat-techniques.mjs");
  await toggleArmorLimb(this.actor, item, target.dataset.part);
}

export async function onCtToggleArmorVisor(_event, target) {
  const item = itemFromTarget(this.actor, target);
  if (!item) return;
  const { toggleArmorVisor } = await import("../../combat/combat-techniques.mjs");
  await toggleArmorVisor(this.actor, item);
}

/* ---------------------------------- Магия ---------------------------------- */

export async function onCastSpell(event, target) {
  const item = itemFromTarget(this.actor, target);
  // Из подробности знака — с Вын, выставленной ступенькой (окно сотворения откроется с ней же)
  const cost = item?.system.variableCost ? Number(target.closest(".sign-detail")?.dataset.cost) || undefined : undefined;
  if (item) await castSpell(this.actor, item, { skipDialog: event.shiftKey, cost });
}

export async function onOpenRitualMaster(_event, target) {
  const item = itemFromTarget(this.actor, target);
  const [, { openRitualMaster }] = await Promise.all([ensureRareCss(), import("../../magic/ritual-master.mjs")]);
  return openRitualMaster(this.actor, item ?? null);
}

export async function onEndMaintained(_event, target) {
  await endMaintained(this.actor, target.closest("[data-effect-id]")?.dataset.effectId);
}

export async function onRemoveHex(event, target) {
  if (!this.actor?.isOwner) return ui.notifications.warn("Снять порчу может только владелец или ведущий.");
  const id = target.dataset.effectId || target.closest("[data-effect-id]")?.dataset.effectId;
  const eff = this.actor.effects.get(id);
  if (!eff) return;
  const cleanName = eff.name.replace(/^Порча:\s*/i, "");
  const ok = event.shiftKey || await foundry.applications.api.DialogV2.confirm({
    classes: ["vedmak", "vedmak-dialog"],
    window: { title: "Снять порчу" },
    content: `<p>Снять порчу «${esc(cleanName)}» с ${esc(this.actor.name)}?</p>`
  });
  if (ok) {
    await eff.delete();
    ui.notifications.info(`Порча снята: ${cleanName}.`);
  }
}

export async function onDimeritiumTouch() {
  const { touchDimeritium } = await import("../../magic/dimeritium.mjs");
  return touchDimeritium(this.actor);
}
export async function onDimeritiumEnd() {
  const { endDimeritium } = await import("../../magic/dimeritium.mjs");
  return endDimeritium(this.actor);
}
export async function onChaosLeyLine() {
  const [, { openLeyLineDialog }] = await Promise.all([ensureRareCss(), import("../../magic/tome-of-chaos.mjs")]);
  return openLeyLineDialog(this.actor);
}
export async function onChaosLeyDisconnect() {
  const { disconnectLeyLine } = await import("../../magic/tome-of-chaos.mjs");
  return disconnectLeyLine(this.actor);
}
export async function onChaosGift() {
  const [, { openMagicalGiftDialog }] = await Promise.all([ensureRareCss(), import("../../magic/tome-of-chaos.mjs")]);
  return openMagicalGiftDialog(this.actor);
}
export async function onChaosGiftUse() {
  const { useMagicalGift } = await import("../../magic/tome-of-chaos.mjs");
  return useMagicalGift(this.actor);
}
export async function onChaosGoetia() {
  const [, { openGoetiaDialog }] = await Promise.all([ensureRareCss(), import("../../magic/tome-of-chaos.mjs")]);
  return openGoetiaDialog(this.actor);
}
