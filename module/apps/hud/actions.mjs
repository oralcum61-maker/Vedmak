// Обработчики действий (data-action) боевого худа «Медальон на цепи».
// Функции on* передаются в CombatHud.DEFAULT_OPTIONS.actions и вызываются ApplicationV2 с this = экземпляр CombatHud.

import { SYSTEM_ID, esc, setting } from "../../util.mjs";
import { CRIT_LEVELS, CRIT_STATES } from "../../config/combat.mjs";
import { SKILLS } from "../../config/skills.mjs";
import { ctEnabled, ctOpt } from "../../config/combat-techniques.mjs";
import { reloadWeapon, attackSources } from "../../combat/attack.mjs";
import { actorToken, actorTokenDoc, combatantFor, armWoundParts } from "../../combat/common.mjs";
import { weaponMount } from "../../combat/prosthetics.mjs";
import { statusRollMods } from "../../combat/statuses.mjs";
import { escapeGrapple, treatCritWound } from "../../combat/saves.mjs";
import { removeZones } from "../../combat/zones.mjs";
import { openReactionDialog, useTechniqueReaction, catSetActive, hasWeaponAndShield } from "../../combat/combat-techniques.mjs";
import { dialogCheck, performCheck } from "../../dice/check.mjs";
import { castSpell } from "../../magic/cast.mjs";
import { endMaintained, extendOptionalSpell } from "../../magic/effects.mjs";
import { useAlchemical } from "../../crafting/alchemy.mjs";
import { applyIgniSlime } from "../../character/snail-school.mjs";
import { flipToken } from "../token-flip.mjs";
import {
  bestHudBlockItem, findIncomingAttack, attackKey,
  heliotropeLevel, shieldParryWaived, parryingBonus
} from "./state.mjs";
import { switchToDocument, dropTokenToLowerLevel, findLowerLevelForToken, tokenHeightAboveFloor } from "../../core/levels.mjs";

/** Защита из попапа HUD: если есть активная атака по актору — вызывает defend(); иначе свободная защита с реальным навыком и счётчиком. */
async function runHudDefense(actor, defKey, { skipDialog = false } = {}) {
  const valid = ["dodge", "reposition", "block", "brawlBlock", "parry", "dispel", "heliotrope"];
  const defType = valid.includes(defKey) ? defKey : "dodge";
  const pending = findIncomingAttack(actor, 40);
  if (pending) {
    const { defend } = await import("../../combat/defense.mjs");
    return defend(pending.message, pending.target, defType, { skipDialog });
  }

  // Свободная защита: проверяем счётчик защит раунда и наличие Выносливости на доп. защиту
  const combatant = combatantFor(actor);
  const flag = combatant?.getFlag(SYSTEM_ID, "defenses") ?? {};
  const count = combatant && flag.round === game.combat.round ? (flag.count ?? 0) : 0;
  const staCost = combatant && count >= 1 && !actor.statuses?.has("activeDodge") ? 1 : 0;
  const curSta = Number(actor.system.sta?.value ?? 0);
  if (staCost > 0 && (actor.system.sta?.max ?? 0) > 0 && curSta < staCost) {
    ui.notifications.warn(`${actor.name}: недостаточно Выносливости для дополнительной защиты (нужно ${staCost}, есть ${curSta}).`);
    return null;
  }

  const recordDefenseSpend = async () => {
    if (!combatant) return;
    await combatant.setFlag(SYSTEM_ID, "defenses", { round: game.combat.round, count: count + 1 });
    if (staCost > 0) {
      await actor.update({ "system.sta.value": Math.max(0, Number(actor.system.sta?.value ?? 0) - staCost) });
    }
  };

  if (defType === "heliotrope") {
    const lvl = heliotropeLevel(actor);
    if (!lvl) {
      ui.notifications.warn(`У ${actor.name} нет способности «Гелиотроп».`);
      return null;
    }
    const will = actor.system.stats.will;
    const parts = [
      { label: will.label, value: will.effective, always: true },
      { label: "Гелиотроп", value: lvl, always: true }
    ];
    if (actor.system.derived?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: actor.system.derived.actionMod });
    parts.push(...statusRollMods(actor, "defense"));
    const res = skipDialog
      ? await performCheck({ actor, title: "Защита: Гелиотроп", subtitle: "Воля + Гелиотроп против магии", parts })
      : await dialogCheck({ actor, title: "Защита: Гелиотроп", subtitle: "Воля + Гелиотроп против магии", parts });
    if (!res) return null;
    await recordDefenseSpend();
    return res;
  }

  let skillKey = "dodge";
  let subtitle = "Защита: Уклонение";
  let item = null;
  if (defType === "reposition") {
    skillKey = "athletics";
    subtitle = "Защита: Изменение позиции";
  } else if (defType === "block") {
    item = bestHudBlockItem(actor);
    skillKey = item?.skill ?? "melee";
    subtitle = item ? `Защита: Блок (${item.item.name})` : `Защита: Блок (${SKILLS[skillKey]?.label ?? "Ближний бой"})`;
  } else if (defType === "parry") {
    item = bestHudBlockItem(actor);
    if (!item) {
      ui.notifications.warn("Без оружия или щита парировать нельзя.");
      return null;
    }
    skillKey = item.skill ?? "melee";
    subtitle = `Защита: Парирование (${item.item.name})`;
  } else if (defType === "dispel") {
    skillKey = "spellCasting";
    subtitle = "Защита: Рассеивание";
  } else if (defType === "brawlBlock") {
    const usePhys = ctOpt("improvedGrappling") && actor.statuses?.has("grappled")
      && (actor.system.skills?.physique?.base ?? 0) > (actor.system.skills?.brawling?.base ?? 0);
    skillKey = usePhys ? "physique" : "brawling";
    subtitle = "Защита: Блок рукой";
  }

  // Добавляем модификаторы, действующие только на защиту (чтобы не дублировать те, что rollSkill уже добавит через statusRollMods("skill"))
  const skillStatusLabels = new Set(statusRollMods(actor, "skill", { skill: skillKey }).map(m => m.label));
  const extraParts = statusRollMods(actor, "defense").filter(m => !skillStatusLabels.has(m.label));
  if (defType === "parry") {
    if (!(item?.shield && shieldParryWaived(actor))) extraParts.push({ label: "Парирование", value: -3 });
    const pBonus = parryingBonus(item);
    if (pBonus) extraParts.push({ label: `${item.item.name}: Парирующее`, value: pBonus });
  }
  if (defType === "block" || defType === "parry" || defType === "brawlBlock") extraParts.push(...armWoundParts(actor));
  if ((defType === "block" || defType === "parry") && actor.system.fx?.blockParry) {
    extraParts.push({ label: "Эликсир («Тиара»)", value: actor.system.fx.blockParry });
  }
  if (actor.statuses?.has("flying") && actor.system.derived?.crit?.flight) {
    extraParts.push({ label: "Ранение крыла (в полёте)", value: actor.system.derived.crit.flight });
  }
  if (ctEnabled()) {
    if ((defType === "block" || defType === "parry") && ctOpt("dualWieldOverhaul") && hasWeaponAndShield(actor)) {
      extraParts.push({ label: "Щит и оружие (переработка парного боя)", value: 2 });
    }
    if ((defType === "dodge" || defType === "reposition") && catSetActive(actor)) {
      extraParts.push({ label: "Комплект Кота", value: 1 });
    }
  }

  const res = await actor.rollSkill(skillKey, { subtitle, extraParts, skipDialog });
  if (!res) return null;
  await recordDefenseSpend();
  return res;
}

export function onTogglePop(event, target) {
  const raw = target.dataset.pop;
  if (raw === "palette") return onOpenPalette.call(this, event, target);
  const id = raw === "alchemy" ? "alc" : raw;
  if (this.collapsed && id) game.settings.set(SYSTEM_ID, "combatHudCollapsed", false);
  // Список оружия открывается у своего гнезда: левое — первая рука, правое — вторая (PLAN 4.318)
  if (id === "weapons") {
    const slot = Number(target.dataset.slot) === 1 ? 1 : 0;
    if (this.pop === "weapons" && this.popSlot !== slot) { this.popSlot = slot; this.setPop("weapons"); return; }
    this.popSlot = slot;
  }
  this.setPop(this.pop === id ? null : id);
}

export async function onAttack(event, target) {
  const fastMook = Boolean(game.user?.isGM && this.actor?.type === "monster" && setting("combatFastMooks", false));
  await this.actor?.attack({ kind: target.dataset.kind, itemId: target.dataset.itemId || undefined }, { skipDialog: event.shiftKey || fastMook });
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
  const fastMook = Boolean(game.user?.isGM && this.actor?.type === "monster" && setting("combatFastMooks", false));
  await this.actor.attack({ kind: target.dataset.kind, itemId: target.dataset.itemId || undefined }, { skipDialog: event.shiftKey || fastMook });
}

export async function onRollSkill(event, target) {
  if (!this.actor) return;
  const fastMook = Boolean(game.user?.isGM && this.actor?.type === "monster" && setting("combatFastMooks", false));
  if (target.classList.contains("hm-dt")) {
    return runHudDefense(this.actor, target.dataset.skill, { skipDialog: event.shiftKey || fastMook });
  }
  await this.actor.rollSkill(target.dataset.skill, { skipDialog: event.shiftKey });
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

/** Щелчок по значку в полосе активных эффектов: статус → «Состояния», поддержание/зона → снять, масло/яд → оружие, эффект → открыть. */
export async function onBuffClick(event, target) {
  const actor = this.actor;
  if (!actor) return;
  const kind = target.dataset.buffKind;
  if (kind === "critWound") return onTreatCritWounds.call(this, event, target);
  if (kind === "weaponOil" || kind === "weaponCoat") {
    actor.items.get(target.dataset.itemId)?.sheet?.render(true);
    return;
  }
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
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: effect.name },
      content: `<p>Прекратить поддержание «${esc(effect.name.replace(/^Поддержание:\s*/, ""))}»?</p>`
    });
    if (ok) await endMaintained(actor, effect.id);
    return;
  }
  if (kind === "zone") {
    const region = canvas?.scene?.regions?.get(target.dataset.regionId);
    if (!region) return;
    if (event.shiftKey) return removeZones([region]);
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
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

export async function onRestTurn(event, target) {
  if (target?.dataset?.restMode === "camp") return onPartyCamp.call(this, event, target);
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
  const targeted = [...new Set([...(game.user.targets ?? [])].map(t => t.actor).filter(Boolean))];
  const actors = targeted.length ? targeted : (this.actor ? [this.actor] : []);
  if (!actors.length) return;
  const { manualDamage } = await import("../../combat/manual.mjs");
  await manualDamage(actors);
}

export async function onControlCheck(event, target) {
  if (target?.dataset?.mountAction === "status") return onMountStatus.call(this, event, target);
  if (!this.actor) return;
  const { controlCheck } = await import("../../combat/mounted.mjs");
  await controlCheck(this.actor);
}

/** Открыть окно состояния скакуна (ПЗ, ПБ, спокойствие/паника, разделение попадания 1–4 / 5–10). */
export async function onMountStatus() {
  if (!this.actor) return;
  this.setPop?.(null);
  const { mountStatusDialog } = await import("../../combat/mounted.mjs");
  await mountStatusDialog(this.actor);
}

/** Таран: по умолчанию подставляет активного скакуна актёра, затем обычное окно атаки. */
export async function onRam(event) {
  if (!this.actor) return;
  const { ramAttack } = await import("../../combat/mounted.mjs");
  await ramAttack(this.actor, { skipDialog: event?.shiftKey });
}

/** Стабилизировать или вылечить критическое ранение из индикатора в HUD. */
export async function onTreatCritWounds(event) {
  const actor = this.actor;
  if (!actor) return;
  const wounds = actor.itemTypes?.critWound ?? [];
  if (!wounds.length) return ui.notifications?.info?.(`У ${actor.name} нет критических ранений.`);
  const needsCare = wounds.filter(w => w.system.state !== "treated");
  if (needsCare.length === 1) {
    const w = needsCare[0];
    return treatCritWound(actor, w, w.system.state === "fresh" ? "stabilize" : "treat", { skipDialog: event?.shiftKey });
  }
  const options = wounds.map(w => {
    const st = CRIT_STATES[w.system.state] ?? w.system.state;
    const lvl = CRIT_LEVELS[w.system.level]?.label ?? "";
    return `<option value="${w.id}">${esc(w.name)} (${esc(lvl ? `${lvl}, ${st}` : st)})</option>`;
  }).join("");
  const pick = await foundry.applications.api.DialogV2.wait({
    window: { title: `Критические ранения: ${actor.name}`, icon: "fa-solid fa-kit-medical" },
    classes: ["vedmak", "vedmak-dialog"],
    content: `<div class="vedmak-roll-dialog"><div class="form-group"><label>Ранение</label><select name="woundId">${options}</select></div></div>`,
    buttons: [
      { action: "stabilize", label: "Стабилизировать", default: true, callback: (_e, b) => ({ mode: "stabilize", id: b.form.elements.woundId.value }) },
      { action: "treat", label: "Лечить", callback: (_e, b) => ({ mode: "treat", id: b.form.elements.woundId.value }) },
      { action: "open", label: "Открыть", callback: (_e, b) => ({ mode: "open", id: b.form.elements.woundId.value }) },
      { action: "cancel", label: "Закрыть" }
    ],
    rejectClose: false
  });
  if (!pick || pick === "cancel") return null;
  const item = actor.items.get(pick.id);
  if (!item) return null;
  if (pick.mode === "open") return item.sheet?.render(true);
  return treatCritWound(actor, item, pick.mode, { skipDialog: event?.shiftKey });
}

/** Открыть трекер словесной дуэли (или лист актёра, если трекер недоступен). */
export async function onOpenVerbalDuel() {
  if (typeof game.vedmak?.verbalDuel?.open === "function") {
    return game.vedmak.verbalDuel.open({ actor: this.actor });
  }
  this.actor?.sheet?.render(true);
  return null;
}

/** Открыть «Привал отряда» из быстрых действий HUD. */
export async function onPartyCamp() {
  this.setPop?.(null);
  return game.vedmak?.partyCamp?.();
}

/** Открыть «Командную палитру (Ctrl+K)» из быстрых действий HUD. */
export async function onOpenPalette() {
  this.setPop?.(null);
  return game.vedmak?.palette?.open?.();
}

export async function onGrappleManeuver(event, target) {
  const attackType = target.dataset.maneuver || "grapple";
  await this.actor?.attack({ kind: "unarmed" }, { attackType, skipDialog: event.shiftKey });
}

export async function onEscapeGrapple(event) {
  if (this.actor) await escapeGrapple(this.actor, { skipDialog: event.shiftKey });
}

export async function onFlipToken() {
  const token = this.actor?.token ?? canvas?.tokens?.controlled?.find(t => t.actor?.id === this.actor?.id)?.document;
  if (token) await flipToken(token);
}

export async function onVerbal(event, target) {
  if (target?.dataset?.verbal === "__tracker__") return onOpenVerbalDuel.call(this, event, target);
  if (!this.actor) return;
  const { verbalAction } = await import("../../combat/verbal.mjs");
  await verbalAction(this.actor, target.dataset.verbal, { skipDialog: event.shiftKey });
}

export async function onStunSave() { await this.actor?.rollStunSave(); }

export async function onDeathSave() { await this.actor?.rollDeathSave(); }

export async function onResetSaves() { await this.actor?.resetSaveThresholds(); }

export async function onToggleStatus(event, target) { await this.actor?.toggleStatusEffect(target.dataset.status); }

export async function onNextTurn() { await game.combat?.nextTurn(); }

/** Снять свою зону (у игрока — через ведущего, если область не его). */
export async function onEndZone(event, target) {
  const region = canvas?.scene?.regions?.get(target.dataset.regionId);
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
  const id = target.dataset.tokenId;
  let tok = canvas?.tokens?.get(id);
  if (!tok && id && canvas?.scene) {
    const td = canvas.scene.tokens?.get(id);
    if (td) {
      await switchToDocument(td, { activateLayer: false, control: false, pan: true });
      tok = canvas?.tokens?.get(id);
    }
  }
  if (!tok) return;
  tok.setTarget(true, { releaseOthers: !event.shiftKey });
  await canvas?.animatePan?.({ x: tok.center.x, y: tok.center.y, duration: 240 });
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

/** Быстрая смена оружия/щита из HUD: 1 клик надевает с умным обменом рук (Shift — просто переключить). */
export async function onSwapWeapon(event, target) {
  const actor = this.actor;
  if (!actor?.isOwner) return;
  const item = actor.items.get(target.dataset.itemId);
  if (!item) return;

  if (item.system.equipped) {
    await item.update({ "system.equipped": false });
    return;
  }

  const updates = [{ _id: item.id, "system.equipped": true }];
  if (!event.shiftKey) {
    const isShield = item.type === "armor" && !!item.system.isShield;
    const needHands = isShield ? 1 : Math.max(0, Number(item.system.hands ?? 1));
    const otherWeapons = (actor.itemTypes?.weapon ?? [])
      .filter(w => w.id !== item.id && w.system.equipped && !w.system.stored
        && w.system.category !== "natural" && !weaponMount(actor, w) && (w.system.hands ?? 1) > 0);
    const otherShields = (actor.itemTypes?.armor ?? [])
      .filter(a => a.id !== item.id && a.system.isShield && a.system.equipped && !a.system.stored);

    const dropIds = new Set();
    if (needHands >= 2) {
      for (const w of otherWeapons) dropIds.add(w.id);
      for (const s of otherShields) dropIds.add(s.id);
    } else if (isShield) {
      for (const w of otherWeapons) if ((w.system.hands ?? 1) >= 2) dropIds.add(w.id);
      for (const s of otherShields) dropIds.add(s.id);
      const keptWep = otherWeapons.filter(w => !dropIds.has(w.id));
      for (let i = 1; i < keptWep.length; i++) dropIds.add(keptWep[i].id);
    } else if (needHands === 1) {
      for (const w of otherWeapons) if ((w.system.hands ?? 1) >= 2) dropIds.add(w.id);
      const keptWep = otherWeapons.filter(w => !dropIds.has(w.id));
      const keptShd = otherShields.filter(s => !dropIds.has(s.id));
      // Обмен одноручного меча на другой меч (например, стальной ↔ серебряный) — снимаем прежний меч
      if (item.system.category === "sword" && keptWep.length === 1 && keptWep[0].system.category === "sword" && keptShd.length === 0) {
        dropIds.add(keptWep[0].id);
      } else {
        let used = keptWep.reduce((n, w) => n + Math.max(1, Number(w.system.hands ?? 1)), 0) + keptShd.length;
        for (const w of keptWep) {
          if (used + 1 <= 2) break;
          dropIds.add(w.id);
          used -= Math.max(1, Number(w.system.hands ?? 1));
        }
        for (const s of keptShd) {
          if (used + 1 <= 2) break;
          dropIds.add(s.id);
          used -= 1;
        }
      }
    }
    for (const id of dropIds) updates.push({ _id: id, "system.equipped": false });
  }

  const slot = this.pop === "weapons" ? (this.popSlot === 1 ? 1 : 0) : null;
  if (this.pop === "weapons" && !event.shiftKey) this.pop = null;
  await actor.updateEmbeddedDocuments("Item", updates);
  // Взятое из ножен оружие встаёт в гнездо, у которого открыт список (PLAN 4.318)
  if (slot !== null && item.type === "weapon") {
    const key = attackSources(actor).map(attackKey).find(k => k.endsWith(`:${item.id}`));
    if (key) await setHudSocket(actor, slot, key);
  }
}

/** Поставить удар в гнездо цепи; если он уже в другом гнезде — поменять их местами (как при перетаскивании). */
async function setHudSocket(actor, slot, key) {
  const saved = [...(actor.getFlag(SYSTEM_ID, "hudSockets") ?? [])];
  const cur = [0, 1].map(i => saved[i] ?? "");
  const shown = [...document.querySelectorAll("#vedmak-combat-hud .hm-sock")].map(s => s.dataset.key ?? "");
  const keys = [0, 1].map(i => cur[i] || shown[i] || "");
  const other = keys.indexOf(key);
  if (other >= 0 && other !== slot) keys[other] = keys[slot];
  keys[slot] = key;
  await actor.setFlag(SYSTEM_ID, "hudSockets", keys);
}

/** Из списка оружия: поставить удар в это гнездо (PLAN 4.318). */
export async function onSocketSet(event, target) {
  const actor = this.actor;
  if (!actor?.isOwner || !target.dataset.socketKey) return;
  const slot = Number(target.dataset.slot) === 1 ? 1 : 0;
  this.pop = null;
  await setHudSocket(actor, slot, target.dataset.socketKey);
}

/** Баннер входящей атаки: сразу открыть выбор защиты по свежей карточке атаки (Shift — лучшая защита сразу). */
export async function onDefendIncoming(event, target) {
  const actor = this.actor;
  if (!actor?.isOwner) return;
  const msg = target.dataset.messageId ? game.messages?.get(target.dataset.messageId) : null;
  const incoming = msg ? findIncomingAttack(actor, 40) : findIncomingAttack(actor, 12);
  const useMsg = (msg?.flags?.vedmak?.attack?.kind === "attack") ? msg : incoming?.message;
  if (!useMsg) {
    this.render();
    return;
  }
  const atk = useMsg.flags.vedmak.attack;
  const actorTokUuid = actor.token?.uuid ?? actorToken(actor)?.document?.uuid ?? null;
  const hitTarget = (atk.targets ?? []).find(t => (actorTokUuid && t?.tokenUuid ? t.tokenUuid === actorTokUuid : t?.actorUuid === actor.uuid))
    ?? incoming?.target
    ?? { tokenUuid: actorTokUuid, actorUuid: actor.uuid, name: actor.name, img: actor.img };
  const { defend, bestDefense } = await import("../../combat/defense.mjs");
  const defType = bestDefense(actor, atk) || "dodge";
  await defend(useMsg, hitTarget, defType, { skipDialog: event.shiftKey });
}

/** Ведущий: закрепить/открепить HUD на текущем бойце (отключает автоследование за сменой хода). */
export function onTogglePinHud() {
  if (!game.user.isGM || !this.actor) return;
  if (this.pinnedActorUuid) {
    this.pinnedActorUuid = null;
  } else {
    this.pinnedActorUuid = this.actor.token?.uuid ?? this.actor.uuid;
    this.gmFollowTurn = false;
  }
  this.render({ force: true });
}

/** Ведущий: вернуться к HUD активного бойца хода (Shift — также навести камеру на его токен). */
export async function onFocusTurnActor(event) {
  if (!game.user.isGM || !game.combat?.started) return;
  this.pinnedActorUuid = null;
  this.gmFollowTurn = true;
  if (event?.shiftKey) {
    const tokDoc = game.combat.combatant?.token;
    if (tokDoc) await switchToDocument(tokDoc, { activateLayer: false, control: false, pan: true });
  }
  this.render({ force: true });
}

/** Сбросить токен актёра на этаж ниже (или на пол с высоты) с расчётом урона от падения. */
export async function onDropTokenFall(event) {
  const actor = this.actor;
  if (!actor) return;
  const tokDoc = actor.token ?? actorTokenDoc(actor, canvas?.scene) ?? actorToken(actor)?.document ?? null;
  if (!tokDoc) return ui.notifications.warn("На текущей сцене нет токена этого актёра.");
  const lower = findLowerLevelForToken(tokDoc);
  const above = tokenHeightAboveFloor(tokDoc);
  if (!lower && above < 2) return ui.notifications.info("Ниже этажа нет, и токен стоит на полу.");
  if (!event?.shiftKey) {
    const destLabel = lower ? `на этаж «${esc(lower.name)}»` : "на пол текущего этажа";
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: `Падение: ${actor.name}` },
      classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
      content: `<p>Сбросить <b>${esc(actor.name)}</b> ${destLabel} с расчётом урона от падения (1d6 за каждые 2 м, Атлетика СЛ 15)?</p>`
    });
    if (!ok) return;
  }
  this.setPop(null);
  await dropTokenToLowerLevel(tokDoc, { applyDamage: true, dc: 15, followView: true });
}

/** Нативное интерактивное планирование хода Foundry v14 с учётом Скор, сложной местности и перекрытий. */
export async function onPlanMovement() {
  const actor = this.actor;
  if (!actor) return;
  const tok = actorToken(actor) ?? actorTokenDoc(actor, canvas?.scene)?.object ?? null;
  if (!tok) return ui.notifications.warn("На текущем этаже нет токена этого актёра.");
  const spd = Number(actor.system?.derived?.spd ?? actor.system?.stats?.spd?.total) || 6;
  this.setPop(null);
  if (typeof tok.planMovement !== "function") {
    return ui.notifications.info("Планировщик маршрута доступен в Foundry VTT v14.");
  }
  try {
    const plan = await tok.planMovement({ maxDistance: spd, preventDrop: false });
    if (plan?.id && typeof tok.document?.startMovement === "function") {
      await tok.document.startMovement(plan.id);
    }
  } catch (err) {
    console.warn("vedmak | planMovement", err);
  }
}
