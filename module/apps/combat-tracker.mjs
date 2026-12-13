// Оформление трекера боя Foundry (#combat) в стиле «Гравюра»: кованые плашки участников,
// микро-шкалы ПЗ/Вын (только для ведущего и владельцев/наблюдателей), метки ранения, щита, защит, реакций и адреналина.

import { esc, setting, worldSetting } from "../util.mjs";
import { ctEnabled, ctOpt } from "../config/combat-techniques.mjs";
import { asGM, notifyUser, registerGMHandler } from "../core/sockets.mjs";
import { isReadyWeapon, postCard, proxyMessageMode, defaultMessageMode, displayActorName, toggleActorHiddenName } from "../combat/common.mjs";
import { isWeaponUnloaded } from "../combat/attack.mjs";
import { RESIST_KEYS } from "../config/combat.mjs";
import { STATUS_EFFECTS } from "../combat/statuses.mjs";
import { maintainedSpells } from "../magic/cast.mjs";
import { tokenLevelId, switchToDocument, waitCanvasReady, documentCenterXY } from "../core/levels.mjs";

let rerenderTimer = null;
const expandedStatblocks = new Set();
const QUICK_STATUSES = ["bleeding", "poisoned", "staggered", "prone", "burning", "stunned", "blinded"];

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
  let updated = 0;
  for (const t of tokens) {
    const a = t.actor;
    if (a) {
      if (res.hpDelta) await adjustVital(a, "hp", res.hpDelta);
      if (res.staDelta) await adjustVital(a, "sta", res.staDelta);
      if (res.statusId) await a.toggleStatusEffect(res.statusId, { active: res.statusMode === "add" });
    }
    if (res.toggleHidden) await t.document.update({ hidden: !t.document.hidden });
    updated++;
  }
  ui.notifications.info(`Применено к токенам: ${updated}.`);
  return updated;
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

  // Кнопка «Следовать за этажом хода» и «Массово по выделенным» в шапке трекера боя
  const headerControls = root.querySelector(".combat-tracker-header .header-actions, .encounter-controls");
  headerControls?.querySelector(".vd-ct-follow")?.remove();
  headerControls?.querySelector(".vd-ct-batch")?.remove();
  if (headerControls && game.user.isGM) {
    const batchBtn = document.createElement("button");
    batchBtn.type = "button";
    batchBtn.className = "inline-control icon fa-solid fa-users-gear vd-ct-batch";
    batchBtn.dataset.tooltip = "Массовая правка выделенных токенов (±ПЗ, ±Вын, статусы, скрытость)";
    batchBtn.addEventListener("click", ev => {
      ev.preventDefault();
      ev.stopPropagation();
      openBatchTokenDialog();
    });
    headerControls.prepend(batchBtn);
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

      // Экономия хода (PLAN 4.363): показываем потрачено ли основное / доп. действие и число ударов
      const econ = actor.getFlag("vedmak", "turnEcon");
      if (combat.started && econ && econ.combatId === combat.id && econ.round === combat.round) {
        const eParts = [
          econ.mainActionUsed ? "Осн ✗" : "Осн ✓",
          econ.extraActionUsed ? "Доп ✗" : "Доп ✓",
          econ.strikes > 0 ? `Уд ${econ.strikes}` : ""
        ].filter(Boolean);
        marks.push(mark(eParts.join(" "), "Экономия хода: основное действие, дополнительное действие, число ударов", econ.mainActionUsed && econ.extraActionUsed ? "off" : "on"));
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

      // Быстрые атаки и статусы из встроенного статблока
      for (const atkBtn of meta.querySelectorAll('[data-vd-action="quickAttack"]')) {
        atkBtn.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          const item = actor.items.get(atkBtn.dataset.itemId);
          if (item) game.vedmak?.attack?.(actor, item);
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

const TRACKER_SYS_KEYS = new Set(["hp", "sta", "shield", "adrenaline", "stats", "bonus", "fx", "deathSaves"]);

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
  Hooks.on("combatTurnChange", async (combat) => {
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
    if (setting("combatFollowPan", true)) {
      await waitCanvasReady(4000, { sceneId: combat.scene.id, levelId: lvlId });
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
        if (h !== "updateItem" || !changes || unloadedChanged || foundry.utils.hasProperty(changes, "system.equipped")) {
          scheduleTrackerRefresh(item.parent);
        }
      }
    });
  }
  for (const h of ["createActiveEffect", "deleteActiveEffect", "updateActiveEffect"]) {
    Hooks.on(h, effect => {
      if (effect?.parent?.documentName === "Actor" && effect.flags?.vedmak?.maintain) {
        scheduleTrackerRefresh(effect.parent);
      }
    });
  }
}
