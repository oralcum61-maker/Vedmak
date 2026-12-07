// Поток броска урона из карточки защиты: диалог параметров, защита от дубликатов, взрыв и разделяющиеся боеприпасы.

import { CRIT_LEVELS, COVER, locationGlyph, locationsForActor } from "../../config/combat.mjs";
import { ctOpt, NONLETHAL_CRIT_EXTRA } from "../../config/combat-techniques.mjs";
import { resolveActor } from "../../core/sockets.mjs";
import { postCard } from "../../core/cards.mjs";
import { bindDialog, commonFields } from "../../dice/dialog-ui.mjs";
import { renderTemplate, defaultMessageMode } from "../../util.mjs";
import { markDone, allowRepeat } from "../common.mjs";
import { wallCover } from "../cover.mjs";
import { getCombatHook } from "../combat-hooks.mjs";
import { computeDamage, damageText } from "./compute.mjs";

/** Защиты, по которым этот клиент прямо сейчас бросает урон: не даём автоматике и Shift-клику создать две карточки разом. */
const rollingDamage = new Set();

/** Есть ли уже карточка урона по этой карточке защиты (поиск по чату от конца до самой защиты). */
function priorDamage(message) {
  const msgs = game.messages.contents;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.id === message.id) break;
    if (m.flags.vedmak?.damage?.defenseMessageId === message.id) return true;
  }
  return false;
}

/** Урон из карточки защиты. */
export async function damageFromDefense(message, { skipDialog = false, messageMode, auto = false } = {}) {
  const def = message.flags.vedmak?.defense;
  if (!def?.canDamage) return null;
  const attacker = resolveActor(def.attack.attacker.tokenUuid) ?? resolveActor(def.attack.attacker.actorUuid);
  if (!attacker?.isOwner) return ui.notifications.warn("Бросить урон может атакующий или ведущий.");
  const target = resolveActor(def.defender.tokenUuid) ?? resolveActor(def.defender.actorUuid);
  if (!target) return ui.notifications.warn("Цель атаки не найдена.");
  // Один бросок урона на карточку защиты: повторный — только ведущим и с подтверждением
  const repeatText = `Урон по «${def.defender.name}» от этой атаки уже брошен.`;
  const prior = priorDamage(message);
  if (auto && (prior || rollingDamage.has(message.id))) return null;
  if (skipDialog && rollingDamage.has(message.id)) return null;
  if (prior && !(await allowRepeat(repeatText))) return null;

  const attack = def.attack;
  let cfg = {
    damageType: attack.weapon?.damageTypes?.[0] ?? "bludgeoning",
    location: def.fixedLocation || attack.aim || "",
    cover: "none", mod: 0, adrenaline: 0,
    nonLethalCritMode: attack.nonLethal && def.critLevel && ctOpt("nonLethalCrits") ? "knockout" : "",
    messageMode: messageMode ?? defaultMessageMode()
  };
  // Стена сцены между атакующим и целью — укрытие цели (в окне урона его можно поменять). И в ближнем бою:
  // удар через ограду, окно или пролом пробивает укрытие так же, как выстрел (стр. 155)
  {
    const wc = wallCover(attack.attacker.tokenUuid, def.defender.tokenUuid);
    if (wc) { cfg.cover = wc.key; cfg.coverAuto = true; }
  }
  if (!skipDialog) {
    cfg = await damageDialog(attack, target, cfg, attacker, def.critLevel);
    if (!cfg) return null;
    // Пока окно было открыто, урон могла бросить автоматика боя (или другой клиент) — спросить снова
    if (!prior && (priorDamage(message) || rollingDamage.has(message.id)) && !(await allowRepeat(repeatText))) return null;
  }
  if (rollingDamage.has(message.id)) return null;
  rollingDamage.add(message.id);
  try {
    // Адреналин (опционально, стр. 175): заранее заявленный в атаке + дополнительно в окне урона (+1d6, −10 Вын за кость)
    const preDeclared = Math.max(0, Number(attack.declaredAdrenaline ?? 0));
    const extraAdren = Math.max(0, Math.min(cfg.adrenaline ?? 0, attacker.system.adrenaline?.value ?? 0));
    let extraAdrenSta = 0;
    if (extraAdren) {
      const staBefore = Number(attacker.system.sta?.value ?? 0);
      const staCost = 10 * extraAdren;
      if ((attacker.system.sta?.max ?? 0) > 0 && staBefore < staCost) {
        ui.notifications.warn(`${attacker.name}: недостаточно Выносливости на адреналин (нужно ${staCost}, есть ${staBefore}).`);
        return null;
      }
      extraAdrenSta = Math.min(staBefore, staCost);
      await attacker.update({
        "system.adrenaline.value": attacker.system.adrenaline.value - extraAdren,
        "system.sta.value": Math.max(0, staBefore - staCost)
      });
    }
    const adrenaline = preDeclared + extraAdren;
    const result = await computeDamage({ attack, target, critLevel: def.critLevel, aimed: !!attack.aim && !def.fixedLocation, ...cfg, adrenaline, margin: Math.max(0, def.margin ?? 0) });
    // Расход одноразового яда с клинка выполняется при применении урона (apply.mjs), чтобы полный блок Квеном не тратил яд и работал Undo
    // Удар двимеритовым протезом: цели — касание двимерита (кнопка в карточке после применения)
    if (attack.weapon?.dimeritium) result.dimeritium = true;
    // Взрывной боеприпас: кнопка взрыва по всем в радиусе от цели (ammoExplode)
    const ammo = attack.weapon?.ammo ?? null;
    if (ammo?.explode) result.explode = { ...ammo.explode, name: ammo.name };
    const data = {
      kind: "damage",
      defenseMessageId: message.id,
      attacker: attack.attacker,
      target: def.defender,
      attackLabel: attack.label, img: attack.img,
      weaponId: attack.weapon?.id ?? null,
      extraAdren,
      extraAdrenSta,
      ...result,
      applied: false
    };
    const card = await postCard({
      template: "systems/vedmak/templates/chat/damage.hbs", data, actor: attacker,
      flags: { damage: data }, rolls: result.rolls, messageMode: cfg.messageMode
    });
    await markDone(message, card);
    // Разделяющийся боеприпас: за каждый пункт свыше защиты (не больше split) — ещё попадание полным уроном
    // оружия в случайную часть тела; каждое — своей карточкой со своей кнопкой «Применить»
    const extra = ammo?.split && !def.fixedLocation ? Math.min(ammo.split, Math.max(0, def.margin ?? 0)) : 0;
    for (let i = 1; i <= extra; i++) {
      const more = await computeDamage({ attack, target, critLevel: null, aimed: false, ...cfg, location: "", adrenaline: 0, margin: 0 });
      more.notes.unshift(`${ammo.name}: добавочное попадание ${i} из ${extra}.`);
      const moreData = { kind: "damage", defenseMessageId: message.id, attacker: attack.attacker, target: def.defender,
        attackLabel: attack.label, img: attack.img, ...more, applied: false };
      await postCard({ template: "systems/vedmak/templates/chat/damage.hbs", data: moreData, actor: attacker,
        flags: { damage: moreData }, rolls: more.rolls, messageMode: cfg.messageMode });
    }
    return card;
  } finally {
    rollingDamage.delete(message.id);
  }
}

/** Взрыв боеприпаса: урон без атаки по всем частям тела всем в радиусе от цели (и самой цели). */
export async function explodeAmmo(message) {
  const dmg = message.flags.vedmak?.damage;
  const ex = dmg?.explode;
  if (!ex) return;
  const attacker = resolveActor(dmg.attacker?.tokenUuid) ?? resolveActor(dmg.attacker?.actorUuid);
  if (!game.user.isGM && !attacker?.isOwner) return ui.notifications.warn("Взрыв применяет стрелок или ведущий.");
  const center = (() => { try { return fromUuidSync(dmg.target?.tokenUuid)?.object ?? null; } catch { return null; } })();
  const victims = center && canvas?.ready
    ? canvas.tokens.placeables.filter(t => t.actor && (game.user.isGM || !t.document.hidden)
      && Math.hypot(t.center.x - center.center.x, t.center.y - center.center.y)
      <= ex.radius * canvas.scene.grid.size / canvas.scene.grid.distance + Math.max(t.w, t.h) / 2).map(t => t.actor)
    : [resolveActor(dmg.target?.actorUuid)].filter(Boolean);
  const manualDamage = getCombatHook("manualDamage");
  if (!manualDamage) return null;
  return manualDamage(victims, { formula: ex.formula, reason: `${ex.name}: взрыв`, damageType: "elemental", where: "all" });
}

async function damageDialog(attack, target, cfg, attacker, critLevel = null) {
  const table = locationsForActor(target);
  const types = (attack.weapon?.damageTypes ?? ["bludgeoning"])
    .map(k => ({ key: k, label: CONFIG.VEDMAK.DAMAGE_TYPES[k]?.label ?? k, selected: k === cfg.damageType }));
  const formula = damageText(attack);
  const nlCritChoice = !!(attack.nonLethal && critLevel && ctOpt("nonLethalCrits"));
  const nlExtra = nlCritChoice ? (CRIT_LEVELS[critLevel]?.bonus ?? 0) + (NONLETHAL_CRIT_EXTRA[critLevel] ?? 0) : 0;
  const content = await renderTemplate("systems/vedmak/templates/dialog/damage.hbs", {
    attack, target, cfg, nlCritChoice, nlExtra,
    head: {
      title: target.name, img: attack.img, noBase: true,
      subtitle: `${attack.label} · ${attack.typeLabel} · урон ${formula}${attack.nonLethal ? " (несмертельный)" : ""}`
    },
    damageTypes: types, manyTypes: types.length > 1, singleType: types[0]?.key ?? "bludgeoning",
    locations: [{ key: "", label: "Броском", note: "d10", selected: !cfg.location, glyph: locationGlyph("") }].concat(
      Object.entries(table).map(([key, l]) => ({ key, label: l.label, note: l.mult === 0.5 ? "×½" : `×${l.mult}`, selected: key === cfg.location,
        glyph: locationGlyph(key, l) }))
    ),
    covers: Object.entries(COVER).map(([key, c]) => ({ key, label: c.label, sp: c.sp, selected: key === cfg.cover })),
    coverNote: cfg.coverAuto ? `${COVER[cfg.cover]?.label ?? ""} · стена между атакующим и целью` : COVER[cfg.cover]?.label ?? "",
    adrenalineMax: game.settings.get("vedmak", "adrenaline") && attacker.type === "character" ? (attacker.system.adrenaline?.value ?? 0) : 0,
    adrenalineDeclared: Number(attack.declaredAdrenaline ?? 0) || 0,
    adrenalineSta: attacker.system.sta?.value ?? 0,
    total: { noRoll: true, damage: `${formula}${attack.declaredAdrenaline ? ` + ${attack.declaredAdrenaline}d6` : ""}`, hint: "Броня и укрытие вычитаются после броска" },
    ...commonFields()
  });
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `Урон: ${target.name}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "damage-dialog"],
    position: { width: 520 },
    content,
    render: (event, dialog) => bindDialog(dialog, {
      extra: form => {
        const note = dialog.element.querySelector("[data-cover-note]");
        const cover = form.elements.cover?.value;
        if (note) note.textContent = `· ${COVER[cover]?.label ?? ""}${cfg.coverAuto && cover === cfg.cover ? " · стена между атакующим и целью" : ""}`;
        const out = dialog.element.querySelector("[data-total-damage]");
        if (!out) return;
        const add = Number(form.elements.mod?.value) || 0;
        const dice = (Number(attack.declaredAdrenaline) || 0) + (Number(form.elements.adrenaline?.value) || 0);
        const extraDice = Number(form.elements.adrenaline?.value) || 0;
        const adrenHint = dialog.element.querySelector("[data-adren-cost]");
        if (adrenHint) {
          const staCost = extraDice * 10;
          const staNow = attacker.system.sta?.value ?? 0;
          adrenHint.textContent = extraDice ? `−${staCost} Вын${staCost > staNow ? " (не хватает!)" : ""}` : `есть ${attacker.system.adrenaline?.value ?? 0}, −10 Вын/кость`;
          adrenHint.classList.toggle("warn", staCost > staNow);
        }
        out.textContent = `${formula}${dice ? ` + ${dice}d6` : ""}${add ? ` ${add > 0 ? "+" : "−"} ${Math.abs(add)}` : ""}`;
      }
    }),
    buttons: [{
      action: "roll", label: "Бросить урон", default: true,
      callback: (event, button) => {
        const f = button.form.elements;
        return {
          damageType: f.damageType.value, location: f.location.value, cover: f.cover.value,
          mod: Number(f.mod.value) || 0, adrenaline: Number(f.adrenaline?.value) || 0,
          nonLethalCritMode: f.nonLethalCritMode?.value || cfg.nonLethalCritMode || "",
          messageMode: f.messageMode?.value || "public"
        };
      }
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return result === "cancel" ? null : result;
}
