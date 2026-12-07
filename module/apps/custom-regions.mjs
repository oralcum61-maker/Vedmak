// Свои регионы Дурной славы (PLAN 4.303): ведущий дописывает к регионам Континента города, баронства, острова своей
// кампании. Хранятся настройкой мира customWantedRegions — [{ key, label }]; в общий список WANTED_REGIONS их вносит
// applyCustomWantedRegions (map/continent-geo.mjs) при загрузке и при каждой правке настройки.

import { SYSTEM_ID, renderTemplate } from "../util.mjs";
import { setWorldSetting } from "../core/sockets.mjs";

const { DialogV2 } = foundry.applications.api;
const BLANK_ROWS = 4;

/** Свои регионы из настройки мира. */
export function customWantedRegions() {
  try {
    const list = game.settings.get(SYSTEM_ID, "customWantedRegions")?.list;
    return Array.isArray(list) ? list.filter(r => r?.key && r?.label) : [];
  } catch { return []; }
}

/**
 * Окно правки своих регионов: строка — регион; новое название в пустой строке — новый регион, стёртое — регион убран
 * (Дурная слава персонажей в нём остаётся в данных и вернётся, если регион завести снова под тем же ключом).
 * Возвращает ключ первого добавленного региона или null.
 */
export async function editCustomWantedRegions() {
  if (!game.user.isGM) return null;
  const current = customWantedRegions();
  const rows = [...current.map(r => ({ key: r.key, label: r.label })), ...Array.from({ length: BLANK_ROWS }, () => ({ key: "", label: "" }))];
  const content = await renderTemplate("systems/vedmak/templates/dialog/wanted/custom-regions.hbs", { rows, count: current.length });
  const result = await DialogV2.wait({
    window: { title: "Свои регионы Дурной славы", icon: "fa-solid fa-map-location-dot" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 420 },
    content,
    buttons: [
      {
        action: "save", label: "Сохранить", default: true,
        callback: (_e, btn) => [...btn.form.querySelectorAll("input[data-region-row]")]
          .map(el => ({ key: el.dataset.key || "", label: el.value.trim().slice(0, 60) }))
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!Array.isArray(result)) return null;
  const seen = new Set();
  let added = null;
  const list = [];
  for (const r of result) {
    if (!r.label) continue;
    const key = r.key || `cr_${foundry.utils.randomID(8).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!r.key && !added) added = key;
    list.push({ key, label: r.label });
  }
  const same = list.length === current.length && list.every((r, i) => r.key === current[i].key && r.label === current[i].label);
  if (!same) await setWorldSetting("customWantedRegions", { list });
  return added;
}
