// Контейнеры инвентаря (PLAN 4.313): положить вещь в сумку, рюкзак или сундук персонажа, достать, выбрать контейнер.
// Логика веса и «что контейнер» — config/containers.mjs.

import { isContainer, containerOf, containerContents, fitsSize, SIZE_SHORT, containerPreset, containerUntouched } from "../config/containers.mjs";
import { CONCEALMENT } from "../config/items.mjs";
import { esc, refuse } from "../util.mjs";

const { DialogV2 } = foundry.applications.api;
const kg = v => `${Math.round(v * 10) / 10} кг`;

/** Контейнеры актёра, кроме `except` (саму вещь в себя не кладут). */
export function actorContainers(actor, except = null) {
  return (actor?.items ?? []).filter(i => isContainer(i) && i.id !== except?.id && !i.system?.inside);
}

/**
 * Положить вещь в контейнер. Нельзя: в себя, контейнер в контейнер, сверх вместимости.
 * Вещь снимается с себя (из рук) и берёт «при себе / нет» у контейнера.
 */
export async function putInto(actor, item, container) {
  if (!actor?.isOwner) return refuse("Вещи этого персонажа вам не принадлежат.");
  if (!item || !container || item.parent !== actor || container.parent !== actor) return null;
  if (item.id === container.id) return null;
  if (!isContainer(container)) return refuse(`«${container.name}» — не контейнер. Включите «Контейнер» в его свойствах.`);
  if (container.system?.inside) return refuse("Нельзя класть вещи в контейнер, уже лежащий внутри другого контейнера.");
  if (isContainer(item) && containerContents(item, actor).items.length) {
    return refuse(`В «${item.name}» лежат вещи: контейнер с вещами в другой контейнер не кладут.`);
  }
  if (containerOf(item, actor)?.id === container.id) return null;
  // Размер (PLAN 4.332): «Скрытность» вещи против предела контейнера — сундук для крупного, карман для мелочи
  if (!fitsSize(item, container)) {
    const max = container.system.container?.maxSize;
    const sz = CONCEALMENT[item.system?.concealment]?.label ?? "Не спрятать";
    return refuse(`«${item.name}» не влезет в «${container.name}»: туда кладут вещи ${SIZE_SHORT[max] ?? ""}, а у неё размер «${sz}».`);
  }
  const cap = Number(container.system.container?.capacity) || 0;
  if (cap > 0) {
    const w = (Number(item.system.weight) || 0) * (item.system.quantity ?? 1);
    const { raw } = containerContents(container, actor);
    if (raw + w > cap + 1e-6) {
      return refuse(`В «${container.name}» не влезет: внутри ${kg(raw)} из ${kg(cap)}, а «${item.name}» весит ${kg(w)}.`);
    }
  }
  await item.update({ "system.inside": container.id, "system.equipped": false, "system.stored": false });
  return item;
}

/** Достать вещь из контейнера — к остальным вещам персонажа. */
export async function takeOut(actor, item) {
  if (!actor?.isOwner || !item?.system?.inside) return null;
  await item.update({ "system.inside": "" });
  return item;
}

/** «Положить в…»: выбрать контейнер кнопкой. */
export async function chooseContainer(actor, item) {
  const list = actorContainers(actor, item);
  if (!list.length) return refuse("У персонажа нет сумок, рюкзаков и сундуков — сначала добавьте контейнер в снаряжение.");
  const current = containerOf(item, actor);
  const buttons = list.map(c => {
    const { raw } = containerContents(c, actor);
    const cap = Number(c.system.container?.capacity) || 0;
    return {
      action: c.id,
      label: `${esc(c.name)} · ${cap ? `${kg(raw)} / ${kg(cap)}` : kg(raw)}${c.system.stored ? " · не при себе" : ""}`,
      default: false,
      disabled: current?.id === c.id
    };
  });
  if (current) buttons.push({ action: "__out", label: `Достать из «${esc(current.name)}»` });
  const pick = await DialogV2.wait({
    window: { title: `Куда положить «${item.name}»` },
    classes: ["vedmak", "vedmak-dialog", "vd-container-pick"],
    content: `<p class="hint">Вес вещей внутри считается с поправкой контейнера; контейнер «не при себе» уносит их вес целиком.</p>`,
    buttons,
    rejectClose: false
  });
  if (!pick) return null;
  if (pick === "__out") return takeOut(actor, item);
  const c = actor.items.get(pick);
  return c ? putInto(actor, item, c) : null;
}

/** Хуки: удалили контейнер — его вещи остаются у персонажа; вещь пришла с чужим контейнером — ссылка снимается. */
export function registerContainerHooks() {
  Hooks.on("deleteItem", (item, _options, userId) => {
    if (userId !== game.user?.id || !isContainer(item) || !item.parent) return;
    const actor = item.parent;
    const upd = actor.items.filter(i => i.system?.inside === item.id).map(i => ({ _id: i.id, "system.inside": "" }));
    if (upd.length) actor.updateEmbeddedDocuments("Item", upd);
  });
  Hooks.on("preCreateItem", item => {
    const inside = item.system?.inside;
    if (inside && !item.parent?.items?.get(inside)) item.updateSource({ "system.inside": "" });
    // Ёмкость по описанию (PLAN 4.332): старая копия «Мешка» или «Сундука» без настроек получает вместимость и размер
    const preset = item.type === "gear" && containerUntouched(item.system?.container) ? containerPreset(item) : null;
    if (preset) item.updateSource({ "system.container.mode": "on", "system.container.capacity": preset.capacity, "system.container.maxSize": preset.maxSize });
  });
  // Надеть или взять в руки вещь из сумки или «не при себе» — она сама выходит из сумки и становится «при себе» (лист, худ, лист предмета — любой путь)
  Hooks.on("preUpdateItem", (item, changes) => {
    if (foundry.utils.getProperty(changes, "system.equipped") === true) {
      if (item.system?.inside) foundry.utils.setProperty(changes, "system.inside", "");
      if (item.system?.stored) foundry.utils.setProperty(changes, "system.stored", false);
    }
  });
}
