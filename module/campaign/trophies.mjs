// Система «Трофей на седле / поясе» (PLAN 4.368):
// 10 ведьмачьих архетипов трофеев чудовищ + универсальный «Охотничий трофей»,
// отслеживание свежести по мировому времени, бальзамирование и пассивные бонусы к навыкам и наградам.

import { compareRu, esc, normName, plural, refuse, spendOne, postCard } from "../util.mjs";
import { isAway } from "../config/containers.mjs";
import { playSound } from "../fx/sounds.mjs";
import {
  TROPHY_BONUS_KINDS, TROPHY_CATALOG, readTrophyFlag, trophyItemQty,
  isTrophyItem, classifyTrophyItem, trophyFreshness, activeTrophyFor,
  trophySkillBonuses, trophyRewardBonusPct, buildTrophyContext
} from "../config/trophies-core.mjs";

const SYSTEM_ID = "vedmak";

export {
  TROPHY_BONUS_KINDS, TROPHY_CATALOG, isTrophyItem, classifyTrophyItem,
  trophyFreshness, activeTrophyFor, trophySkillBonuses, trophyRewardBonusPct, buildTrophyContext
};

const { DialogV2 } = foundry.applications.api;
const PRESERVE_REAGENT_WORDS = [
  "спирт", "соль", "сало", "жир", "уксус", "эфир", "альбедо", "бальзам",
  "масло", "алкогест", "краснолюдск", "настойк", "смола", "воск", "селитра"
];

const PRESERVE_COST_CROWNS = 15;
const itemQty = trophyItemQty;
export async function equipTrophy(actor, itemId) {
  if (!actor || (!actor.isOwner && !game.user?.isGM)) {
    return refuse("Закреплять трофей может владелец персонажа или ведущий.");
  }
  const item = actor.items.get(itemId);
  if (!item) return refuse("Трофей не найден в инвентаре персонажа.");
  if (!isTrophyItem(item)) return refuse(`«${item.name}» нельзя закрепить как трофей.`);

  const meta = classifyTrophyItem(item);
  const curFlag = readTrophyFlag(item) ?? {};
  const nowSec = game.time?.worldTime ?? 0;

  const updates = [];
  for (const other of actor.items) {
    if (other.id !== item.id && readTrophyFlag(other)?.active) {
      updates.push({ _id: other.id, [`flags.${SYSTEM_ID}.trophy.active`]: false });
    }
  }

  const nextFlag = {
    ...curFlag,
    active: true,
    kind: curFlag.kind && TROPHY_CATALOG[curFlag.kind] ? curFlag.kind : meta.key,
    freshDays: Math.max(1, Math.round(Number(curFlag.freshDays) || meta.freshDays || 5)),
    takenAt: (curFlag.takenAt !== undefined && curFlag.takenAt !== null && Number.isFinite(Number(curFlag.takenAt)))
      ? Number(curFlag.takenAt)
      : nowSec,
    preserved: Boolean(curFlag.preserved)
  };

  const patch = {
    _id: item.id,
    [`flags.${SYSTEM_ID}.trophy`]: nextFlag
  };
  if (item.system?.inside) patch["system.inside"] = "";
  if (item.system?.stored) patch["system.stored"] = false;
  updates.push(patch);

  await actor.updateEmbeddedDocuments("Item", updates);
  playSound("equip-armor");

  const active = activeTrophyFor(actor);
  if (active?.freshness?.expired) {
    ui.notifications.warn(`«${item.name}» закреплён, но трофей уже испортился — забальзамируйте его, чтобы вернуть бонус.`);
  } else {
    ui.notifications.info(`«${item.name}» закреплён на седле/поясе (${meta.bonus.label}).`);
  }
  return active;
}

/** Снять активный трофей с седла / пояса (остаётся в инвентаре). */
export async function unequipTrophy(actor) {
  if (!actor || (!actor.isOwner && !game.user?.isGM)) {
    return refuse("Снимать трофей может владелец персонажа или ведущий.");
  }
  const updates = actor.items
    .filter(i => readTrophyFlag(i)?.active)
    .map(i => ({ _id: i.id, [`flags.${SYSTEM_ID}.trophy.active`]: false }));
  if (!updates.length) return false;
  await actor.updateEmbeddedDocuments("Item", updates);
  playSound("ui-click");
  ui.notifications.info("Трофей снят с седла / пояса.");
  return true;
}

function findPreservationReagents(actor) {
  return (actor?.items ?? []).filter(i => {
    if (!["component", "alchemical", "gear"].includes(i.type)) return false;
    if ((Number(i.system?.quantity) || 0) <= 0 || isAway(i, actor)) return false;
    if (isTrophyItem(i)) return false;
    const nm = normName(i.name);
    return PRESERVE_REAGENT_WORDS.some(w => nm.includes(w));
  });
}

/**
 * Забальзамировать / выделать трофей, чтобы он никогда не портился (`preserved: true`).
 * Варианты: 15 крон (у таксидермиста/травника) ИЛИ 1 ед. алхимической основы/соли/жира из сумки (или бесплатно для ГМ).
 */
export async function preserveTrophy(actor, itemId, { skipDialog = false, method = null, reagentId = "" } = {}) {
  if (!actor || (!actor.isOwner && !game.user?.isGM)) {
    return refuse("Бальзамировать трофей может владелец персонажа или ведущий.");
  }
  const item = actor.items.get(itemId);
  if (!item) return refuse("Трофей не найден в инвентаре.");
  const curFlag = readTrophyFlag(item) ?? {};
  if (curFlag.preserved) {
    ui.notifications.info(`«${item.name}» уже забальзамирован и не испортится.`);
    return true;
  }

  const reagents = findPreservationReagents(actor);
  const storageMod = await import("../character/storage.mjs").catch(() => null);
  const payPlan = storageMod?.planSpendWithConversion
    ? storageMod.planSpendWithConversion(actor, PRESERVE_COST_CROWNS)
    : { ok: (Number(actor.system?.money?.crowns) || 0) >= PRESERVE_COST_CROWNS, note: "" };

  let choice = method ? { mode: method, reagentId } : null;
  if (!skipDialog && !choice) {
    const reagentOpts = reagents.length
      ? reagents.map(r => `<option value="${esc(r.id)}">${esc(r.name)} (×${r.system?.quantity ?? 1})</option>`).join("")
      : `<option value="">— нет подходящих реагентов (спирт, соль, сало, воск) —</option>`;

    const buttons = [
      {
        action: "crowns",
        label: `За ${PRESERVE_COST_CROWNS} кр.`,
        icon: "fa-solid fa-coins",
        default: payPlan.ok,
        disabled: !payPlan.ok,
        callback: () => ({ mode: "crowns" })
      },
      {
        action: "reagent",
        label: "Реагентом (×1)",
        icon: "fa-solid fa-flask",
        default: !payPlan.ok && reagents.length > 0,
        disabled: !reagents.length,
        callback: (_ev, btn) => ({ mode: "reagent", reagentId: String(btn.form?.elements?.reagentId?.value ?? "") })
      }
    ];
    if (game.user?.isGM) {
      buttons.push({
        action: "free",
        label: "Бесплатно (ГМ)",
        icon: "fa-solid fa-wand-magic-sparkles",
        callback: () => ({ mode: "free" })
      });
    }
    buttons.push({ action: "cancel", label: "Отмена" });

    choice = await DialogV2.wait({
      window: { title: `Бальзамировать: ${item.name}`, icon: "fa-solid fa-flask-vial" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 460 },
      content: `<div class="vedmak-roll-dialog">
        <p>Обработка солью, спиртом и воском навсегда сохранит <b>«${esc(item.name)}»</b> — трофей не испортится и сохранит свой пассивный бонус в любом походе.</p>
        <div class="form-group">
          <label>Использовать реагент из сумки</label>
          <select name="reagentId"${reagents.length ? "" : " disabled"}>${reagentOpts}</select>
        </div>
        <p class="hint">Стоимость у травника или кожевника — ${PRESERVE_COST_CROWNS} кр.${payPlan.ok ? "" : " (в кошельке не хватает монет)"}.</p>
      </div>`,
      buttons,
      rejectClose: false
    });
  }

  if (!choice || choice === "cancel") return null;

  let costNote = "";
  if (choice.mode === "crowns") {
    if (storageMod?.spendWithConversion) {
      const res = await storageMod.spendWithConversion(actor, PRESERVE_COST_CROWNS, { notify: true });
      if (!res?.ok) return refuse(`Недостаточно монет для бальзамирования (нужно ${PRESERVE_COST_CROWNS} кр.).`);
      costNote = `${PRESERVE_COST_CROWNS} кр.${res.note ? ` (${res.note})` : ""}`;
    } else {
      const have = Number(actor.system?.money?.crowns) || 0;
      if (have < PRESERVE_COST_CROWNS) return refuse(`Недостаточно крон (нужно ${PRESERVE_COST_CROWNS} кр.).`);
      await actor.update({ "system.money.crowns": have - PRESERVE_COST_CROWNS });
      costNote = `${PRESERVE_COST_CROWNS} кр.`;
    }
  } else if (choice.mode === "reagent") {
    const r = actor.items.get(choice.reagentId) ?? reagents[0] ?? null;
    if (!r) return refuse("Подходящий реагент для бальзамирования не найден.");
    costNote = `${r.name} ×1`;
    await spendOne(r);
  } else if (choice.mode === "free") {
    if (!game.user?.isGM) return refuse("Бесплатная обработка доступна только ведущему.");
    costNote = "без затрат (ГМ)";
  } else {
    return null;
  }

  const meta = classifyTrophyItem(item);
  const nextFlag = {
    ...curFlag,
    kind: curFlag.kind && TROPHY_CATALOG[curFlag.kind] ? curFlag.kind : meta.key,
    freshDays: Math.max(1, Math.round(Number(curFlag.freshDays) || meta.freshDays || 5)),
    takenAt: Number.isFinite(Number(curFlag.takenAt)) ? Number(curFlag.takenAt) : (game.time?.worldTime ?? 0),
    preserved: true
  };
  await item.setFlag(SYSTEM_ID, "trophy", nextFlag);
  playSound("craft-alch");
  await postCard(actor, `Трофей забальзамирован`,
    `<p><b>${esc(item.name)}</b> обработан (${esc(costNote)}) и больше не испортится в пути.</p>`
    + `<p class="note dim">Пассивный эффект на седле / поясе: ${esc(meta.bonus.label)}.</p>`,
    { icon: "fa-solid fa-flask-vial" });
  return true;
}
