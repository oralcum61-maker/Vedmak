// Плавное раскрытие и сворачивание карточек (FLIP + clip-path, перенесено из VtM20e):
// Анимация высоты перекладывала бы весь список на каждом кадре. Здесь раскладка меняется один раз:
// сама карточка открывается шторкой (clip-path), а видимые строки ниже едут на GPU (transform: translateY).
// Блоки <details> раскрываются плавно чистым CSS (styles/sheet.css, ::details-content).

import { motionOn as uiMotionOn } from "../util.mjs";

const EASE = "cubic-bezier(.4, 0, .2, 1)";
// Здесь строже, чем в остальном интерфейсе: и системная настройка «уменьшить движение» отключает анимацию
const motionOn = () => uiMotionOn() && !globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

function scrollRoot(el) {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if (o === "auto" || o === "scroll") return n;
    if (n.classList.contains("window-content")) return n;
  }
  return document.body;
}

function movers(el, root) {
  const out = [];
  const bottom = Math.min(innerHeight, root.getBoundingClientRect().bottom) + 40;
  for (let n = el; n && n !== root; n = n.parentElement) {
    for (let s = n.nextElementSibling; s; s = s.nextElementSibling) {
      if (s.hidden || s.offsetParent === null) continue;
      const r = s.getBoundingClientRect();
      if (r.top > bottom) break;
      out.push([s, r.top]);
    }
  }
  return out;
}

/**
 * Перевести карточку в состояние open плавно без рывков раскладки.
 * @param {HTMLElement} el
 * @param {boolean} open
 * @param {(open: boolean) => void} apply
 * @param {{duration?: number}} [o]
 */
export function smoothSet(el, open, apply, { duration = 220 } = {}) {
  if (!el) return apply(open);
  for (const a of el._vdSmooth ?? []) a.cancel();
  el._vdSmooth = [];
  if (!motionOn() || !el.isConnected || el.offsetParent === null) return apply(open);
  const root = scrollRoot(el);
  const list = movers(el, root);
  el.classList.add("vd-smooth-measure");
  const h0 = el.getBoundingClientRect().height;
  apply(open);
  const h1 = el.getBoundingClientRect().height;
  const after = list.map(([s]) => s.getBoundingClientRect().top);
  if (!open) apply(true);
  void el.offsetHeight;
  el.classList.remove("vd-smooth-measure");
  const dh = h1 - h0;
  if (Math.abs(dh) < 1) { if (!open) apply(false); return; }
  const track = a => (el._vdSmooth.push(a), a);
  const opt = { duration, easing: EASE };
  if (open) {
    track(el.animate([{ clipPath: `inset(0 0 ${dh}px 0)` }, { clipPath: "inset(0 0 0 0)" }], opt));
    list.forEach(([s, top], i) => {
      const d = top - after[i];
      if (Math.abs(d) >= 1) track(s.animate([{ transform: `translateY(${d}px)` }, { transform: "translateY(0)" }], opt));
    });
  } else {
    track(el.animate([{ clipPath: "inset(0 0 0 0)" }, { clipPath: `inset(0 0 ${-dh}px 0)` }], { ...opt, fill: "forwards" }));
    list.forEach(([s, top], i) => {
      const d = after[i] - top;
      if (Math.abs(d) >= 1) track(s.animate([{ transform: "translateY(0)" }, { transform: `translateY(${d}px)` }], { ...opt, fill: "forwards" }));
    });
    const anims = [...el._vdSmooth];
    Promise.all(anims.map(a => a.finished)).then(() => {
      el.classList.add("vd-smooth-measure");
      apply(false);
      void el.offsetHeight;
      el.classList.remove("vd-smooth-measure");
      for (const a of anims) a.cancel();
      el._vdSmooth = [];
    }, () => {});
  }
}

/** Переключить класс cls у карточки плавно; вернуть новое состояние. */
export function smoothToggleClass(el, cls, force) {
  const open = force ?? !el.classList.contains(cls);
  smoothSet(el, open, on => el.classList.toggle(cls, on));
  return open;
}
