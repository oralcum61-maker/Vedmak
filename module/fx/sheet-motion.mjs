// Движение в листах (PLAN 4.67, 4.73 + живые микроанимации):
// Смена вкладки, шкалы ПЗ/Вын/Токсичности, вспышка числа, монеты Удачи, насечки надёжности оружия и брони,
// новые состояния и критические ранения. Включается только на само изменение у того же актора — лист не мигает
// от посторонних правок. Выключено при vd-no-anim («Оживший интерфейс» или системное «меньше движения»).
//
// Всё — через Web Animations (element.animate): старт без принудительного пересчёта раскладки.

import { motionOn } from "../util.mjs";

const EASE = "cubic-bezier(.2, .8, .2, 1)";
const BACK = "cubic-bezier(.2, .8, .2, 1.35)";

/** Новая вкладка проявляется со сдвигом. */
export function animateTab(root, group, tab) {
  if (!motionOn() || !root) return;
  const el = root.querySelector(`.tab[data-group="${group}"][data-tab="${tab}"]`);
  el?.animate([{ opacity: 0, translate: "0 8px" }, { opacity: 1, translate: "0 0" }], { duration: 240, easing: EASE });
}

const ROWS = ".rv, .vm-vital";
const KEYS = ["hp", "sta", "tox"];

/** Монеты Удачи в левой колонке: потраченная мягко переворачивается и тухнет, восстановленная вспыхивает золотом. */
function animateLuckCoins(root, prev, on) {
  const dots = [...root.querySelectorAll(".vd-rail .rail-luck .dots .dot")];
  const next = dots.map(d => d.classList.contains("on"));
  if (!on || !prev || prev.length !== next.length) return next;
  let gainIdx = 0;
  let lossIdx = 0;
  for (let i = 0; i < next.length; i++) {
    if (next[i] === prev[i]) continue;
    const el = dots[i];
    if (next[i]) {
      // Восстановленная монета: золотой отблеск каскадом
      el.animate([
        { transform: "scale(.55)", filter: "brightness(1.9)", boxShadow: "0 0 12px rgba(248, 224, 144, .95)" },
        { transform: "scale(1.28)", filter: "brightness(1.45)", boxShadow: "0 0 10px rgba(232, 201, 122, .8)", offset: 0.48 },
        { transform: "scale(1)", filter: "none", boxShadow: "" }
      ], { duration: 480, delay: gainIdx * 35, easing: BACK });
      gainIdx++;
    } else {
      // Потраченная монета: переворот и гаснущая искра латуни
      el.animate([
        { transform: "scaleX(1) scale(1.12)", boxShadow: "0 0 10px rgba(232, 201, 122, .8)" },
        { transform: "scaleX(0) scale(.92)", boxShadow: "0 0 4px rgba(184, 67, 44, .5)", offset: 0.45 },
        { transform: "scaleX(1) scale(1)", boxShadow: "" }
      ], { duration: 380, delay: lossIdx * 45, easing: "ease-in-out" });
      lossIdx++;
    }
  }
  return next;
}

/** Насечки надёжности оружия и брони: при износе вспыхивает оранжевая искра, при починке — стальной блеск. */
function animateNotches(root, prev, on) {
  const next = {};
  const groups = [
    ...root.querySelectorAll(".atk-row[data-item-id] .vd-notches"),
    ...root.querySelectorAll(".gear-item[data-item-id] .notches")
  ];
  for (const box of groups) {
    const item = box.closest("[data-item-id]");
    const id = item?.dataset?.itemId;
    if (!id) continue;
    const isGear = box.classList.contains("notches");
    const key = `${isGear ? "g" : "c"}:${id}`;
    const segs = [...box.querySelectorAll("i")];
    const states = segs.map(i => (isGear ? i.classList.contains("on") : !i.classList.contains("off")));
    next[key] = states;
    const was = prev?.[key];
    if (!on || !was || was.length !== states.length) continue;
    let sparkIdx = 0;
    for (let i = 0; i < states.length; i++) {
      if (states[i] === was[i]) continue;
      const seg = segs[i];
      if (!states[i]) {
        // Износ: короткая искра выщербленной стали
        seg.animate([
          { transform: "scaleY(1.4)", background: "#ffb57a", boxShadow: "0 0 9px rgba(255, 130, 60, .95)" },
          { transform: "scaleY(1.1)", background: "#b8432c", boxShadow: "0 0 5px rgba(184, 67, 44, .65)", offset: 0.4 },
          { transform: "scaleY(1)", background: "", boxShadow: "" }
        ], { duration: 520, delay: sparkIdx * 28, easing: "ease-out" });
      } else {
        // Починка: холодный блеск свежезакалённой стали
        seg.animate([
          { transform: "scaleY(.6)", background: "#fffdf6", boxShadow: "0 0 10px rgba(255, 250, 235, .95)" },
          { transform: "scaleY(1.25)", background: "#f6f1e6", boxShadow: "0 0 7px rgba(232, 224, 206, .75)", offset: 0.45 },
          { transform: "scaleY(1)", background: "", boxShadow: "" }
        ], { duration: 460, delay: sparkIdx * 24, easing: BACK });
      }
      sparkIdx++;
    }
  }
  return next;
}

/** ПЗ брони по частям тела на кукле: при пробитии вспыхивает багровым, при починке — светлой сталью. */
function animateArmor(root, prev, on) {
  const next = {};
  for (const loc of root.querySelectorAll(".combat-block .armor-loc")) {
    const nm = loc.querySelector(".nm")?.textContent?.trim();
    const b = loc.querySelector(".sp b");
    const bar = loc.querySelector(".sp .bar > span");
    if (!nm || !b) continue;
    const val = Number(b.textContent);
    const pct = parseFloat(bar?.style?.width) || 0;
    next[nm] = { val, pct };
    const was = prev?.[nm];
    if (!on || !was || !Number.isFinite(val) || was.val === val) continue;
    const good = val > was.val;
    if (bar && was.pct !== pct) {
      bar.animate([{ width: `${was.pct}%` }, { width: `${pct}%` }], { duration: 460, easing: EASE });
    }
    b.animate([
      { transform: "scale(1.32)", color: good ? "#eef6e4" : "#ff9b85", textShadow: good ? "0 0 8px rgba(230,245,210,.85)" : "0 0 8px rgba(224,96,74,.9)" },
      { transform: "scale(1)", color: "", textShadow: "" }
    ], { duration: 560, easing: EASE });
  }
  return next;
}

/** Новые плашки состояний в колонке и новые критические ранения: мягкий въезд и короткий багровый контур. */
function animateBadges(root, prev, on) {
  const railEls = [...root.querySelectorAll(".vd-rail .rail-states .state-line")];
  const woundEls = [...root.querySelectorAll(".combat-block.wounds .wound[data-item-id]")];
  const statusEls = [...root.querySelectorAll(".combat-block [data-action='toggleStatus'].active, .combat-block .status-btn.active")];
  const next = {
    rail: railEls.map(e => e.textContent.trim()),
    wounds: woundEls.map(e => e.dataset.itemId),
    statuses: statusEls.map(e => e.dataset.status || e.textContent.trim())
  };
  if (!on || !prev) return next;
  const oldRail = new Set(prev.rail ?? []);
  for (const el of railEls) {
    if (!oldRail.has(el.textContent.trim())) {
      el.animate([
        { opacity: 0, transform: "translateX(-10px) scale(.96)", boxShadow: "0 0 12px rgba(224, 96, 74, .65)" },
        { opacity: 1, transform: "none", boxShadow: "" }
      ], { duration: 380, easing: BACK });
    }
  }
  const oldWounds = new Set(prev.wounds ?? []);
  for (const el of woundEls) {
    if (!oldWounds.has(el.dataset.itemId)) {
      el.animate([
        { opacity: 0, transform: "translateY(-8px)", boxShadow: "inset 0 0 0 1px rgba(224, 96, 74, .85), 0 0 14px rgba(184, 67, 44, .5)" },
        { opacity: 1, transform: "none", boxShadow: "" }
      ], { duration: 480, easing: EASE });
    }
  }
  const oldStatuses = new Set(prev.statuses ?? []);
  for (const el of statusEls) {
    const k = el.dataset.status || el.textContent.trim();
    if (!oldStatuses.has(k)) {
      el.animate([
        { transform: "scale(.88)", boxShadow: "0 0 12px rgba(232, 201, 122, .65)" },
        { transform: "scale(1.06)", offset: 0.45 },
        { transform: "scale(1)", boxShadow: "" }
      ], { duration: 420, easing: BACK });
    }
  }
  return next;
}

/**
 * Шкалы листа и худа, монеты Удачи, насечки надёжности, броня и новые состояния:
 * анимирует только фактические изменения у того же актора.
 * @param {object} app — лист или худ
 * @param {HTMLElement} root
 * @param {string} actorId
 */
export function animateVitals(app, root, actorId) {
  if (!root) return;
  const on = motionOn();
  if (!on) {
    app._vdVitals = null;
    return;
  }
  const sameActor = app._vdVitals?.actorId === actorId;
  const prev = sameActor ? app._vdVitals.values : null;
  const values = {};
  for (const row of root.querySelectorAll(ROWS)) {
    const key = KEYS.find(k => row.classList.contains(k));
    // Дуга медальона худа (PLAN 4.123) — не внутри строки, а рядом: ищем по ключу
    const arc = row.classList.contains("vh-clamp") ? root.querySelector(`.vh-arc.${key}`) : null;
    const fill = arc ?? row.querySelector(".fill:not(.extra), .vh-tube .f, .vm-tube .f");
    const num = row.querySelector("input[type='number'], .vh-num b");
    if (!key || !fill) continue;
    // Значения — из разметки (style и value), без чтения раскладки
    const pct = arc ? parseFloat(arc.style.strokeDasharray) || 0 : parseFloat(fill.style.width) || 0;
    const value = Number(num?.value ?? num?.textContent);
    values[key] = { pct, value };
    const was = prev?.[key];
    if (!was || !on) continue;
    if (was.pct !== pct && arc) {
      arc.animate([{ strokeDasharray: `${was.pct} 400` }, { strokeDasharray: `${pct} 400` }], { duration: 520, easing: EASE });
    } else if (was.pct !== pct) {
      fill.animate([{ width: `${was.pct}%` }, { width: `${pct}%` }], { duration: 520, easing: EASE });
      if (pct < was.pct && key !== "tox") {
        const lag = document.createElement("span");
        lag.className = "vd-lag";
        lag.style.left = `${pct}%`;
        lag.style.width = `${was.pct - pct}%`;
        fill.parentElement.append(lag);
        lag.animate([{ opacity: 0.85 }, { opacity: 0.85, offset: 0.25 }, { opacity: 0 }], { duration: 880, easing: "ease-in" })
          .finished.then(() => lag.remove(), () => lag.remove());
      }
    }
    if (num && Number.isFinite(was.value) && Number.isFinite(value) && was.value !== value) {
      // У токсичности рост — плохо; у ПЗ и Вын — хорошо
      const good = key === "tox" ? value < was.value : value > was.value;
      const glow = good ? "0 0 10px rgba(180, 199, 156, .9)" : "0 0 10px rgba(224, 96, 74, .9)";
      num.animate([{ scale: 1.3, color: good ? "#cfe8b0" : "#ffb09a", textShadow: glow }, {}], { duration: 650, easing: EASE });
    }
  }
  const luckDots = animateLuckCoins(root, sameActor ? app._vdVitals.luckDots : null, on);
  const notches = animateNotches(root, sameActor ? app._vdVitals.notches : null, on);
  const armor = animateArmor(root, sameActor ? app._vdVitals.armor : null, on);
  const badges = animateBadges(root, sameActor ? app._vdVitals.badges : null, on);
  app._vdVitals = {
    actorId,
    values: Object.keys(values).length ? values : prev ?? {},
    luckDots: luckDots.length ? luckDots : (sameActor ? app._vdVitals.luckDots : []),
    notches: Object.keys(notches).length ? { ...(sameActor ? app._vdVitals.notches : {}), ...notches } : (sameActor ? app._vdVitals.notches : {}),
    armor: Object.keys(armor).length ? { ...(sameActor ? app._vdVitals.armor : {}), ...armor } : (sameActor ? app._vdVitals.armor : {}),
    badges
  };
}
