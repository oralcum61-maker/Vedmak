// Слой 1 (ядро инфраструктуры): лёгкая шина точек расширения (pipelines) и реестр фича-блоков.
// Позволяет подключать опциональные модули без размазывания `if (*Enabled())` по ядру.

const FEATURES = new Map();
const PIPELINES = new Map();

/** Зарегистрировать описание фича-блока (идемпотентно по id). */
export function registerFeature(def) {
  if (!def?.id) return def;
  FEATURES.set(def.id, def);
  if (def.pipelines) {
    for (const [point, fn] of Object.entries(def.pipelines)) {
      registerPipeline(point, fn, { id: def.id, enabled: def.enabled });
    }
  }
  return def;
}

/** Получить все зарегистрированные фича-блоки. */
export const registeredFeatures = () => [...FEATURES.values()];

/** Подключить обработчик к точке расширения (например, "actor.derived", "camp.rest", "ui.gmToolbar"). */
export function registerPipeline(point, fn, { id = "", priority = 100, enabled = null } = {}) {
  if (!point || typeof fn !== "function") return;
  let list = PIPELINES.get(point);
  if (!list) PIPELINES.set(point, list = []);
  if (id) {
    const idx = list.findIndex(x => x.id === id);
    if (idx >= 0) list.splice(idx, 1);
  }
  list.push({ id, priority, enabled, fn });
  list.sort((a, b) => a.priority - b.priority);
}

/** Синхронно прогнать точку расширения (для prepareDerivedData и синхронных расчётов). */
export function runPipelineSync(point, ctx) {
  const list = PIPELINES.get(point);
  if (!list?.length) return ctx;
  for (const h of list) {
    if (h.enabled && !h.enabled()) continue;
    h.fn(ctx);
  }
  return ctx;
}

/** Асинхронно прогнать точку расширения (для привала, тиков календаря, после урона). */
export async function runPipeline(point, ctx) {
  const list = PIPELINES.get(point);
  if (!list?.length) return ctx;
  for (const h of list) {
    if (h.enabled && !h.enabled()) continue;
    await h.fn(ctx);
  }
  return ctx;
}

/** Собрать UI-слоты (кнопки, бейджи, вкладки) со всех активных блоков. */
export function collectSlots(point, ctx) {
  const out = [];
  runPipelineSync(point, { ...ctx, push: item => { if (item) out.push(item); } });
  return out;
}
