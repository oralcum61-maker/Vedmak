// Выпадающие списки (PLAN 4.303): облик — шаблон styles/core/select.css; здесь — включение своей плашки раскрытого
// списка (appearance: base-select) без скачка ширины.
//
// У base-select ширина «по содержимому» идёт за ВЫБРАННЫМ пунктом, у обычного списка — за самым длинным. Поэтому
// при первом наведении или фокусе список меряется в обычном виде: если он стоял «по содержимому», его ширина
// закрепляется (min-width: min(Npx, 100%) — в узком окне он по-прежнему ужимается), и только потом ставится класс
// vd-bs. Закрытый список в обоих видах выглядит одинаково — подмена незаметна. Без поддержки base-select (Firefox,
// Safari) ничего не делается: остаётся системное окно в тёмных цветах шаблона.

const DONE = new WeakSet();

/** Нужна ли списку своя плашка: одиночный выбор, не скрытый (выбор поверх карточки жизненного пути и т. п.). */
function eligible(el) {
  if (!(el instanceof HTMLSelectElement) || DONE.has(el)) return false;
  if (el.multiple || el.size > 1) return false;
  if (!el.isConnected || !el.closest("body.system-vedmak")) return false;
  return getComputedStyle(el).opacity !== "0";
}

/** Закрепить ширину «по содержимому» и включить base-select. */
export function upgradeSelect(el) {
  if (!eligible(el)) return false;
  DONE.add(el);
  const width = el.getBoundingClientRect().width;
  if (width > 0) {
    // Естественная ширина обычного списка — по самому длинному пункту
    const saved = el.style.cssText;
    el.style.setProperty("width", "auto", "important");
    el.style.setProperty("flex", "none", "important");
    el.style.setProperty("min-width", "0", "important");
    el.style.setProperty("max-width", "none", "important");
    const natural = el.getBoundingClientRect().width;
    el.style.cssText = saved;
    if (Math.abs(natural - width) <= 1.5) el.style.minWidth = `min(${Math.ceil(width)}px, 100%)`;
  }
  el.classList.add("vd-bs");
  return true;
}

let registered = false;

/** Слушатели на документе: наведение мыши и фокус с клавиатуры (до открытия списка). */
export function registerSelectUi() {
  if (registered) return;
  registered = true;
  if (!globalThis.CSS?.supports?.("appearance", "base-select")) return;
  const onEvent = ev => {
    const el = ev.target;
    if (el?.tagName === "SELECT") upgradeSelect(el);
  };
  document.addEventListener("pointerover", onEvent, { capture: true, passive: true });
  document.addEventListener("focusin", onEvent, { capture: true, passive: true });
}
