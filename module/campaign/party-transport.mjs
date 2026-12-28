// Передвижной лагерь и транспорт отряда (PLAN 4.368, Столп 3):
// Повозка / Фургон / Карета / Баржа / Драккар / Походный табор с привязкой к актёру-багажнику (type: "loot"),
// прочностью и ПБ обшивки, перегрузом, улучшениями, фуражом, общим списанием пайков и смягчением непогоды на привале.

import { compareRu, esc, normName, partyActors, plural, refuse } from "../util.mjs";
import { resolveActor, setWorldSetting } from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { playSound } from "../fx/sounds.mjs";
import { isAway } from "../config/containers.mjs";
import { STORAGE_KIND_IMGS } from "../data/actor/loot.mjs";
import {
  TRANSPORT_SETTING_KEY, TRANSPORT_PRESETS, TRANSPORT_UPGRADES,
  transportRationPriority, isFodderItem, normalizeTransport, getPartyTransport,
  resolveTransportCargoActor, computeCargoWeight, countAllRations, computeTransportSummary
} from "./party-transport-core.mjs";

export {
  TRANSPORT_SETTING_KEY, TRANSPORT_PRESETS, TRANSPORT_UPGRADES,
  transportRationPriority, isFodderItem, normalizeTransport, getPartyTransport,
  resolveTransportCargoActor, computeCargoWeight, countAllRations, computeTransportSummary
};


/** Сохранить транспорт отряда в мировую настройку (только ведущий). `null` распускает/очищает транспорт. */
export async function savePartyTransport(data) {
  if (!game.user?.isGM) return refuse("Изменять транспорт отряда может только ведущий.");
  if (data === null) {
    await setWorldSetting(TRANSPORT_SETTING_KEY, null);
    return null;
  }
  const clean = normalizeTransport(data);
  await setWorldSetting(TRANSPORT_SETTING_KEY, clean);
  return clean;
}

/** Создать новый транспорт отряда по выбранному архетипу и сохранить в настройках мира. */
export async function createPartyTransport(presetKey = "wagon", overrides = {}) {
  if (!game.user?.isGM) return refuse("Создавать транспорт отряда может только ведущий.");
  const preset = TRANSPORT_PRESETS[presetKey] ?? TRANSPORT_PRESETS.wagon;
  const next = normalizeTransport({
    active: true,
    preset: preset.key,
    name: overrides.name || preset.shortLabel,
    img: overrides.img || preset.img,
    baseHpMax: preset.hpMax,
    hp: preset.hpMax,
    baseSp: preset.sp,
    capacity: preset.capacity,
    kmDay: preset.kmDay,
    shelter: preset.shelter,
    upgrades: Array.isArray(overrides.upgrades) ? overrides.upgrades : [],
    cargoActorUuid: overrides.cargoActorUuid || "",
    horses: overrides.horses ?? preset.defaultHorses,
    fodderDays: overrides.fodderDays ?? (preset.needsFodder ? 4 : 0),
    crew: overrides.crew || "",
    notes: overrides.notes || ""
  });
  return savePartyTransport(next);
}

/** Сменить архетип существующего транспорта (сохраняя багажник, заметки и установленные улучшения). */
export async function switchTransportPreset(presetKey, { syncCargoCapacity = true } = {}) {
  if (!game.user?.isGM) return refuse("Менять тип транспорта может только ведущий.");
  const preset = TRANSPORT_PRESETS[presetKey];
  if (!preset) return null;
  const cur = getPartyTransport({ includeInactive: true });
  if (!cur) return createPartyTransport(presetKey);
  const oldPreset = TRANSPORT_PRESETS[cur.preset] ?? TRANSPORT_PRESETS.wagon;
  const keepCustomName = cur.name && cur.name !== oldPreset.shortLabel && cur.name !== oldPreset.label;
  const hasReinforced = cur.upgrades.includes("reinforcedHull");
  const nextHpMax = preset.hpMax + (hasReinforced ? 25 : 0);
  const oldHpMax = cur.baseHpMax + (hasReinforced ? 25 : 0);
  const hpRatio = oldHpMax > 0 ? Math.max(0, Math.min(1, cur.hp / oldHpMax)) : 1;

  const updated = await savePartyTransport({
    ...cur,
    active: true,
    preset: preset.key,
    name: keepCustomName ? cur.name : preset.shortLabel,
    img: preset.img,
    baseHpMax: preset.hpMax,
    hp: Math.max(1, Math.round(nextHpMax * hpRatio)),
    baseSp: preset.sp,
    capacity: preset.capacity,
    kmDay: preset.kmDay,
    shelter: preset.shelter,
    horses: preset.needsFodder ? Math.max(1, cur.horses || preset.defaultHorses) : 0,
    fodderDays: preset.needsFodder ? (cur.fodderDays || 4) : 0
  });

  if (syncCargoCapacity && updated?.cargoActorUuid) {
    const cargo = resolveTransportCargoActor(updated);
    if (cargo && cargo.system?.kind === "cart") {
      await cargo.update({ "system.capacity": updated.capacity }).catch(() => {});
    }
  }
  playSound("ui-click");
  return updated;
}


/** Создать актёр-багажник (`type: "loot"`, `kind: "cart"`) и привязать к транспорту отряда. */
export async function createTransportCargoActor(transport = getPartyTransport()) {
  if (!game.user?.isGM) return refuse("Создавать багажник транспорта может только ведущий.");
  const tr = normalizeTransport(transport);
  if (!tr) return refuse("Сначала выберите транспорт отряда.");
  const summary = computeTransportSummary(tr);
  const ownerLevel = CONST.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
  const actor = await Actor.create({
    name: `${tr.name} — Багажник`,
    type: "loot",
    img: tr.img || STORAGE_KIND_IMGS.cart,
    ownership: { default: ownerLevel },
    system: {
      kind: "cart",
      capacity: summary.capacity,
      description: `<p>Багажник транспорта отряда «${esc(tr.name)}». Съестные припасы и фураж, сложенные сюда, автоматически учитываются в Походном журнале и на Привале у костра.</p>`
    }
  });
  if (!actor) return null;
  await savePartyTransport({ ...tr, cargoActorUuid: actor.uuid });
  playSound("ui-click");
  ui.notifications?.info?.(`Создан багажник «${actor.name}» (${summary.capacity} кг) и привязан к транспорту.`);
  return actor;
}

/** Списать нужное число единиц по предикату из одного актёра (batched update/delete). */
async function deductItemsFromActor(actor, need, matcherFn, sortFn, { includeStored = false } = {}) {
  if (!actor || need <= 0) return { spent: [], left: need };
  if (!game.user?.isGM && !actor.isOwner) return { spent: [], left: need };
  const candidates = (actor.itemTypes?.gear ?? [])
    .filter(item => includeStored || !isAway(item, actor))
    .map(item => ({ item, score: matcherFn(item) }))
    .filter(e => e.score >= 0)
    .sort(sortFn);

  let left = need;
  const spent = [];
  const updates = [];
  const deletes = [];

  for (const { item } of candidates) {
    if (left <= 0) break;
    const qty = Math.max(0, Math.floor(Number(item.system?.quantity) || 0));
    if (!qty) continue;
    const take = Math.min(qty, left);
    left -= take;
    spent.push({ name: item.name, count: take });
    if (qty - take <= 0) deletes.push(item.id);
    else updates.push({ _id: item.id, "system.quantity": qty - take });
  }
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (deletes.length) await actor.deleteEmbeddedDocuments("Item", deletes);
  return { spent, left };
}

/**
 * Списать походный провиант у героев И из привязанного багажника транспорта + опционально фураж.
 * Сначала списывается еда из сумок героя; нехватку автоматически покрывает общий багажник транспорта!
 */
export async function consumeTransportSupplies({
  days = 1,
  includeFodder = true,
  actorIds = null,
  actors = null,
  toChat = false,
  placeName = ""
} = {}) {
  const nDays = Math.max(1, Math.round(Number(days) || 1));
  const isGM = Boolean(game.user?.isGM);

  let heroes;
  if (Array.isArray(actors) && actors.length) {
    heroes = actors.filter(a => a?.type === "character" && (isGM || a.isOwner));
  } else if (Array.isArray(actorIds) && actorIds.length) {
    heroes = actorIds
      .map(id => game.actors?.get(id) ?? resolveActor(id))
      .filter(a => a?.type === "character" && (isGM || a.isOwner));
  } else {
    heroes = partyActors().filter(a => isGM || a.isOwner);
  }

  const tr = getPartyTransport();
  const summary = tr ? computeTransportSummary(tr) : null;
  const cargoActor = summary?.cargoActor ?? null;
  const canUseCargo = Boolean(cargoActor && (isGM || cargoActor.isOwner));

  const rationSort = (a, b) =>
    (a.score - b.score)
    || (Number(!!a.item.system?.stored) - Number(!!b.item.system?.stored))
    || compareRu(a.item.name, b.item.name);

  const results = [];
  const cargoSpentAll = [];

  for (const hero of heroes) {
    const heroRes = await deductItemsFromActor(hero, nDays, transportRationPriority, rationSort, { includeStored: false });
    let missing = heroRes.left;
    const fromCargo = [];

    if (missing > 0 && canUseCargo) {
      const cargoRes = await deductItemsFromActor(cargoActor, missing, transportRationPriority, rationSort, { includeStored: true });
      missing = cargoRes.left;
      fromCargo.push(...cargoRes.spent);
      cargoSpentAll.push(...cargoRes.spent);
    }

    results.push({
      actorUuid: hero.uuid,
      name: hero.name,
      spent: heroRes.spent,
      fromCargo,
      missing,
      ok: missing === 0
    });
  }

  // Списание фуража для упряжных / вьючных животных
  let fodderSpent = 0;
  let fodderDeferredToGm = 0;
  let fodderMissing = 0;
  let fodderLeft = summary?.fodderDays ?? 0;

  if (includeFodder && summary?.needsFodder && tr.horses > 0) {
    let needFodder = nDays;
    if (canUseCargo) {
      const fRes = await deductItemsFromActor(
        cargoActor,
        needFodder,
        item => (isFodderItem(item) ? 0 : -1),
        (a, b) => compareRu(a.item.name, b.item.name),
        { includeStored: true }
      );
      fodderSpent += needFodder - fRes.left;
      needFodder = fRes.left;
    } else if (!isGM && (summary?.fodderCargo ?? 0) > 0) {
      const coverCargo = Math.min(summary.fodderCargo, needFodder);
      fodderDeferredToGm += coverCargo;
      needFodder -= coverCargo;
    }
    if (needFodder > 0 && tr.fodderDays > 0) {
      const takeReserve = Math.min(tr.fodderDays, needFodder);
      if (isGM) {
        fodderSpent += takeReserve;
        needFodder -= takeReserve;
        await savePartyTransport({ ...tr, fodderDays: Math.max(0, tr.fodderDays - takeReserve) });
      } else {
        fodderDeferredToGm += takeReserve;
        needFodder -= takeReserve;
      }
    }
    fodderMissing = needFodder;
    const nextSummary = computeTransportSummary(getPartyTransport());
    fodderLeft = nextSummary?.fodderDays ?? 0;
  }

  const hungry = results.filter(r => r.missing > 0);
  const cargoUnitsSpent = cargoSpentAll.reduce((s, x) => s + x.count, 0);

  if (toChat) {
    const lines = results.map(r => {
      const ownStr = r.spent.map(s => `${s.name} ×${s.count}`).join(", ");
      const cgStr = r.fromCargo.map(s => `${s.name} ×${s.count}`).join(", ");
      const parts = [];
      if (ownStr) parts.push(ownStr);
      if (cgStr) parts.push(`из багажника: ${cgStr}`);
      const joined = parts.join("; ");
      if (r.ok) return `${r.name}: списано ${joined}.`;
      const missStr = `${r.missing} ${plural(r.missing, "день", "дня", "дней")}`;
      if (joined) return `${r.name}: списано ${joined}, не хватило на ${missStr} (голод!).`;
      return `${r.name}: нет пайков (не хватило на ${missStr} — голод!).`;
    });
    if (includeFodder && summary?.needsFodder && tr.horses > 0) {
      if (fodderMissing > 0) {
        lines.push(`Фураж (${tr.name}): списано ${fodderSpent} дн., не хватило ${fodderMissing} дн. — животные голодают!`);
      } else if (fodderDeferredToGm > 0) {
        lines.push(`Фураж (${tr.name}): в запасе ${fodderLeft} дн. (списание резерва ${fodderDeferredToGm} дн. подтверждает ведущий).`);
      } else {
        lines.push(`Фураж (${tr.name}): списано ${fodderSpent} дн. (осталось на ${fodderLeft} дн.).`);
      }
    }
    const subtitle = `${nDays} ${plural(nDays, "день", "дня", "дней")}${placeName ? ` · ${placeName}` : ""}`;
    await postCard({
      template: "systems/vedmak/templates/chat/alchemy.hbs",
      data: {
        title: tr ? `Припасы отряда · ${tr.name}` : "Походный провиант",
        subtitle,
        lines,
        buttons: []
      }
    });
  }

  return {
    days: nDays,
    results,
    cargoSpent: cargoSpentAll,
    cargoUnitsSpent,
    hungry,
    fodderSpent,
    fodderDeferredToGm,
    fodderMissing,
    fodderLeft,
    ok: hungry.length === 0 && fodderMissing === 0
  };
}

/** Переключить улучшение транспорта (установить бесплатно, купить за кроны или снять). */
export async function toggleTransportUpgrade(upgradeKey, { payCrowns = false, payerUuid = "" } = {}) {
  if (!game.user?.isGM) return refuse("Устанавливать улучшения транспорта может только ведущий.");
  const upg = TRANSPORT_UPGRADES[upgradeKey];
  if (!upg) return null;
  const tr = getPartyTransport({ includeInactive: true });
  if (!tr) return refuse("Сначала выберите транспорт отряда.");

  const has = tr.upgrades.includes(upgradeKey);
  if (has) {
    const nextUpgrades = tr.upgrades.filter(k => k !== upgradeKey);
    const nextMax = tr.baseHpMax + (nextUpgrades.includes("reinforcedHull") ? 25 : 0);
    const saved = await savePartyTransport({
      ...tr,
      upgrades: nextUpgrades,
      hp: Math.min(tr.hp, nextMax)
    });
    playSound("ui-click");
    ui.notifications?.info?.(`Улучшение «${upg.label}» снято.`);
    return saved;
  }

  if (payCrowns && upg.cost > 0) {
    const payer = payerUuid ? resolveActor(payerUuid) : null;
    if (!payer) return refuse("Выберите плательщика (героя или багажник) для покупки улучшения.");
    const have = Math.max(0, Math.floor(Number(payer.system?.money?.crowns ?? 0)));
    if (have < upg.cost) {
      return refuse(`У «${payer.name}» недостаточно крон (${have} из ${upg.cost} кр.).`);
    }
    await payer.update({ "system.money.crowns": have - upg.cost });
    playSound("ui-coin");
    await postCard(
      payer.type === "character" ? payer : null,
      `Улучшение транспорта: ${upg.label}`,
      `<p>На <b>${esc(tr.name)}</b> установлено улучшение <b>${esc(upg.label)}</b> (${esc(upg.effect)}).</p><p class="hint">Оплачено из кошелька «${esc(payer.name)}»: −${upg.cost} кр.</p>`,
      { subtitle: tr.name, icon: upg.icon, speaker: { alias: tr.name } }
    );
  } else {
    playSound("craft-forge");
  }

  const nextUpgrades = [...tr.upgrades, upgradeKey];
  const bonusHp = upgradeKey === "reinforcedHull" ? 25 : 0;
  const nextMax = tr.baseHpMax + (nextUpgrades.includes("reinforcedHull") ? 25 : 0);
  const saved = await savePartyTransport({
    ...tr,
    upgrades: nextUpgrades,
    hp: Math.min(nextMax, tr.hp + bonusHp)
  });
  ui.notifications?.info?.(`Установлено улучшение «${upg.label}» на «${tr.name}».`);
  return saved;
}

/** Изменить прочность транспорта на `delta` (или с учётом ПБ обшивки при уроне). */
export async function adjustTransportHp(delta, { useSp = false } = {}) {
  if (!game.user?.isGM) return refuse("Менять прочность транспорта может только ведущий.");
  const tr = getPartyTransport({ includeInactive: true });
  if (!tr) return null;
  const summary = computeTransportSummary(tr);
  let change = Math.round(Number(delta) || 0);
  if (useSp && change < 0) {
    const rawDmg = Math.abs(change);
    const pierced = Math.max(0, rawDmg - summary.sp);
    if (pierced <= 0) {
      ui.notifications?.info?.(`Обшивка «${tr.name}» (ПБ ${summary.sp}) выдержала удар на ${rawDmg}!`);
      return tr;
    }
    change = -pierced;
  }
  const nextHp = Math.max(0, Math.min(summary.hpMax, summary.hp + change));
  const saved = await savePartyTransport({ ...tr, hp: nextHp });
  playSound(change < 0 ? "damage-bashing" : "craft-forge");
  return saved;
}

/** Починка транспорта проверкой Ремесла (СЛ 14; с Кузнечным ларём — СЛ 12). */
export async function repairTransportWithSkill(actorOrUuid) {
  if (!game.user?.isGM) return refuse("Ремонтировать транспорт отряда может только ведущий.");
  const tr = getPartyTransport({ includeInactive: true });
  if (!tr) return refuse("Нет активного транспорта.");
  const summary = computeTransportSummary(tr);
  if (summary.hp >= summary.hpMax) {
    ui.notifications?.info?.(`«${tr.name}» не нуждается в ремонте (${summary.hp}/${summary.hpMax}).`);
    return null;
  }
  const actor = typeof actorOrUuid === "string" ? resolveActor(actorOrUuid) : actorOrUuid;
  if (!actor) return refuse("Выберите мастера для проверки Ремесла.");
  const dc = summary.hasToolRack ? 12 : 14;
  const res = await actor.rollSkill("crafting", {
    dc,
    skipDialog: false,
    subtitle: `Починка «${tr.name}»${summary.hasToolRack ? " (Кузнечный ларь: СЛ 12)" : ""}`
  });
  if (!res) return null;
  if (!res.success) {
    ui.notifications?.warn?.(`${actor.name} не справился с починкой «${tr.name}» (${res.total} против СЛ ${dc}).`);
    return { ok: false, roll: res, restored: 0 };
  }
  const margin = Math.max(0, (Number(res.total) || dc) - dc);
  const restored = Math.min(summary.hpMax - summary.hp, 5 + margin + (summary.hasToolRack ? 3 : 0));
  const nextHp = Math.min(summary.hpMax, summary.hp + restored);
  await savePartyTransport({ ...tr, hp: nextHp });
  playSound("craft-forge");
  await postCard(
    actor,
    `Починка транспорта: ${tr.name}`,
    `<p><b>${esc(actor.name)}</b> латает корпус (${res.total} против СЛ ${dc}): прочность <b>${summary.hp} → ${nextHp}/${summary.hpMax}</b> (+${restored}).</p>`,
    { subtitle: summary.hasToolRack ? "С Кузнечным ларём" : "Полевой ремонт", icon: "fa-solid fa-hammer" }
  );
  return { ok: true, roll: res, restored, hp: nextHp, hpMax: summary.hpMax };
}

/** Полная починка транспорта за кроны (2 кр. за 1 ед. прочности) или бесплатно силами ведущего. */
export async function repairTransportForCrowns({ payerUuid = "", crownsPerHp = 2, free = false } = {}) {
  if (!game.user?.isGM) return refuse("Ремонтировать транспорт отряда может только ведущий.");
  const tr = getPartyTransport({ includeInactive: true });
  if (!tr) return refuse("Нет активного транспорта.");
  const summary = computeTransportSummary(tr);
  const missing = Math.max(0, summary.hpMax - summary.hp);
  if (missing <= 0) {
    ui.notifications?.info?.(`«${tr.name}» уже в полном порядке.`);
    return null;
  }
  const cost = free ? 0 : Math.max(1, Math.round(missing * crownsPerHp));
  let payerName = "Ведущий";
  if (cost > 0) {
    const payer = payerUuid ? resolveActor(payerUuid) : null;
    if (!payer) return refuse("Выберите, кто оплачивает починку.");
    const have = Math.max(0, Math.floor(Number(payer.system?.money?.crowns ?? 0)));
    if (have < cost) {
      return refuse(`У «${payer.name}» не хватило крон на ремонт (${have} из ${cost} кр.).`);
    }
    await payer.update({ "system.money.crowns": have - cost });
    payerName = payer.name;
    playSound("ui-coin");
  }
  await savePartyTransport({ ...tr, hp: summary.hpMax });
  playSound("craft-forge");
  await postCard(
    null,
    `Ремонт завершён: ${tr.name}`,
    `<p>Прочность восстановлена: <b>${summary.hp} → ${summary.hpMax}/${summary.hpMax}</b> (+${missing}).${cost > 0 ? ` Оплачено («${esc(payerName)}»): <b>${cost} кр.</b>` : " Без оплаты."}</p>`,
    { subtitle: "Мастерская / обозники", icon: "fa-solid fa-wrench", speaker: { alias: tr.name } }
  );
  return { ok: true, restored: missing, cost, hp: summary.hpMax };
}
