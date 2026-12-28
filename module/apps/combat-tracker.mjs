// Оформление трекера боя Foundry (#combat) в стиле «Гравюра»: кованые плашки участников,
// микро-шкалы ПЗ/Вын (только для ведущего и владельцев/наблюдателей), метки ранения, щита, защит, реакций и адреналина.

import { esc, setting, worldSetting, ringHtml } from "../util.mjs";
import { ctEnabled, ctOpt } from "../config/combat-techniques.mjs";
import { asGM, broadcast, notifyUser, registerGMHandler, resolveActor } from "../core/sockets.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import {
  isReadyWeapon, postCard, proxyMessageMode, defaultMessageMode, markDone,
  displayActorName, toggleActorHiddenName, actorTokenDoc, armWoundParts, fallbackDefender
} from "../combat/common.mjs";
import { isWeaponUnloaded, describeSource } from "../combat/attack.mjs";
import { usesArm } from "../combat/attack/common.mjs";
import { RESIST_KEYS } from "../config/combat.mjs";
import { SKILLS } from "../config/skills.mjs";
import { STATUS_EFFECTS, statusRollMods } from "../combat/statuses.mjs";
import { performCheck } from "../dice/check.mjs";
import { defend, bestDefense } from "../combat/defense.mjs";
import { computeDamage } from "../combat/damage.mjs";
import { maintainedSpells } from "../magic/cast.mjs";
import { tokenLevelId, switchToDocument, waitCanvasReady, documentCenterXY } from "../core/levels.mjs";

let rerenderTimer = null;
const expandedStatblocks = new Set();
const QUICK_STATUSES = ["bleeding", "poisoned", "staggered", "prone", "burning", "disoriented", "blind"];

/** Применить быструю правку ПЗ или Вын к актёру (только ГМ). */
async function adjustVital(actor, field, delta) {
  if (!game.user?.isGM || !actor || !delta) return;
  const cur = Number(actor.system?.[field]?.value ?? 0);
  const max = Number(actor.system?.[field]?.max ?? 0);
  const next = field === "sta" ? Math.max(0, Math.min(max || 999, cur + delta)) : Math.min(max || 999, cur + delta);
  await actor.update({ [`system.${field}.value`]: next });
}

/** Пакетная панель правки всех выделенных токенов сцены (ПЗ, Вын, статусы, скрытость). */
export async function openBatchTokenDialog() {
  if (!game.user?.isGM) return ui.notifications.warn("Пакетная правка токенов доступна только ведущему.");
  const tokens = canvas?.tokens?.controlled ?? [];
  if (!tokens.length) return ui.notifications.warn("Выделите один или несколько токенов на сцене.");
  const statusOpts = STATUS_EFFECTS
    .filter(s => s.id && s.name)
    .map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`)
    .join("");
  const names = tokens.slice(0, 6).map(t => esc(t.name)).join(", ") + (tokens.length > 6 ? ` и ещё ${tokens.length - 6}` : "");
  const res = await foundry.applications.api.DialogV2.wait({
    window: { title: `Массовая правка токенов (${tokens.length})`, icon: "fa-solid fa-users-gear" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 440 },
    content: `<div class="vedmak-roll-dialog">
      <p class="hint" style="margin:0 0 8px"><b>Выделено (${tokens.length}):</b> ${names}</p>
      <div class="form-group"><label>Изменить ПЗ (±число)</label><input type="number" name="hpDelta" value="0" step="1"></div>
      <div class="form-group"><label>Изменить Вын (±число)</label><input type="number" name="staDelta" value="0" step="1"></div>
      <div class="form-group"><label>Статус</label>
        <select name="statusId"><option value="">— не менять —</option>${statusOpts}</select>
      </div>
      <div class="form-group"><label>Действие со статусом</label>
        <select name="statusMode"><option value="add">Наложить</option><option value="remove">Снять</option></select>
      </div>
      <label class="plate"><input type="checkbox" name="toggleHidden"><span class="plate-text">Переключить скрытость токенов</span></label>
    </div>`,
    buttons: [
      {
        action: "apply", label: "Применить ко всем", default: true,
        callback: (_e, btn) => {
          const f = btn.form.elements;
          return {
            hpDelta: Math.trunc(Number(f.hpDelta?.value) || 0),
            staDelta: Math.trunc(Number(f.staDelta?.value) || 0),
            statusId: String(f.statusId?.value || ""),
            statusMode: String(f.statusMode?.value || "add"),
            toggleHidden: !!f.toggleHidden?.checked
          };
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!res || res === "cancel") return null;
  const worldActorUpdates = [];
  const synthTasks = [];
  const statusTasks = [];
  const tokenUpdates = [];
  const actorsSeen = new Set();
  for (const t of tokens) {
    const a = t.actor;
    if (a && !actorsSeen.has(a.uuid)) {
      actorsSeen.add(a.uuid);
      const patch = {};
      if (res.hpDelta) {
        const cur = Number(a.system?.hp?.value ?? 0);
        const max = Number(a.system?.hp?.max ?? 0);
        patch["system.hp.value"] = Math.min(max || 999, cur + res.hpDelta);
      }
      if (res.staDelta) {
        const cur = Number(a.system?.sta?.value ?? 0);
        const max = Number(a.system?.sta?.max ?? 0);
        patch["system.sta.value"] = Math.max(0, Math.min(max || 999, cur + res.staDelta));
      }
      if (Object.keys(patch).length) {
        if (!a.isToken) worldActorUpdates.push({ _id: a.id, ...patch });
        else synthTasks.push(a.update(patch));
      }
      if (res.statusId) statusTasks.push(a.toggleStatusEffect(res.statusId, { active: res.statusMode === "add" }));
    }
    if (res.toggleHidden) tokenUpdates.push({ _id: t.document.id, hidden: !t.document.hidden });
  }
  const jobs = [...synthTasks, ...statusTasks];
  if (worldActorUpdates.length) jobs.push(Actor.implementation.updateDocuments(worldActorUpdates));
  if (tokenUpdates.length && canvas?.scene) jobs.push(canvas.scene.updateEmbeddedDocuments("Token", tokenUpdates));
  await Promise.all(jobs);
  ui.notifications.info(`Применено к токенам: ${tokens.length}.`);
  return tokens.length;
}

/** Сгруппировать инициативу одинаковых врагов в бою (например, «Утопец (1)..(4)» ходят подряд). */
export async function groupMookInitiatives(combat = game.combat) {
  if (!game.user?.isGM) return ui.notifications.warn("Группировка инициативы доступна только ведущему.");
  if (!combat?.combatants?.size) return ui.notifications.warn("Нет активного боя.");
  const normBase = s => String(s ?? "").replace(/\s*(?:\(\d+\)|#\d+|\d+)$/, "").trim().toLowerCase();
  const buckets = new Map();
  for (const c of combat.combatants) {
    if (c.isDefeated || c.actor?.type !== "monster" || c.actor?.hasPlayerOwner) continue;
    if (!Number.isFinite(c.initiative)) continue;
    const key = normBase(c.name || c.actor.name);
    if (!key) continue;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(c);
  }
  const updates = [];
  let groups = 0;
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => (b.initiative ?? 0) - (a.initiative ?? 0));
    const leadInit = list[0].initiative;
    groups++;
    for (let i = 1; i < list.length; i++) {
      const targetInit = Number((leadInit - i * 0.01).toFixed(2));
      if (list[i].initiative !== targetInit) updates.push({ _id: list[i].id, initiative: targetInit });
    }
  }
  if (!updates.length) return ui.notifications.info("Нет однотипных врагов с разрозненной инициативой.");
  await combat.updateEmbeddedDocuments("Combatant", updates, { turnEvents: false });
  ui.notifications.info(`Сгруппировано отрядов врагов: ${groups} (обновлено бойцов: ${updates.length}).`);
  return groups;
}

/** Атака сворой (бонус за численность) или пакетный залп группы врагов одной карточкой. */
export async function openSwarmAttackDialog() {
  if (!game.user?.isGM) return ui.notifications.warn("Атака сворой доступна только ведущему.");
  const controlled = (canvas?.tokens?.controlled ?? []).filter(t => t.actor && (t.actor.type === "monster" || t.actor.type === "character"));
  let attackers = controlled.map(t => ({ actor: t.actor, token: t.document, name: t.name }));
  if (attackers.length < 2 && game.combat?.combatants?.size) {
    attackers = [...game.combat.combatants]
      .filter(c => !c.isDefeated && c.actor?.type === "monster" && !c.actor.hasPlayerOwner)
      .map(c => ({ actor: c.actor, token: c.token, name: c.name }));
  }
  if (attackers.length < 2) {
    return ui.notifications.warn("Выделите на сцене минимум 2 токена атакующих (или начните бой с 2+ врагами).");
  }

  const targetedTok = [...(game.user.targets ?? [])][0] ?? null;
  const candidateTargets = [];
  const pushCand = (tokenDoc, actor, rawName) => {
    if (!actor) return;
    const tokenUuid = tokenDoc?.uuid ?? null;
    if (candidateTargets.some(x => x.actorUuid === actor.uuid && (!tokenUuid || x.tokenUuid === tokenUuid))) return;
    candidateTargets.push({
      tokenUuid,
      actorUuid: actor.uuid,
      name: rawName || actor.name,
      publicName: displayActorName(actor, { forGM: false, token: tokenDoc }),
      img: tokenDoc?.texture?.src ?? actor.img ?? ""
    });
  };
  if (targetedTok?.actor) pushCand(targetedTok.document, targetedTok.actor, targetedTok.name);
  for (const c of game.combat?.combatants ?? []) {
    if (c.isDefeated || !c.actor) continue;
    pushCand(c.token, c.actor, c.name);
  }
  if (!candidateTargets.length) {
    for (const t of canvas?.tokens?.placeables ?? []) {
      if (!t.actor || attackers.some(a => a.token?.id === t.id)) continue;
      pushCand(t.document, t.actor, t.name);
    }
  }
  const tOpts = candidateTargets.map((t, i) => `<option value="${i}">${esc(t.name)}</option>`).join("");
  const gangBonus = Math.min(5, attackers.length - 1);

  const cfg = await foundry.applications.api.DialogV2.wait({
    window: { title: `Атака сворой / Залп (${attackers.length} врагов)`, icon: "fa-solid fa-users-rays" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 460 },
    content: `<div class="vedmak-roll-dialog">
      <p class="hint" style="margin:0 0 8px"><b>Атакующие (${attackers.length}):</b> ${attackers.slice(0, 6).map(a => esc(a.name)).join(", ")}${attackers.length > 6 ? ` и ещё ${attackers.length - 6}` : ""}</p>
      <div class="form-group"><label>Цель</label>
        <select name="targetIdx">${tOpts || `<option value="-1">— без цели —</option>`}</select>
      </div>
      <div class="form-group"><label>Режим</label>
        <select name="mode">
          <option value="gang">Натиск сворой (1 бросок лидера с бонусом +${gangBonus} за численность)</option>
          <option value="volley">Пакетный залп (бросок каждого из ${attackers.length} врагов одной сводной карточкой)</option>
        </select>
      </div>
      <div class="form-group"><label>Доп. поправка к атаке (±)</label><input type="number" name="mod" value="0" step="1"></div>
    </div>`,
    buttons: [
      {
        action: "go", label: "Атаковать", default: true,
        callback: (_e, btn) => {
          const f = btn.form.elements;
          return {
            targetIdx: Number(f.targetIdx?.value ?? -1),
            mode: String(f.mode?.value || "gang"),
            mod: Math.trunc(Number(f.mod?.value) || 0)
          };
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!cfg || cfg === "cancel") return null;

  const pickedTarget = cfg.targetIdx >= 0 ? candidateTargets[cfg.targetIdx] : null;
  const pickWeapon = a => (a.itemTypes?.weapon ?? []).find(w => isReadyWeapon(a, w) && !isWeaponUnloaded(w))
    ?? (a.itemTypes?.weapon ?? []).find(w => isReadyWeapon(a, w))
    ?? (a.itemTypes?.weapon ?? [])[0] ?? null;

  if (cfg.mode === "gang") {
    const leader = attackers[0];
    const w = pickWeapon(leader.actor);
    const source = w ? { kind: "weapon", itemId: w.id } : { kind: "unarmed" };
    const targets = pickedTarget ? [{
      tokenUuid: pickedTarget.tokenUuid,
      actorUuid: pickedTarget.actorUuid,
      name: pickedTarget.publicName || pickedTarget.name,
      img: pickedTarget.img || resolveActor(pickedTarget.tokenUuid ?? pickedTarget.actorUuid)?.img || ""
    }] : [];
    return game.vedmak?.attack?.(leader.actor, source, {
      skipDialog: true,
      mod: gangBonus + cfg.mod,
      targets,
      extraNotes: [`Натиск сворой (${attackers.length} врагов): +${gangBonus} к атаке за превосходство числом`]
    });
  }

  // Пакетный залп: взрывающийся 1d10 Ведьмака и реальная база навыка (ранения, криты, статусы, точность)
  const rows = [];
  const allRolls = [];
  for (const att of attackers) {
    const w = pickWeapon(att.actor);
    const src = describeSource(att.actor, w ? { kind: "weapon", itemId: w.id } : { kind: "unarmed" });
    const typeKey = src?.defaultType ?? "single";
    const typeCfg = src?.types?.[typeKey] ?? {};
    const skKey = typeCfg.skill ?? src?.skill ?? "melee";
    const skill = att.actor.system?.skills?.[skKey];
    const stKey = SKILLS[skKey]?.stat ?? "ref";
    const stat = att.actor.system?.stats?.[stKey];
    const parts = [];
    if (stat && skill) {
      parts.push({ label: stat.label, value: stat.effective ?? 0, always: true });
      parts.push({ label: skill.label, value: skill.total ?? 0, always: true });
      const sum = (stat.effective ?? 0) + (skill.total ?? 0) + (skill.penalty ?? 0);
      if (skill.penalty) parts.push({ label: "Ранения и СД", value: skill.penalty });
      if (Number.isFinite(skill.base) && skill.base !== Math.max(0, sum)) {
        parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
      }
    } else {
      const fallbackBase = Number(skill?.base ?? ((stat?.effective ?? 5) + (skill?.total ?? 0)));
      parts.push({ label: SKILLS[skKey]?.label ?? "Атака", value: fallbackBase, always: true });
    }
    const acc = Number(src?.accuracy ?? w?.system?.accuracy ?? 0);
    if (acc && !typeCfg.skill) parts.push({ label: "Точность", value: acc });
    if (att.actor.system?.fx?.accuracy && !typeCfg.skill) {
      parts.push({ label: "Эликсир: точность", value: att.actor.system.fx.accuracy });
    }
    parts.push(...statusRollMods(att.actor, "attack"));
    if (src && usesArm(src, typeKey)) parts.push(...armWoundParts(att.actor));
    if (att.actor.statuses?.has("flying") && att.actor.system?.derived?.crit?.flight) {
      parts.push({ label: "Ранение крыла (в полёте)", value: att.actor.system.derived.crit.flight });
    }
    if (cfg.mod) parts.push({ label: "Модификатор", value: cfg.mod });

    const roll = await performCheck({ actor: att.actor, title: src?.label || w?.name || "Удар", parts, toChat: false });
    if (roll.rolls?.length) allRolls.push(...roll.rolls);

    const isUnarmed = !w;
    let dmgFormula = isUnarmed
      ? (src?.weapon?.punch || "1d6")
      : (src?.weapon?.damage || w?.system?.damage || "1d6");
    const dmgBonus = Number(att.actor.system?.derived?.damageBonus ?? 0);
    if (!isUnarmed && dmgFormula && dmgBonus && !src?.weapon?.ram) {
      dmgFormula = `${dmgFormula} ${dmgBonus > 0 ? "+" : "-"} ${Math.abs(dmgBonus)}`;
    }
    const publicName = displayActorName(att.actor, { forGM: false, token: att.token });
    const tokUuid = att.token?.uuid ?? att.actor.token?.uuid ?? actorTokenDoc(att.actor)?.uuid ?? null;
    rows.push({
      name: publicName,
      weapon: src?.label || w?.name || "Удар",
      img: src?.img || w?.img || att.actor.img || "",
      dmgFormula,
      base: roll.base,
      die: roll.natural,
      dice: roll.dice,
      fumbleDice: roll.fumbleDice,
      total: roll.total,
      crit: roll.crit,
      fumble: roll.fumble,
      critValue: roll.critValue,
      fumbleValue: roll.fumbleValue,
      skill: skKey,
      attackType: typeKey,
      isRanged: Boolean(src?.isRanged),
      nonLethal: Boolean(src?.weapon?.nonLethal),
      weaponData: src?.weapon ? foundry.utils.deepClone(src.weapon) : {
        name: w?.name || "Удар",
        damage: dmgFormula,
        damageTypes: ["bludgeoning"],
        effects: [],
        silverDamage: "",
        unarmed: isUnarmed
      },
      actorUuid: att.actor.uuid,
      tokenUuid: tokUuid,
      itemId: w?.id ?? "",
      hasPlayerOwner: Boolean(att.actor.hasPlayerOwner)
    });
  }
  rows.sort((a, b) => (Number(a.fumble) - Number(b.fumble)) || (b.total - a.total));
  const bestRow = rows.find(r => !r.fumble) ?? rows[0];
  const targetLabel = pickedTarget ? (pickedTarget.publicName || pickedTarget.name) : "";
  const content = `<div class="vedmak-card vd-swarm-card">
    <header class="card-head">
      <span class="card-glyph"><i class="fa-solid fa-users-rays"></i></span>
      <div class="card-ident">
        <span class="card-name">Залп группы (${rows.length})</span>
        <span class="card-sub">${targetLabel ? `Цель: ${esc(targetLabel)}` : "Без цели"}${cfg.mod ? ` · поправка ${cfg.mod > 0 ? `+${cfg.mod}` : cfg.mod}` : ""}</span>
      </div>
      <div class="card-value">${ringHtml(bestRow?.dice)}<b>${bestRow?.total ?? 0}</b><span class="cap">макс</span></div>
    </header>
    <div class="card-body">
      <div class="vd-swarm-rows">
        ${rows.map((r, idx) => {
          const diceNote = r.fumble
            ? `База ${r.base} − провал (${(r.fumbleDice ?? []).join("+") || r.fumbleValue}) = ${r.total}`
            : `База ${r.base} + d10 (${(r.dice ?? [r.die]).join("+")}) = ${r.total}`;
          const dmgCls = r.hasPlayerOwner ? "" : " vd-gm-only";
          const acts = r.fumble
            ? `<span class="vd-sw-fumble-tag" data-tooltip="Критический провал (1 на d10)">Провал</span>`
            : `<span class="vd-swarm-acts">
                <button type="button" class="vd-sw-btn" data-vedmak="swarmDefend" data-row="${idx}" data-effect-id="sw-def-${idx}" data-tooltip="Защититься от этой атаки (итог ${r.total}; Shift — автозащита)"><i class="fa-solid fa-shield-halved"></i> Защита</button>
                <button type="button" class="vd-sw-btn vd-sw-dmg${dmgCls}" data-vedmak="swarmDamage" data-row="${idx}" data-effect-id="sw-dmg-${idx}" data-tooltip="Бросить урон (${esc(r.dmgFormula)}) по цели"><i class="fa-solid fa-bolt"></i> Урон</button>
              </span>`;
          return `<div class="vd-swarm-row${r.crit ? " crit" : r.fumble ? " fumble" : ""}">
            <span class="vd-sw-who"><b>${esc(r.name)}</b> <small>${esc(r.weapon)} (${esc(r.dmgFormula)})</small></span>
            <span class="vd-sw-right">
              <span class="vd-sw-tot" data-tooltip="${esc(diceNote)}">${r.crit ? '<i class="fa-solid fa-star" aria-hidden="true"></i> ' : r.fumble ? '<i class="fa-solid fa-xmark" aria-hidden="true"></i> ' : ""}<b>${r.total}</b></span>
              ${acts}
            </span>
          </div>`;
        }).join("")}
      </div>
    </div>
  </div>`;
  return ChatMessage.create({
    speaker: { alias: "Залп группы" },
    content,
    rolls: allRolls,
    flags: {
      vedmak: {
        swarmVolley: {
          target: pickedTarget ? {
            tokenUuid: pickedTarget.tokenUuid,
            actorUuid: pickedTarget.actorUuid,
            name: targetLabel,
            img: pickedTarget.img || ""
          } : null,
          count: rows.length,
          max: bestRow?.total ?? 0,
          rows
        }
      }
    }
  });
}

/** Собрать структуру атаки (формат combat/defense.mjs & damage/compute.mjs) по строке залпа. */
function buildSwarmRowAttack(row, volley, attackerActor = null) {
  const actor = attackerActor ?? resolveActor(row.tokenUuid) ?? resolveActor(row.actorUuid);
  const w = actor && row.itemId ? actor.items?.get(row.itemId) : null;
  const liveSrc = actor ? describeSource(actor, w ? { kind: "weapon", itemId: w.id } : { kind: "unarmed" }) : null;
  const weapon = liveSrc?.weapon
    ? foundry.utils.deepClone(liveSrc.weapon)
    : foundry.utils.deepClone(row.weaponData ?? {
      name: row.weapon || "Удар",
      damage: row.dmgFormula || "1d6",
      damageTypes: ["bludgeoning"],
      effects: [],
      silverDamage: "",
      unarmed: !row.itemId
    });
  return {
    kind: "attack",
    attacker: {
      actorUuid: row.actorUuid ?? actor?.uuid ?? null,
      tokenUuid: row.tokenUuid ?? actor?.token?.uuid ?? null,
      name: row.name || actor?.name || "Противник"
    },
    source: { kind: row.itemId ? "weapon" : "unarmed", itemId: row.itemId || null },
    label: row.weapon || liveSrc?.label || "Удар",
    img: row.img || liveSrc?.img || actor?.img || "",
    weapon,
    skill: row.skill || liveSrc?.skill || "melee",
    attackType: row.attackType || "single",
    typeLabel: "Залп группы",
    aim: "",
    aimLabel: "",
    band: "",
    bandLabel: "",
    isRanged: Boolean(row.isRanged ?? liveSrc?.isRanged),
    damageFormula: row.dmgFormula || weapon.damage || "1d6",
    damageMult: 1,
    damageMod: 0,
    chargeFormula: "",
    nonLethal: Boolean(row.nonLethal ?? weapon.nonLethal),
    noDamage: false,
    ignoreArmor: false,
    fixedLocation: "",
    hitText: "",
    hitStatus: "",
    hitStatus2: "",
    hitRemoveStatuses: [],
    hitStatusRounds: 0,
    roll: {
      total: Number(row.total) || 0,
      base: Number(row.base) || 0,
      natural: Number(row.die) || 0,
      dice: Array.isArray(row.dice) ? row.dice : [Number(row.die) || 0],
      fumbleDice: Array.isArray(row.fumbleDice) ? row.fumbleDice : [],
      crit: Boolean(row.crit),
      fumble: Boolean(row.fumble),
      critValue: Number(row.critValue) || 0,
      fumbleValue: Number(row.fumbleValue) || 0
    },
    targets: volley?.target ? [volley.target] : [],
    notes: ["Залп группы"],
    config: { messageMode: defaultMessageMode() }
  };
}

/** Кнопка «Защита» на строке карточки «Залп группы». */
export async function handleSwarmDefend(message, button, event) {
  const volley = message?.flags?.vedmak?.swarmVolley;
  const rowIdx = Number(button?.dataset?.row);
  const row = Number.isInteger(rowIdx) ? volley?.rows?.[rowIdx] : null;
  if (!row) return ui.notifications.warn("Строка залпа не найдена.");
  const target = (volley.target?.tokenUuid || volley.target?.actorUuid) ? volley.target : fallbackDefender();
  const defenderActor = resolveActor(target?.tokenUuid) ?? resolveActor(target?.actorUuid);
  if (!defenderActor) return ui.notifications.warn("Выделите токен защищающегося.");
  const attack = buildSwarmRowAttack(row, volley);
  const pseudoMsg = {
    id: `${message.id}:sw:${rowIdx}`,
    isOwner: true,
    flags: { vedmak: { attack } },
    update: async () => {}
  };
  const initDef = bestDefense(defenderActor, attack);
  const card = await defend(pseudoMsg, target, initDef, { skipDialog: Boolean(event?.shiftKey) });
  if (card) await markDone(message, card);
  return card;
}

/** Кнопка «Урон» на строке карточки «Залп группы» (бросок урона оружия по цели). */
export async function handleSwarmDamage(message, button) {
  const volley = message?.flags?.vedmak?.swarmVolley;
  const rowIdx = Number(button?.dataset?.row);
  const row = Number.isInteger(rowIdx) ? volley?.rows?.[rowIdx] : null;
  if (!row) return ui.notifications.warn("Строка залпа не найдена.");
  const attacker = resolveActor(row.tokenUuid) ?? resolveActor(row.actorUuid);
  if (!game.user?.isGM && !attacker?.isOwner) {
    return ui.notifications.warn("Бросить урон может атакующий или ведущий.");
  }
  const targetRef = (volley.target?.tokenUuid || volley.target?.actorUuid)
    ? volley.target
    : (() => {
      const t = [...(game.user.targets ?? [])][0]
        ?? canvas?.tokens?.controlled?.find(tok => tok.actor && tok.actor.uuid !== attacker?.uuid);
      if (!t?.actor) return null;
      return {
        tokenUuid: t.document.uuid,
        actorUuid: t.actor.uuid,
        name: displayActorName(t.actor, { forGM: false, token: t.document }),
        img: t.actor.img ?? ""
      };
    })();
  const target = resolveActor(targetRef?.tokenUuid) ?? resolveActor(targetRef?.actorUuid);
  if (!target) return ui.notifications.warn("Цель урона не найдена (нацельтесь на токен цели).");

  const attack = buildSwarmRowAttack(row, volley, attacker);
  const damageType = attack.weapon?.damageTypes?.[0] ?? "bludgeoning";
  const result = await computeDamage({
    attack, target, critLevel: null, aimed: false, damageType,
    location: "", cover: "none", mod: 0, adrenaline: 0, margin: 0
  });
  const defenderRef = {
    tokenUuid: targetRef?.tokenUuid ?? target.token?.uuid ?? null,
    actorUuid: target.uuid,
    name: displayActorName(target, { forGM: false, token: target.token }),
    img: targetRef?.img ?? target.img ?? ""
  };
  const data = {
    kind: "damage",
    defenseMessageId: null,
    swarmMessageId: message.id,
    swarmRow: rowIdx,
    attacker: attack.attacker,
    target: defenderRef,
    attackLabel: attack.label,
    img: attack.img,
    weaponId: attack.weapon?.id ?? null,
    ...result,
    applied: false
  };
  const card = await postCard({
    template: "systems/vedmak/templates/chat/damage.hbs",
    data,
    actor: attacker ?? null,
    flags: { damage: data },
    rolls: result.rolls ?? [],
    messageMode: proxyMessageMode(attacker, defaultMessageMode())
  });
  if (card) await markDone(message, card);
  return card;
}

let swarmChatActionsRegistered = false;

/** Зарегистрировать интерактивные кнопки «Защита» и «Урон» для карточки «Залп группы». */
export function registerSwarmChatActions() {
  if (swarmChatActionsRegistered) return;
  swarmChatActionsRegistered = true;
  registerChatAction("swarmDefend", handleSwarmDefend);
  registerChatAction("swarmDamage", handleSwarmDamage);
}

/** Короткий срок активного эффекта (для подсказки в трекере боя). */
function shortEffectTimer(effect, combat) {
  const f = effect.flags?.vedmak ?? {};
  if (f.maintain || f.maintainOptional || f.spellBuff?.maintain || f.spellLink?.maintain) return "поддерж.";
  const rounds = Number(f.timed?.rounds) > 0 ? Number(f.timed.rounds) : (Number(f.statusRounds) > 0 ? Number(f.statusRounds) : 0);
  if (rounds > 0) return `${rounds} р.`;
  if (f.zoneAura) {
    const z = canvas?.scene?.regions?.get(f.zoneAura)?.flags?.vedmak?.zone;
    if (z?.maintain) return "поддерж.";
    if (z?.until && combat) {
      const left = Math.max(0, z.until - combat.round);
      if (left > 0) return `${left} р.`;
    }
  }
  const raw = Number.isFinite(effect.duration?.secondsRemaining)
    ? effect.duration.secondsRemaining
    : (effect.isTemporary ? effect.updateDuration?.().remaining : null);
  if (Number.isFinite(raw) && raw > 0) {
    if (raw < 60) return `${Math.max(1, Math.ceil(raw / (CONFIG.time.roundTime || 3)))} р.`;
    const mins = Math.ceil(raw / 60);
    if (mins < 60) return `${mins} мин.`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return mins % 60 ? `${hrs} ч ${mins % 60} м` : `${hrs} ч`;
    return `${Math.ceil(hrs / 24)} дн.`;
  }
  return "";
}

/** Собрать активные временные баффы, эликсиры, масла и яды на клинке актёра. */
function collectCombatantBuffs(actor, combat) {
  const list = [];
  const seen = new Set();
  const pushEff = e => {
    if (!e || seen.has(e.id) || !e.active || e.disabled || e.duration?.expired) return;
    seen.add(e.id);
    const f = e.flags?.vedmak ?? {};
    if (f.maintain) return;
    const isTracked = Boolean(
      f.alchemy || f.spellBuff || f.spellLink || f.magicalGiftEffect || f.maintainOptional
      || f.zoneAura || f.trueForm || f.bearForm || f.snailSlime || f.disinfected || f.leshenPenalty
      || f.timed?.rounds > 0 || f.timed?.key || f.statusRounds > 0 || e.isTemporary
    );
    if (!isTracked) return;
    const label = String(e.name ?? "").replace(/^(?:Поддержание|Продление):\s*/, "").trim() || "Эффект";
    list.push({ label, timer: shortEffectTimer(e, combat) });
  };
  for (const e of actor.effects ?? []) pushEff(e);
  for (const e of actor.appliedEffects ?? []) pushEff(e);
  const now = game.time?.worldTime ?? 0;
  for (const w of actor.itemTypes?.weapon ?? []) {
    const oil = w.system?.activeOil;
    if (oil?.name) {
      const mins = oil.until > now ? `${Math.max(1, Math.ceil((oil.until - now) / 60))} мин.` : "";
      list.push({ label: `${oil.name} (${w.name})`, timer: mins });
    }
    const coat = w.flags?.vedmak?.coat;
    if (coat?.name && (coat.once || !(coat.until > 0 && coat.until <= now))) {
      const timer = coat.once
        ? "до удара"
        : (typeof coat.roundsLeft === "number" && coat.roundsLeft > 0
          ? `${coat.roundsLeft} р.`
          : (coat.until > now ? `${Math.max(1, Math.ceil((coat.until - now) / 60))} мин.` : ""));
      list.push({ label: `${coat.name} (${w.name})`, timer });
    }
  }
  return list;
}

/** Найти следующего живого бойца после текущего хода в очереди инициативы. */
function findNextCombatant(combat) {
  const turns = combat?.turns ?? [];
  if (!combat?.started || turns.length < 2) return null;
  const curIdx = combat.turn ?? 0;
  for (let off = 1; off < turns.length; off++) {
    const c = turns[(curIdx + off) % turns.length];
    if (c && !c.isDefeated && c.id !== combat.combatant?.id) return c;
  }
  return null;
}

/** Отправить тихое уведомление игрокам-владельцам бойца (следующий ход или напоминание). */
function notifyCombatantOwners(combatant, { nudge = false } = {}) {
  const actor = combatant?.actor;
  if (!actor || combatant.hidden || combatant.token?.hidden) return false;
  const curOwners = new Set(
    game.users.filter(u => !u.isGM && combatant !== game.combat?.combatant && game.combat?.combatant?.actor?.testUserPermission(u, "OWNER")).map(u => u.id)
  );
  const targets = game.users
    .filter(u => u.active && !u.isGM && actor.testUserPermission(u, "OWNER") && (nudge || !curOwners.has(u.id)))
    .map(u => u.id);
  if (!targets.length) return false;
  broadcast("combatNextUp", { userIds: targets, name: combatant.name, nudge }, { recipients: targets });
  return true;
}

/** Построить HTML встроенного мини-статблока для строки трекера (только ГМ). */
function buildInlineStatblockHtml(actor, combatantId) {
  const sys = actor.system ?? {};
  const weapons = (actor.itemTypes?.weapon ?? []).filter(w => isReadyWeapon(actor, w)).slice(0, 5);
  const wHtml = weapons.length
    ? weapons.map(w => `<button type="button" class="vd-ct-sb-atk" data-vd-action="quickAttack" data-combatant-id="${esc(combatantId)}" data-item-id="${esc(w.id)}" data-tooltip="Атаковать: ${esc(w.name)} (${esc(w.system?.damage || "—")})"><i class="fa-solid fa-swords"></i> ${esc(w.name)} <small>${esc(w.system?.damage || "")}</small></button>`).join("")
    : `<span class="vd-ct-sb-dim">Нет готовых атак</span>`;
  const facts = [];
  if (actor.type === "monster") {
    facts.push(`Броня ${Number(sys.armor ?? 0)}`);
    if (sys.weakness === "silver") facts.push("Слабость: серебро");
    else if (sys.weakness === "meteorite") facts.push("Слабость: метеорит");
    const sus = (sys.susceptibilities ?? []).map(k => RESIST_KEYS[k] ?? k);
    if (sus.length) facts.push(`Уязв.: ${sus.slice(0, 3).join(", ")}`);
    const imm = (sys.immunities ?? []).map(k => RESIST_KEYS[k] ?? k);
    if (imm.length) facts.push(`Иммун.: ${imm.slice(0, 3).join(", ")}`);
  } else {
    const torsoSp = sys.derived?.armor?.torso?.sp ?? 0;
    facts.push(`Броня тул. ${torsoSp}`);
    facts.push(`Уклон. ${sys.skills?.dodge?.base ?? 0}`);
  }
  const stHtml = QUICK_STATUSES.map(id => {
    const def = STATUS_EFFECTS.find(s => s.id === id);
    const on = actor.statuses?.has(id);
    return `<button type="button" class="vd-ct-sb-st${on ? " on" : ""}" data-vd-action="toggleStatus" data-combatant-id="${esc(combatantId)}" data-status-id="${esc(id)}" data-tooltip="${esc(def?.name ?? id)}">${esc((def?.name ?? id).slice(0, 9))}</button>`;
  }).join("");
  return `<div class="vd-ct-statblock">
    <div class="vd-ct-sb-facts">${esc(facts.join(" · "))}</div>
    <div class="vd-ct-sb-atks">${wHtml}</div>
    <div class="vd-ct-sb-sts">${stHtml}</div>
  </div>`;
}

/** Обновить трекер боя, если изменился актор, участвующий в текущем бою. */
function scheduleTrackerRefresh(actor) {
  const combat = game.combat;
  if (!combat?.combatants?.size || !ui.combat?.rendered) return;
  const inFight = combat.combatants.some(c => c.actor?.uuid === actor?.uuid || c.actorId === actor?.id);
  if (!inFight) return;
  clearTimeout(rerenderTimer);
  rerenderTimer = setTimeout(() => {
    rerenderTimer = null;
    if (ui.combat?.rendered) ui.combat.render();
  }, 80);
}

/** Выполнить «Отложить ход» на клиенте ведущего: перенести активного бойца в конец текущего раунда. */
async function performHoldTurn(combat, combatant, userId = game.user?.id) {
  if (!combat?.started || !combatant || combatant.isDefeated) return false;
  if (combat.combatant?.id !== combatant.id) return false;

  const prevHeld = combatant.getFlag("vedmak", "heldFrom");
  const heldRound = combatant.getFlag("vedmak", "heldRound");
  if (heldRound === combat.round || prevHeld?.round === combat.round) {
    notifyUser(userId, `${combatant.name} уже откладывал ход в этом раунде.`, "warn");
    return false;
  }

  const turns = combat.turns ?? [];
  const curIdx = combat.turn ?? 0;
  const nextCombatant = turns.slice(curIdx + 1).find(c => !c.isDefeated && Number.isFinite(c.initiative));
  if (!nextCombatant) {
    notifyUser(userId, `${combatant.name} уже ходит последним в этом раунде.`, "info");
    return false;
  }

  const inits = turns.map(c => c.initiative).filter(Number.isFinite);
  const minInit = inits.length ? Math.min(...inits) : (Number(combatant.initiative) || 0);
  const heldInit = Number((minInit - 0.1).toFixed(2));
  const origInit = Number.isFinite(Number(prevHeld?.initiative)) ? Number(prevHeld.initiative) : combatant.initiative;
  const nextIsImmediate = turns[curIdx + 1]?.id === nextCombatant.id;

  const origText = Number.isFinite(origInit) ? String(origInit) : "—";
  await postCard({
    template: "systems/vedmak/templates/chat/turn.hbs",
    data: {
      title: "Ход отложен",
      name: combatant.name,
      img: combatant.img || combatant.actor?.img,
      round: combat.round,
      lines: [`${combatant.name} откладывает ход в конец раунда (инициатива ${origText} → ${heldInit}).`],
      buttons: []
    },
    actor: combatant.actor,
    flags: { holdTurn: { combatantId: combatant.id, round: combat.round, from: origInit, to: heldInit } },
    messageMode: proxyMessageMode(combatant.actor, defaultMessageMode())
  });

  // Если следующий живой боец стоит сразу за текущим, сдвиг инициативы ставит его в тот же индекс curIdx:
  // без { turnEvents: false } Foundry v14 сам вызовет #onEndTurn(A) → #onStartTurn(B) и combatTurnChange.
  // Если между ними есть поверженные бойцы (D1, D2), подавляем события при смене инициативы, а затем
  // переводим turn на nextIdx с vedmakPriorState = { round, turn: nextIdx, combatantId: A.id }:
  // в #triggerTurnEvents() это попадает в ветку combatantChanged && !roundOrTurnChanged, поэтому Foundry
  // чисто выполняет полный цикл #onEndTurn(A) → #onStartTurn(B) и не запускает события на поверженных D1/D2.
  await combat.updateEmbeddedDocuments("Combatant", [{
    _id: combatant.id,
    initiative: heldInit,
    "flags.vedmak.heldFrom": { initiative: origInit, round: combat.round },
    "flags.vedmak.heldRound": combat.round
  }], nextIsImmediate ? {} : { turnEvents: false });

  if (nextIsImmediate) {
    await combat._turnEventsPromise?.catch(() => {});
  }

  const nextIdx = combat.turns.findIndex(c => c.id === nextCombatant.id);
  if (nextIdx >= 0) {
    if (!nextIsImmediate) {
      const priorState = {
        round: combat.round,
        turn: nextIdx,
        combatantId: combatant.id,
        tokenId: combatant.tokenId ?? null
      };
      await combat.update({ turn: nextIdx }, {
        ...(combat.turn === nextIdx ? { diff: false } : {}),
        vedmakPriorState: priorState
      });
      await combat._turnEventsPromise?.catch(() => {});
    } else if (combat.turn !== nextIdx) {
      await combat.update({ turn: nextIdx });
      await combat._turnEventsPromise?.catch(() => {});
    } else {
      // Индекс turn не изменился (turnEvents уже отработали и завершились выше), но updateCombat нужен для HUD/FX
      await combat.update({ turn: nextIdx }, { diff: false, turnEvents: false });
    }
  }

  notifyUser(userId, `${combatant.name}: ход отложен в конец раунда.`, "info");
  return true;
}

/** Запросить «Отложить ход» от игрока-владельца или ведущего. */
export async function requestHoldTurn(combat, combatant) {
  if (!combat?.started || !combatant) return false;
  if (!game.user.isGM && !combatant.isOwner) {
    ui.notifications.warn("Отложить ход может только владелец бойца или ведущий.");
    return false;
  }
  const heldRound = combatant.getFlag("vedmak", "heldRound");
  const prevHeld = combatant.getFlag("vedmak", "heldFrom");
  if (heldRound === combat.round || prevHeld?.round === combat.round) {
    ui.notifications.warn(`${combatant.name} уже откладывал ход в этом раунде.`);
    return false;
  }
  return Boolean(await asGM("holdTurn", { combatId: combat.id, combatantId: combatant.id }));
}

/**
 * Можно ли заявить «Быстрое выхватывание» (стр. 153): в начале раунда, пока ход бойца не начался, раз за раунд.
 * Боец не обгоняет того, кто уже ходит: встаёт сразу за ним.
 */
export function canQuickDraw(combat, combatant) {
  if (!combat?.started || !combatant || combatant.isDefeated || !Number.isFinite(combatant.initiative)) return false;
  if (combatant.getFlag("vedmak", "quickDraw")?.round === combat.round) return false;
  const idx = (combat.turns ?? []).findIndex(c => c.id === combatant.id);
  return idx > (combat.turn ?? 0);
}

/** «Быстрое выхватывание» на клиенте ведущего: +3 к инициативе до конца раунда, атака этого раунда −3 без прицеливания. */
async function performQuickDraw(combat, combatant, userId = game.user?.id) {
  if (!canQuickDraw(combat, combatant)) {
    notifyUser(userId, `${combatant?.name ?? "Боец"}: быстрое выхватывание заявляют до своего хода, раз за раунд.`, "warn");
    return false;
  }
  const orig = combatant.initiative;
  const current = combat.combatant;
  // Того, кто уже ходит, не обгоняем: ход уже начат
  const cap = current && current.id !== combatant.id && Number.isFinite(current.initiative) ? current.initiative - 0.01 : Infinity;
  const next = Number(Math.min(orig + 3, Math.max(orig, cap)).toFixed(2));
  await postCard({
    template: "systems/vedmak/templates/chat/turn.hbs",
    data: {
      title: "Быстрое выхватывание",
      name: combatant.name,
      img: combatant.img || combatant.actor?.img,
      round: combat.round,
      lines: [`${combatant.name} заявляет быстрое выхватывание: инициатива ${orig} → ${next} на этот раунд.`,
        "Обязан атаковать: −3 к атаке, без бонусов прицеливания; оружие можно выхватить частью этого действия."],
      buttons: []
    },
    actor: combatant.actor,
    messageMode: proxyMessageMode(combatant.actor, defaultMessageMode())
  });
  await combat.updateEmbeddedDocuments("Combatant", [{
    _id: combatant.id, initiative: next,
    "flags.vedmak.quickDraw": { initiative: orig, round: combat.round }
  }], { turnEvents: false, vedmakPreserveCurrent: true });
  return true;
}

/** Запросить «Быстрое выхватывание» от игрока-владельца или ведущего. */
export async function requestQuickDraw(combat, combatant) {
  if (!game.user.isGM && !combatant?.isOwner) {
    ui.notifications.warn("Заявить быстрое выхватывание может только владелец бойца или ведущий.");
    return false;
  }
  if (!canQuickDraw(combat, combatant)) {
    ui.notifications.warn("Быстрое выхватывание заявляют до своего хода, раз за раунд.");
    return false;
  }
  return Boolean(await asGM("quickDraw", { combatId: combat.id, combatantId: combatant.id }));
}

/** Добавить в трекер боя шкалы ПЗ/Вын, строку пометок и кнопки «Отложить ход» и «Выхватить». */
function enhanceCombatTracker(app, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;
  root.classList.add("vd-combat-tracker");

  const combat = app?.viewed ?? game.combat;
  if (!combat) return;

  const combatScene = combat.scene;
  const multiLevel = (combatScene?.levels?.size ?? 0) > 1;

  // Кнопки в шапке трекера боя: Следовать за этажом, Массовая правка, Сгруппировать инициативу, Атака сворой, Молния
  const headerControls = root.querySelector(".combat-tracker-header .header-actions, .encounter-controls");
  for (const cls of [".vd-ct-follow", ".vd-ct-batch", ".vd-ct-fast", ".vd-ct-swarm", ".vd-ct-group-init"]) {
    headerControls?.querySelector(cls)?.remove();
  }
  if (headerControls && game.user.isGM) {
    const fastOn = !!setting("combatFastMooks", false);
    const fastBtn = document.createElement("button");
    fastBtn.type = "button";
    fastBtn.className = `inline-control icon fa-solid fa-bolt vd-ct-fast${fastOn ? " on" : ""}`;
    fastBtn.dataset.tooltip = fastOn
      ? "Режим «Молния» для рядовых: ВКЛ — атаки НИП из трекера и HUD сразу без диалога"
      : "Режим «Молния» для рядовых: ВЫКЛ — кликните, чтобы бросать атаки врагов без диалога (или Shift+клик)";
    fastBtn.addEventListener("click", ev => {
      ev.preventDefault(); ev.stopPropagation();
      game.settings.set("vedmak", "combatFastMooks", !setting("combatFastMooks", false));
    });

    const swarmBtn = document.createElement("button");
    swarmBtn.type = "button";
    swarmBtn.className = "inline-control icon fa-solid fa-users-rays vd-ct-swarm";
    swarmBtn.dataset.tooltip = "Атака сворой / пакетный залп группы врагов";
    swarmBtn.addEventListener("click", ev => {
      ev.preventDefault(); ev.stopPropagation();
      openSwarmAttackDialog();
    });

    const grpBtn = document.createElement("button");
    grpBtn.type = "button";
    grpBtn.className = "inline-control icon fa-solid fa-layer-group vd-ct-group-init";
    grpBtn.dataset.tooltip = "Сгруппировать инициативу одинаковых врагов (ходят подряд)";
    grpBtn.addEventListener("click", ev => {
      ev.preventDefault(); ev.stopPropagation();
      groupMookInitiatives(combat);
    });

    const batchBtn = document.createElement("button");
    batchBtn.type = "button";
    batchBtn.className = "inline-control icon fa-solid fa-users-gear vd-ct-batch";
    batchBtn.dataset.tooltip = "Массовая правка выделенных токенов (±ПЗ, ±Вын, статусы, скрытость)";
    batchBtn.addEventListener("click", ev => {
      ev.preventDefault(); ev.stopPropagation();
      openBatchTokenDialog();
    });
    headerControls.prepend(fastBtn, swarmBtn, grpBtn, batchBtn);
  }

  // Компактная плашка «Ход и Следующий» вверху трекера (ускоряет раунды)
  root.querySelector(".vd-ct-nextup")?.remove();
  if (combat.started && combat.combatant) {
    const curC = combat.combatant;
    const nextC = findNextCombatant(combat);
    const curVis = game.user.isGM || (!curC.hidden && !curC.token?.hidden);
    const nextVis = nextC && (game.user.isGM || (!nextC.hidden && !nextC.token?.hidden));
    const curLbl = curVis ? displayActorName(curC.actor, { forGM: game.user.isGM, token: curC.token }) : "Скрытый боец";
    const nextLbl = nextVis ? displayActorName(nextC.actor, { forGM: game.user.isGM, token: nextC.token }) : (nextC ? "Скрытый боец" : "—");
    const strip = document.createElement("div");
    strip.className = "vd-ct-nextup";
    strip.innerHTML = `<span class="vd-ct-nu-cur"><i class="fa-solid fa-play"></i> <b>${esc(curLbl)}</b></span><span class="vd-ct-nu-next">Далее: <b>${esc(nextLbl)}</b></span>`;
    const listAnchor = root.querySelector("ol.combat-tracker, .directory-list");
    if (listAnchor) listAnchor.before(strip);
  }
  if (headerControls && multiLevel) {
    const on = !!setting("combatFollowLevel", true);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `inline-control icon fa-solid fa-elevator vd-ct-follow${on ? " on" : ""}`;
    btn.dataset.tooltip = on
      ? "Следовать за этажом хода: включено (щелчок — выключить)"
      : "Следовать за этажом хода: выключено (щелчок — включить)";
    btn.addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      game.settings.set("vedmak", "combatFollowLevel", !setting("combatFollowLevel", true));
    });
    headerControls.prepend(btn);
  }

  // Перехват клика / «Перейти к токену» для бойца на другом этаже: переключаем этаж вместо предупреждения ядра
  if (!root.dataset.vdLevelClick) {
    root.dataset.vdLevelClick = "1";
    root.addEventListener("click", ev => {
      const ctrlBtn = ev.target.closest("button");
      const isPanBtn = ctrlBtn?.dataset?.action === "panToCombatant";
      const row = ev.target.closest("li.combatant[data-combatant-id]");
      if (!row) return;
      if (!isPanBtn && ev.target.closest("button, input, a")) return;
      const curCombat = app?.viewed ?? game.combat;
      const c = curCombat?.combatants?.get(row.dataset.combatantId);
      const tok = c?.token;
      if (!tok || !canvas?.ready || tok.parent?.id !== canvas.scene?.id) return;
      const lvlId = tokenLevelId(tok);
      if (lvlId && lvlId !== canvas.level?.id) {
        ev.preventDefault();
        ev.stopPropagation();
        switchToDocument(tok, { activateLayer: false, control: game.user.isGM || tok.isOwner, pan: true });
      }
    }, true);
  }

  const showReactions = combat.started && ctEnabled() && !!ctOpt("reactions");
  const showAdrenaline = !!worldSetting("adrenaline", false);
  const turns = combat.turns ?? [];
  const curIdx = combat.turn ?? 0;
  const hasLaterInRound = combat.started
    && turns.slice(curIdx + 1).some(c => !c.isDefeated && Number.isFinite(c.initiative));

  for (const li of root.querySelectorAll("li.combatant[data-combatant-id]")) {
    li.querySelector(".vd-ct-meta")?.remove();
    const combatant = combat.combatants.get(li.dataset.combatantId);
    const actor = combatant?.actor;
    if (!actor || (actor.type !== "character" && actor.type !== "monster")) continue;

    const canSee = game.user.isGM || actor.testUserPermission(game.user, "OBSERVER");
    // Анти-спойлерная маскировка имени (PLAN 4.363): игроки видят только псевдоним, ГМ — «Псевдоним (Имя)»
    const maskedAlias = String(actor.getFlag("vedmak", "hiddenName") || combatant.token?.getFlag?.("vedmak", "hiddenName") || "").trim();
    const nameEl = li.querySelector(".token-name .name, .token-name h4");
    if (nameEl && maskedAlias) {
      nameEl.textContent = displayActorName(actor, { forGM: game.user.isGM, token: combatant.token });
      if (game.user.isGM) nameEl.classList.add("vd-ct-masked");
    }
    const heldFlag = combatant.getFlag("vedmak", "heldFrom");
    const heldRound = combatant.getFlag("vedmak", "heldRound");
    const isHeld = combat.started && (heldRound === combat.round || heldFlag?.round === combat.round);

    // Пометки строкой текста через точку: без плашек и значков, цветом — только опасное (PLAN 4.305)
    const mark = (text, tip, cls = "") => `<span class="vd-ct-mark${cls ? ` ${cls}` : ""}" data-tooltip="${esc(tip)}">${text}</span>`;
    const marks = [];
    // Этаж бойца на многоуровневой сцене (без спойлера игрокам скрытых/незримых врагов)
    if (multiLevel && combatant.token) {
      const tokLvlId = tokenLevelId(combatant.token);
      const tokLvl = tokLvlId ? combatScene.levels.get(tokLvlId) : null;
      const visibleToPlayer = !combatant.hidden && !combatant.token.hidden
        && (canSee || !!combatant.token.object?.visible);
      if (tokLvl && (game.user.isGM || visibleToPlayer)) {
        const diff = canvas?.scene?.id === combatScene.id && canvas?.level?.id && canvas.level.id !== tokLvl.id;
        const canJump = game.user.isGM || Array.from(combatScene.availableLevels ?? []).some(l => l.id === tokLvl.id);
        marks.push(mark(esc(tokLvl.name), `Этаж бойца: ${tokLvl.name}${diff && canJump ? " (щелчок переключит этаж)" : ""}`, diff ? "on vd-ct-lvl" : "vd-ct-lvl"));
      }
    }
    const quick = combatant.getFlag("vedmak", "quickDraw");
    if (combat.started && quick?.round === combat.round) {
      marks.push(mark("Выхватил", `Быстрое выхватывание: +3 к инициативе на раунд (было ${quick.initiative}), атака −3 без прицеливания`, "on"));
    }
    if (isHeld) {
      const origTxt = Number.isFinite(Number(heldFlag?.initiative)) ? ` (была инициатива ${heldFlag.initiative})` : "";
      marks.push(mark("Ход отложен", `Ход отложен в конец раунда${origTxt}`, "on"));
    }

    const buttons = [];
    let bars = "";
    if (canSee) {
      const sys = actor.system;
      const d = sys.derived ?? {};
      const hpVal = Number(sys.hp?.value ?? 0);
      const hpMax = Math.max(1, Number(sys.hp?.max ?? 1));
      const hpPct = Math.max(0, Math.min(100, Math.round((hpVal / hpMax) * 100)));
      const staVal = Number(sys.sta?.value ?? 0);
      const staMax = Math.max(0, Number(sys.sta?.max ?? 0));
      const staPct = staMax > 0 ? Math.max(0, Math.min(100, Math.round((staVal / staMax) * 100))) : 0;

      if (d.dying || hpVal < 0) marks.push(mark("При смерти", "При смерти: испытание против смерти каждый раунд", "bad"));
      else if (d.wounded) marks.push(mark("Тяжело ранен", "Тяжело ранен: Реа, Лвк, Инт и Воля ×½", "warn"));

      const shield = Number(sys.shield?.value ?? 0);
      if (shield > 0) marks.push(mark(`Щит ${shield}`, `Магический щит: ${shield} ПЗ`));

      const defFlag = combatant.getFlag("vedmak", "defenses");
      if (combat.started && defFlag?.round === combat.round && defFlag.count > 0) {
        marks.push(mark(`Защит ${defFlag.count}`, `Защит в этом раунде: ${defFlag.count} (следующая стоит 1 Вын)`));
      }

      if (showReactions && !combatant.isDefeated) {
        const reactFlag = combatant.getFlag("vedmak", "reactions");
        const validReact = reactFlag && typeof reactFlag.round === "number" && combat.round >= reactFlag.round;
        const reactUsed = validReact ? Math.max(0, Number(reactFlag.used) || 0) : 0;
        const refSpent = Math.max(0, Number(actor.getFlag("vedmak", "ctRefSpent")) || 0);
        const refNote = refSpent > 0 ? ` · потрачено Реа за бой: −${refSpent}` : "";
        const refTag = refSpent > 0 ? `, Реа −${refSpent}` : "";
        if (reactUsed < 1) marks.push(mark(`Реакция${refTag}`, `Свободная реакция раунда доступна (1 за раунд, сбрасывается в начале хода)${refNote}`));
        else marks.push(mark(`Реакция потрачена${refTag}`, `Свободная реакция в этом раунде израсходована (реакций: ${reactUsed}; восстановится в начале хода)${refNote}`, "off"));
      }

      if (showAdrenaline && actor.type === "character") {
        const adrenVal = Math.max(0, Number(sys.adrenaline?.value ?? 0));
        const adrenTemp = Math.max(0, Number(sys.adrenaline?.tempHp ?? 0));
        if (adrenVal > 0 || adrenTemp > 0) {
          const adrenMax = Math.max(0, Number(sys.stats?.body?.total ?? sys.stats?.body?.base ?? 0));
          const urgent = adrenVal > 0 && hpVal < 0 && !actor.statuses?.has("dead");
          const tip = [adrenVal > 0 ? `Адреналин: ${adrenVal} из ${adrenMax} кост. d6` : "Адреналин: 0 кост. d6"];
          if (adrenTemp > 0) tip.push(`Врем. ПЗ: +${adrenTemp}`);
          if (urgent) tip.push("доступно «Второе дыхание»");
          const text = [adrenVal > 0 ? `Адреналин ${adrenVal}d6` : "", adrenTemp > 0 ? `+${adrenTemp} ПЗ` : ""].filter(Boolean).join(" ");
          marks.push(mark(text, tip.join(" · "), urgent ? "bad" : ""));
        }
      }

      const crits = actor.itemTypes?.critWound?.length ?? 0;
      if (crits > 0) marks.push(mark(`Крит ${crits}`, `Критические ранения: ${crits}`));

      const maint = maintainedSpells(actor);
      if (maint.length) {
        const mNames = maint.map(e => `${e.name.replace(/^Поддержание:\s*/, "")} (${e.flags?.vedmak?.maintain?.cost ?? 0} Вын)`).join(", ");
        marks.push(mark("Поддерживает", `Поддерживаемое заклинание: ${mNames}`));
      }
      const unloaded = (actor.itemTypes?.weapon ?? []).filter(w => isReadyWeapon(actor, w) && isWeaponUnloaded(w));
      if (unloaded.length) marks.push(mark("Разряжен", `Разряжено (медленная перезарядка): ${unloaded.map(w => w.name).join(", ")}`));

      // Экономия хода (PLAN 4.363 / 4.366): читаем реальные ключи action и extra из combat.mjs
      const econ = actor.getFlag("vedmak", "turnEcon");
      if (combat.started && econ && econ.combatId === combat.id && econ.round === combat.round) {
        const actionUsed = Boolean(econ.action);
        const extraUsed = Boolean(econ.extra);
        const strikesTxt = econ.strikes > 0
          ? (econ.strikesMax > 1 ? `Уд ${econ.strikes}/${econ.strikesMax}` : `Уд ${econ.strikes}`)
          : "";
        const eParts = [
          actionUsed ? "Осн ✗" : "Осн ✓",
          extraUsed ? "Доп ✗" : "Доп ✓",
          strikesTxt
        ].filter(Boolean);
        const tipParts = [
          `Основное действие: ${actionUsed ? "потрачено" : "доступно"}`,
          `Доп. действие: ${extraUsed ? "потрачено" : "доступно"}`,
          econ.strikes > 0 ? `Ударов: ${econ.strikes}${econ.strikesMax > 1 ? ` из ${econ.strikesMax}` : ""}${econ.strikeLabel ? ` (${econ.strikeLabel})` : ""}` : ""
        ].filter(Boolean);
        marks.push(mark(eParts.join(" "), `Экономия хода · ${tipParts.join(" · ")}`, actionUsed && extraUsed ? "off" : "on"));
      }

      // Токсичность (ручная + активные эликсиры и отвары)
      const toxTotal = Math.max(0, Number(sys.toxicity?.total ?? sys.toxicity?.value ?? 0));
      if (toxTotal > 0) {
        const toxMax = Math.max(100, Number(sys.toxicity?.max ?? 100));
        const toxOver = Boolean(sys.toxicity?.over) || toxTotal > toxMax;
        const toxHigh = toxTotal >= Math.round(toxMax * 0.75);
        const toxTip = `Токсичность: ${toxTotal}% / ${toxMax}%${toxOver ? " — порог превышен!" : ""}`;
        marks.push(`<span class="vd-ct-pill vd-ct-tox${toxOver ? " bad" : toxHigh ? " warn" : ""}" data-tooltip="${esc(toxTip)}"><i class="fa-solid fa-flask"></i> ${toxTotal}%</span>`);
      }

      // Активные временные баффы, эликсиры, масла и яды на клинке
      const activeBuffs = collectCombatantBuffs(actor, combat);
      if (activeBuffs.length) {
        const buffTip = activeBuffs.map(b => b.timer ? `${b.label} (${b.timer})` : b.label).join(" · ");
        marks.push(`<span class="vd-ct-pill vd-ct-buffs" data-tooltip="Активные эффекты и масла: ${esc(buffTip)}"><i class="fa-solid fa-hourglass-half"></i> ${activeBuffs.length}</span>`);
      }

      const canHold = combat.started && combat.combatant?.id === combatant.id && !combatant.isDefeated
        && !isHeld && hasLaterInRound && (game.user.isGM || combatant.isOwner);
      if (canHold) {
        buttons.push(`<button type="button" class="vd-ct-btn" data-vd-action="holdTurn" data-combatant-id="${esc(combatant.id)}" data-tooltip="Перенести ход в конец текущего раунда (исходная инициатива вернётся в следующем раунде)">Отложить ход</button>`);
      }
      if ((game.user.isGM || combatant.isOwner) && canQuickDraw(combat, combatant)) {
        buttons.push(`<button type="button" class="vd-ct-btn" data-vd-action="quickDraw" data-combatant-id="${esc(combatant.id)}" data-tooltip="Быстрое выхватывание (стр. 153): +3 к инициативе на этот раунд, атака −3 без прицеливания">Выхватить</button>`);
      }
      if (game.user.isGM) {
        const isExp = expandedStatblocks.has(combatant.id);
        if (combat.started && combat.combatant?.id === combatant.id && actor.hasPlayerOwner) {
          buttons.push(`<button type="button" class="vd-ct-ico" data-vd-action="nudgePlayer" data-combatant-id="${esc(combatant.id)}" data-tooltip="Напомнить игроку, что сейчас его ход (звук + уведомление)"><i class="fa-solid fa-bell"></i></button>`);
        }
        buttons.push(`<button type="button" class="vd-ct-ico${maskedAlias ? " on" : ""}" data-vd-action="toggleMaskName" data-combatant-id="${esc(combatant.id)}" data-tooltip="${maskedAlias ? `Имя скрыто («${esc(maskedAlias)}»). Клик — раскрыть, Shift+клик — сменить псевдоним` : "Скрыть имя от игроков (анти-спойлер; Shift+клик — свой псевдоним)"}"><i class="fa-solid ${maskedAlias ? "fa-eye-slash" : "fa-eye"}"></i></button>`);
        buttons.push(`<button type="button" class="vd-ct-ico${isExp ? " on" : ""}" data-vd-action="toggleStatblock" data-combatant-id="${esc(combatant.id)}" data-tooltip="Быстрый статблок: атаки, броня, слабости и статусы"><i class="fa-solid fa-chevron-${isExp ? "up" : "down"}"></i></button>`);
      }

      const gmBarAttr = game.user.isGM ? ` data-vd-bar-edit="1" data-combatant-id="${esc(combatant.id)}"` : "";
      bars = `
      <div class="vd-ct-bars">
        <span class="vd-ct-bar hp${hpVal < 0 ? " bad" : d.wounded ? " warn" : ""}${game.user.isGM ? " editable" : ""}"${gmBarAttr} data-field="hp" data-tooltip="ПЗ: ${hpVal} / ${hpMax}${game.user.isGM ? " (клик — быстро изменить)" : ""}">
          <span class="vd-ct-fill" style="width:${hpPct}%"></span>
          <span class="vd-ct-lbl">${esc(`${hpVal}/${hpMax}`)}</span>
        </span>
        ${staMax > 0 ? `<span class="vd-ct-bar sta${game.user.isGM ? " editable" : ""}"${gmBarAttr} data-field="sta" data-tooltip="Вын: ${staVal} / ${staMax}${game.user.isGM ? " (клик — быстро изменить)" : ""}">
          <span class="vd-ct-fill" style="width:${staPct}%"></span>
          <span class="vd-ct-lbl">${esc(`${staVal}/${staMax}`)}</span>
        </span>` : ""}
      </div>`;
    }
    if (!bars && !marks.length) continue;

    const meta = document.createElement("div");
    meta.className = "vd-ct-meta";
    const sbHtml = game.user.isGM && expandedStatblocks.has(combatant.id)
      ? buildInlineStatblockHtml(actor, combatant.id)
      : "";
    meta.innerHTML = `${bars}
      ${marks.length || buttons.length ? `<div class="vd-ct-row"><span class="vd-ct-marks">${marks.join("")}</span>${buttons.join("")}</div>` : ""}
      ${sbHtml}
    `;

    const holdBtn = meta.querySelector('[data-vd-action="holdTurn"]');
    if (holdBtn) {
      holdBtn.addEventListener("click", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        requestHoldTurn(combat, combatant).catch(err => console.error("vedmak | отложить ход", err));
      });
    }

    meta.querySelector('[data-vd-action="quickDraw"]')?.addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      requestQuickDraw(combat, combatant).catch(err => console.error("vedmak | быстрое выхватывание", err));
    });

    if (game.user.isGM) {
      // Inline-правка ПЗ/Вын прямо по клику на полоску
      for (const bar of meta.querySelectorAll('[data-vd-bar-edit="1"]')) {
        bar.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          const field = bar.dataset.field;
          const prevPop = meta.querySelector(".vd-ct-qpop");
          const same = prevPop?.dataset.field === field;
          prevPop?.remove();
          if (same) return;
          const pop = document.createElement("div");
          pop.className = "vd-ct-qpop";
          pop.dataset.field = field;
          const lbl = field === "hp" ? "ПЗ" : "Вын";
          pop.innerHTML = `
            <span class="vd-ct-qpop-lbl">${lbl}</span>
            <button type="button" data-d="-10">−10</button>
            <button type="button" data-d="-5">−5</button>
            <button type="button" data-d="-1">−1</button>
            <input type="text" placeholder="±N" aria-label="Изменение ${lbl}">
            <button type="button" data-d="1">+1</button>
            <button type="button" data-d="5">+5</button>
          `;
          pop.addEventListener("click", e => {
            e.stopPropagation();
            const b = e.target.closest("button[data-d]");
            if (!b) return;
            adjustVital(actor, field, Number(b.dataset.d));
          });
          const inp = pop.querySelector("input");
          inp?.addEventListener("keydown", e => {
            e.stopPropagation();
            if (e.key === "Enter") {
              const v = parseInt(inp.value.trim(), 10);
              if (Number.isFinite(v) && v !== 0) adjustVital(actor, field, v);
              pop.remove();
            } else if (e.key === "Escape") pop.remove();
          });
          meta.querySelector(".vd-ct-bars")?.after(pop);
          inp?.focus();
        });
      }

      // Анти-спойлерная маска имени
      meta.querySelector('[data-vd-action="toggleMaskName"]')?.addEventListener("click", async ev => {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.shiftKey) {
          const cur = String(actor.getFlag("vedmak", "hiddenName") ?? (actor.system?.isHumanoid ? "Незнакомец" : "Неизвестная тварь"));
          const alias = await foundry.applications.api.DialogV2.prompt({
            window: { title: `Псевдоним: ${actor.name}`, icon: "fa-solid fa-eye-slash" },
            classes: ["vedmak", "vedmak-dialog"],
            content: `<div class="vedmak-roll-dialog"><div class="form-group"><label>Как видят игроки (пусто — раскрыть)</label><input type="text" name="alias" value="${esc(cur)}" autofocus></div></div>`,
            ok: { label: "Сохранить", callback: (_e, btn) => String(btn.form.elements.alias?.value ?? "").trim() },
            rejectClose: false
          });
          if (alias === null || alias === undefined) return;
          await toggleActorHiddenName(actor, alias);
        } else {
          await toggleActorHiddenName(actor);
        }
        ui.combat?.render();
      });

      // Сворачивание/разворачивание встроенного мини-статблока
      meta.querySelector('[data-vd-action="toggleStatblock"]')?.addEventListener("click", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        if (expandedStatblocks.has(combatant.id)) expandedStatblocks.delete(combatant.id);
        else expandedStatblocks.add(combatant.id);
        ui.combat?.render();
      });

      // Напоминание игроку о ходе (колокольчик)
      meta.querySelector('[data-vd-action="nudgePlayer"]')?.addEventListener("click", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        const sent = notifyCombatantOwners(combatant, { nudge: true });
        ui.notifications.info(sent ? `Напоминание отправлено: ${combatant.name}.` : `У «${combatant.name}» нет активного игрока онлайн.`);
      });

      // Быстрые атаки (Shift+клик или режим «Молния» — мгновенно без диалога!) и статусы из встроенного статблока
      for (const atkBtn of meta.querySelectorAll('[data-vd-action="quickAttack"]')) {
        atkBtn.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          const item = actor.items.get(atkBtn.dataset.itemId);
          if (!item) return;
          const skipDialog = Boolean(ev.shiftKey || (actor.type === "monster" && setting("combatFastMooks", false)));
          if (item.type === "spell") {
            game.vedmak?.castSpell?.(actor, item, { skipDialog });
          } else {
            const kind = item.type === "shield" ? "shield" : "weapon";
            game.vedmak?.attack?.(actor, { kind, itemId: item.id }, { skipDialog });
          }
        });
      }
      for (const stBtn of meta.querySelectorAll('[data-vd-action="toggleStatus"]')) {
        stBtn.addEventListener("click", async ev => {
          ev.preventDefault();
          ev.stopPropagation();
          const stId = stBtn.dataset.statusId;
          if (!stId) return;
          await actor.toggleStatusEffect(stId, { active: !actor.statuses?.has(stId) });
          ui.combat?.render();
        });
      }
    }

    const host = li.querySelector(".token-name") ?? li;
    host.append(meta);
  }
}

const TRACKER_SYS_KEYS = new Set(["hp", "sta", "shield", "adrenaline", "stats", "bonus", "fx", "deathSaves", "toxicity"]);

/** Влияют ли изменения актёра на отображаемые в трекере поля (ПЗ, Вын, щит, адреналин, реакции, параметры). */
function trackerRelevantChanges(changes) {
  if (!changes || typeof changes !== "object") return true;
  if ("ownership" in changes) return true;
  const sys = changes.system;
  if (sys && typeof sys === "object") {
    for (const k of Object.keys(sys)) if (TRACKER_SYS_KEYS.has(k)) return true;
  }
  const vf = changes.flags?.vedmak;
  if (vf && typeof vf === "object") {
    for (const k of Object.keys(vf)) {
      if (k === "ctRefSpent" || k.endsWith("ctRefSpent") || k === "turnEcon" || k === "hiddenName" || k.endsWith("hiddenName")) return true;
    }
  }
  for (const k of Object.keys(changes)) {
    if (k.startsWith("system.") && TRACKER_SYS_KEYS.has(k.split(".")[1])) return true;
    if (k.startsWith("flags.vedmak.") && (k.endsWith("ctRefSpent") || k.includes("turnEcon") || k.includes("hiddenName"))) return true;
  }
  return false;
}

export function registerCombatTracker() {
  registerSwarmChatActions();

  registerGMHandler("holdTurn", async ({ combatId, combatantId }, userId) => {
    const combat = game.combats?.get(combatId) ?? game.combat;
    const combatant = combat?.combatants?.get(combatantId);
    if (!combat || !combatant) return false;
    const user = game.users.get(userId);
    if (!user?.isGM && !combatant.actor?.testUserPermission(user, "OWNER")) {
      console.warn(`vedmak | отклонён запрос holdTurn от ${user?.name ?? userId}`);
      return false;
    }
    return performHoldTurn(combat, combatant, userId);
  }, { lockKey: ({ combatId }) => combatId || null });

  registerGMHandler("quickDraw", async ({ combatId, combatantId }, userId) => {
    const combat = game.combats?.get(combatId) ?? game.combat;
    const combatant = combat?.combatants?.get(combatantId);
    if (!combat || !combatant) return false;
    const user = game.users.get(userId);
    if (!user?.isGM && !combatant.actor?.testUserPermission(user, "OWNER")) return false;
    return performQuickDraw(combat, combatant, userId);
  }, { lockKey: ({ combatId }) => combatId || null });

  Hooks.on("renderCombatTracker", enhanceCombatTracker);
  let followSeq = 0;
  Hooks.on("combatTurnChange", async (combat) => {
    // Тихое предупреждение следующему игроку («Приготовьтесь: ваш ход следующий!»)
    if (combat?.started && game.users.activeGM?.isSelf) {
      const nextC = findNextCombatant(combat);
      if (nextC?.actor?.hasPlayerOwner) notifyCombatantOwners(nextC, { nudge: false });
    }
    const seq = ++followSeq;
    if (!combat?.started || !setting("combatFollowLevel", true)) return;
    if (!canvas?.ready || !canvas.scene || combat.scene?.id !== canvas.scene.id) return;
    if ((canvas.scene.levels?.size ?? 0) <= 1) return;
    const c = combat.combatant;
    const tok = c?.token;
    if (!tok || (tok.hidden && !game.user.isGM)) return;
    if (!game.user.isGM && setting("combatFollowLevelMode", "all") === "own" && !c.isOwner) return;
    const lvlId = tokenLevelId(tok);
    if (!lvlId || lvlId === canvas.level?.id) return;
    if (!game.user.isGM) {
      const avail = canvas.scene.availableLevels;
      if (avail && ![...avail].some(l => l.id === lvlId)) return;
    }
    await canvas.scene.view({ level: lvlId });
    if (seq !== followSeq) return;
    if (setting("combatFollowPan", true)) {
      await waitCanvasReady(4000, { sceneId: combat.scene.id, levelId: lvlId });
      if (seq !== followSeq || !canvas?.ready || canvas.scene?.id !== combat.scene?.id) return;
      const pt = documentCenterXY(tok);
      if (pt && canvas?.animatePan) canvas.animatePan({ x: pt.x, y: pt.y, duration: 280 });
    }
  });
  Hooks.on("canvasReady", () => {
    if (game.combat?.combatants?.size && (canvas.scene?.levels?.size ?? 0) > 1 && ui.combat?.rendered) ui.combat.render();
  });
  Hooks.on("updateToken", (doc, changes) => {
    if ("level" in changes && game.combat?.combatants?.some(c => c.tokenId === doc.id) && ui.combat?.rendered) {
      scheduleTrackerRefresh(doc.actor);
    }
  });
  Hooks.on("updateActor", (actor, changes) => {
    if (trackerRelevantChanges(changes)) scheduleTrackerRefresh(actor);
  });
  for (const h of ["createItem", "deleteItem", "updateItem"]) {
    Hooks.on(h, (item, changes) => {
      if (item?.parent?.documentName !== "Actor") return;
      if (item.type === "critWound") return scheduleTrackerRefresh(item.parent);
      if (item.type === "weapon") {
        const vf = changes?.flags?.vedmak;
        const unloadedChanged = (vf && typeof vf === "object" && Object.keys(vf).some(k => k === "unloaded" || k.endsWith("unloaded")))
          || Object.keys(changes ?? {}).some(k => k.startsWith("flags.vedmak.") && k.endsWith("unloaded"));
        const oilOrCoatChanged = (vf && typeof vf === "object" && Object.keys(vf).some(k => k === "coat" || k.endsWith("coat")))
          || Object.keys(changes ?? {}).some(k => (k.startsWith("flags.vedmak.") && k.includes("coat")) || k === "system.oil" || k.startsWith("system.oil."))
          || foundry.utils.hasProperty(changes, "system.oil");
        if (h !== "updateItem" || !changes || unloadedChanged || oilOrCoatChanged || foundry.utils.hasProperty(changes, "system.equipped")) {
          scheduleTrackerRefresh(item.parent);
        }
      }
    });
  }
  Hooks.on("createActiveEffect", effect => {
    const actor = effect?.parent?.documentName === "Actor"
      ? effect.parent
      : (effect?.parent?.parent?.documentName === "Actor" ? effect.parent.parent : null);
    if (actor) scheduleTrackerRefresh(actor);
  });
  Hooks.on("deleteActiveEffect", effect => {
    const actor = effect?.parent?.documentName === "Actor"
      ? effect.parent
      : (effect?.parent?.parent?.documentName === "Actor" ? effect.parent.parent : null);
    if (actor) scheduleTrackerRefresh(actor);
  });
  Hooks.on("updateActiveEffect", (effect, changes) => {
    if (!changes) return;
    const relevant = "disabled" in changes || "statuses" in changes || "name" in changes
      || "changes" in changes
      || foundry.utils.hasProperty(changes, "flags.vedmak.timed")
      || foundry.utils.hasProperty(changes, "flags.vedmak.maintain");
    if (!relevant) return;
    const actor = effect?.parent?.documentName === "Actor"
      ? effect.parent
      : (effect?.parent?.parent?.documentName === "Actor" ? effect.parent.parent : null);
    if (actor) scheduleTrackerRefresh(actor);
  });
}
