// Быстрые сцены засад по биому карты Континента (PLAN 4.362):
// Связывает биомы `vedmak-map` / `CONTINENT_BIOMES` с шаблонными баттлмапами мира:
// открывает сцену, подгоняет её время суток и погоду под календарь, переносит партию на «Вход»
// и при необходимости запускает Конструктор столкновений с нужным биомом.

import { SYSTEM_ID, esc, normName, refuse, worldSetting } from "../util.mjs";
import { setWorldSetting } from "../core/sockets.mjs";
import { CONTINENT_BIOMES } from "./continent-geo.mjs";
import { syncAll as syncCalendarScenes } from "../calendar/scene-sync.mjs";
import { travelPartyToScene } from "./continent-bridge.mjs";

const { DialogV2 } = foundry.applications.api;

/** Расширенный список биомов для привязки боевых сцен (10 биомов Континента + 3 частых локации). */
export const AMBUSH_BIOMES = {
  road:      { label: "Тракт / Застава",                   keywords: /тракт|дорог|мост|перекр|застав|обочин|road|highway/i },
  forest:    { label: CONTINENT_BIOMES.forest.label,       keywords: /лес|рощ|чащ|перелес|опушк|forest|woods/i },
  brokilon:  { label: CONTINENT_BIOMES.brokilon.label,     keywords: /брокилон|пущ|древн|дриад|brokilon/i },
  swamp:     { label: CONTINENT_BIOMES.swamp.label,        keywords: /болот|топ|трясин|завод|swamp|marsh/i },
  mountains: { label: CONTINENT_BIOMES.mountains.label,    keywords: /гор|перевал|пещер|скал|ущел|mountain|cave|pass/i },
  coast:     { label: CONTINENT_BIOMES.coast.label,        keywords: /побереж|берег|мор|причал|корабл|скеллиг|coast|ship|port/i },
  toussaint: { label: CONTINENT_BIOMES.toussaint.label,    keywords: /туссент|виноград|сад|холм|помест|toussaint|vineyard/i },
  desert:    { label: CONTINENT_BIOMES.desert.label,       keywords: /пустын|корат|песк|оазис|пустош|desert|dunes/i },
  steppe:    { label: CONTINENT_BIOMES.steppe.label,       keywords: /степ|равнин|пол|луг|steppe|plains/i },
  taiga:     { label: CONTINENT_BIOMES.taiga.label,        keywords: /тайг|снег|зим|мороз|лед|taiga|snow|winter/i },
  jungle:    { label: CONTINENT_BIOMES.jungle.label,       keywords: /джунгл|каньон|зеррик|jungle|canyon/i },
  ruins:     { label: "Руины / Кладбище / Склеп",          keywords: /руин|кладбищ|склеп|погост|развалин|ruins|crypt/i },
  tavern:    { label: "Таверна / Постоялый двор / Город",  keywords: /таверн|корчм|двор|город|улиц|площад|tavern|inn|city/i }
};

export function getBiomeSceneMap() {
  const raw = worldSetting("biomeSceneMap", {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
}

/** Найти подходящую сцену мира для биома: явная привязка → флаг `flags.vedmak.biome` → имя сцены. */
export function resolveBiomeScene(biomeKey = "forest") {
  const key = AMBUSH_BIOMES[biomeKey] ? biomeKey : "forest";
  const map = getBiomeSceneMap();
  if (map[key]) {
    const byId = game.scenes?.get(map[key]);
    if (byId) return byId;
  }
  const byFlag = game.scenes?.find(s => s.getFlag?.(SYSTEM_ID, "biome") === key);
  if (byFlag) return byFlag;
  const kw = AMBUSH_BIOMES[key]?.keywords;
  if (kw) {
    const byName = game.scenes?.find(s => kw.test(s.name || ""));
    if (byName) return byName;
  }
  return null;
}

/** Создать готовую боевую сцену-заготовку по стандарту «Ведьмака» (2 м/кл, Вход, синхр. с календарём). */
export async function createDefaultBiomeScene(biomeKey = "forest", { realmName = "" } = {}) {
  if (!game.user?.isGM) return refuse("Создавать сцены может только ведущий.");
  const key = AMBUSH_BIOMES[biomeKey] ? biomeKey : "forest";
  const cfg = AMBUSH_BIOMES[key];
  const title = `Засада: ${cfg.label.split("(")[0].trim()}${realmName ? ` (${realmName})` : ""}`;

  let folder = game.folders.find(f => f.type === "Scene" && f.name === "Засады (Биомы)");
  if (!folder) {
    folder = await Folder.create({ name: "Засады (Биомы)", type: "Scene", color: "#4d3c28" }).catch(() => null);
  }

  const scene = await Scene.create({
    name: title,
    folder: folder?.id ?? null,
    width: 2400,
    height: 1600,
    padding: 0,
    backgroundColor: key === "swamp" ? "#1c241d" : key === "desert" ? "#3b2e1e" : key === "taiga" ? "#262d36" : "#1f241c",
    grid: { type: CONST.GRID_TYPES.SQUARE, size: 100, distance: 2, units: "м" },
    tokenVision: true,
    fog: { exploration: true },
    flags: { [SYSTEM_ID]: { biome: key, calendarSync: true } }
  });
  if (!scene) return null;

  // Создаём область «Вход» у левого края, чтобы travelPartyToScene сразу раскладывал отряд туда
  try {
    const lvlId = scene.initialLevel?.id ?? null;
    await scene.createEmbeddedDocuments("Region", [{
      name: "Вход",
      color: "#5ec7d4",
      ...(lvlId ? { levels: [lvlId] } : {}),
      shapes: [{ type: "rectangle", x: 300, y: 600, width: 400, height: 400 }],
      flags: { [SYSTEM_ID]: { entry: true } }
    }]);
  } catch (err) { console.warn("vedmak | createDefaultBiomeScene entry region:", err); }

  // Запоминаем новую сцену в карте биомов
  const next = getBiomeSceneMap();
  next[key] = scene.id;
  await setWorldSetting("biomeSceneMap", next);
  return scene;
}

/**
 * Быстро открыть сцену засады для биома:
 *  - подбирает привязанную сцену (или создаёт новую боевую сцену 2 м/кл);
 *  - синхронизирует время суток и погоду с календарём;
 *  - переносит партию на область «Вход» (если pullParty = true);
 *  - при openBuilder = true открывает Конструктор столкновений с выбранным биомом.
 */
export async function openBiomeAmbushScene({
  biomeKey = "forest",
  realmName = "",
  encounter = null,
  pullParty = true,
  autoCreate = false,
  openBuilder = true
} = {}) {
  if (!game.user?.isGM) return refuse("Запускать сцену засады может только ведущий.");
  const key = AMBUSH_BIOMES[biomeKey] ? biomeKey : "forest";
  const cfg = AMBUSH_BIOMES[key];

  let scene = resolveBiomeScene(key);
  if (!scene) {
    let shouldCreate = autoCreate;
    if (!shouldCreate) {
      shouldCreate = await DialogV2.confirm({
        window: { title: "Сцена засады не привязана", icon: "fa-solid fa-trees" },
        classes: ["vedmak", "vedmak-dialog"],
        content: `<p>Для биома <b>«${esc(cfg.label)}»</b> в мире ещё не найдена подходящая боевая сцена.</p>
          <p>Создать готовую сцену-заготовку <code>2 м/кл</code> с областью «Вход» и привязать её к этому биому?</p>`,
        yes: { label: "Создать и открыть" },
        no: { label: "Настроить привязку" },
        rejectClose: false
      });
      if (shouldCreate === false) {
        await openBiomeSceneConfigDialog();
        return null;
      }
      if (!shouldCreate) return null;
    }
    scene = await createDefaultBiomeScene(key, { realmName });
    if (!scene) return null;
  }

  // Включаем синхронизацию с календарём и обновляем темноту/погоду сцены
  if (!scene.getFlag?.(SYSTEM_ID, "calendarSync")) {
    await scene.setFlag(SYSTEM_ID, "calendarSync", true).catch(() => {});
  }
  await syncCalendarScenes().catch(() => {});

  if (pullParty) {
    await travelPartyToScene(scene);
  } else {
    await scene.view();
  }

  ui.notifications.info(`Сцена засады «${scene.name}» готова (время суток и погода синхронизированы с календарём).`);

  if (openBuilder) {
    const openFn = game.vedmak?.encounters?.open ?? game.vedmak?.encounter?.open;
    if (typeof openFn === "function") {
      const encBiome = CONTINENT_BIOMES[key] ? key : "forest";
      openFn({ biome: encBiome, encounter });
    }
  }
  return scene;
}

/** Диалог привязки биомов Континента к конкретным сценам мира. */
export async function openBiomeSceneConfigDialog() {
  if (!game.user?.isGM) return refuse("Настраивать привязку сцен к биомам может только ведущий.");
  const map = getBiomeSceneMap();
  const scenes = [...(game.scenes ?? [])].sort((a, b) => (a.name || "").localeCompare(b.name || "", "ru"));

  const rows = Object.entries(AMBUSH_BIOMES).map(([key, cfg]) => {
    const curId = map[key] || "";
    const autoScene = !curId ? resolveBiomeScene(key) : null;
    const opts = `<option value="">— автопоиск${autoScene ? ` (${esc(autoScene.name)})` : ""} —</option>`
      + scenes.map(s => `<option value="${esc(s.id)}"${s.id === curId ? " selected" : ""}>${esc(s.name)}</option>`).join("");
    return `<div class="form-group" style="display:grid;grid-template-columns:1.1fr 1fr;gap:8px;align-items:center;margin-bottom:6px">
      <label style="margin:0;font-size:12px">${esc(cfg.label)}</label>
      <select name="b_${esc(key)}">${opts}</select>
    </div>`;
  }).join("");

  const picked = await DialogV2.wait({
    window: { title: "Сцены засад по биомам Континента", icon: "fa-solid fa-map" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 580 },
    content: `<p class="hint" style="margin:0 0 10px">Привяжите шаблонные баттлмапы мира к биомам. При вызове «Сцена засады» с карты или из Походного журнала система откроет сцену, подгонит погоду/время и перенесёт отряд.</p>
      <div style="max-height:420px;overflow-y:auto;padding-right:4px">${rows}</div>`,
    buttons: [
      {
        action: "save",
        label: "Сохранить привязку",
        default: true,
        callback: (_e, btn) => {
          const out = {};
          for (const key of Object.keys(AMBUSH_BIOMES)) {
            const v = btn.form.elements[`b_${key}`]?.value || "";
            if (v) out[key] = v;
          }
          return out;
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!picked || picked === "cancel") return null;
  await setWorldSetting("biomeSceneMap", picked);
  ui.notifications.info("Привязка сцен засад к биомам сохранена.");
  return picked;
}
