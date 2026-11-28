// Колесо мыши по часам (PLAN 4.266): над цифрами часов — ±1 ч (с Shift — ±6 ч), над минутами — ±1 мин (с Shift — ±10).
// Шаги копятся: цифры меняются сразу, а мировое время сдвигается одним разом, когда колесо замерло, — без потока запросов.

import { advance, dateOf } from "./calendar.mjs";

const pad = n => String(n).padStart(2, "0");
const SETTLE_MS = 380;

/**
 * Повесить колесо на элемент с [data-time-wheel]: внутри него — [data-unit="3600"] (часы) и [data-unit="60"] (минуты).
 * @param {HTMLElement} root — корень части окна
 */
export function bindTimeWheel(root) {
  if (!game.user.isGM) return;
  const el = root.querySelector("[data-time-wheel]");
  if (!el) return;
  const hh = el.querySelector('[data-unit="3600"]'), mm = el.querySelector('[data-unit="60"]');
  let total = 0, timer = null;
  el.addEventListener("wheel", event => {
    event.preventDefault();
    event.stopPropagation();
    const unit = Number(event.target.closest("[data-unit]")?.dataset.unit) || 60;
    const mult = event.shiftKey ? (unit === 3600 ? 6 : 10) : 1;
    // Колесо с тачпада шлёт мелкие доли — считаем только направление
    const dir = (event.deltaY || event.deltaX) < 0 ? 1 : -1;
    total += dir * unit * mult;
    const d = dateOf(game.time.worldTime + total);
    if (hh) hh.textContent = pad(d.hour);
    if (mm) mm.textContent = pad(d.minute);
    el.classList.add("turning");
    clearTimeout(timer);
    timer = setTimeout(() => {
      const sec = total;
      total = 0;
      el.classList.remove("turning");
      if (sec) advance(sec);
    }, SETTLE_MS);
  }, { passive: false });
}
