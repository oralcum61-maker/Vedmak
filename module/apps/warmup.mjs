// Прогрев «первого раза» (PLAN 4.174, 4.176, 4.284).
// 1. Сначала (через 1.5 с после входа, если пользователь ещё не открыл лист) тихо прогревается шаблон и шейдеры
//    листа персонажа (и у ведущего — листа чудовища), чтобы первое настоящее открытие листа шло как повторное.
// 2. Затем в простое по 2 картинки за тик раскодируются только базовые стили листов/худа, значки состояний и
//    значки предметов своих персонажей (без тяжелых текстур календаря/поселений/экрана ведущего), приостанавливаясь,
//    пока открыт настоящий лист актора — чтобы прогрев никогда не мешал пользователю.

import { SYSTEM_ID } from "../util.mjs";

const seen = new Set();

/** Стили редких окон, чьи текстуры не стоит раскодировать при входе в мир. */
const SKIP_STYLES = /(calendar|settlement|army|realm-sheet|gm-screen|vedmak-rare\.min)\.css/i;
/** Фактуры, не нужные на стартовом экране / базовом листе персонажа (грузятся по требованию при открытии своих окон). */
const SKIP_TEXTURES = /(?:^|\/)(paper-fiber|paper-crease|stains|steel-plate|steel-brushed)\.webp$/i;

/** Дождаться простоя браузера (или 2 с, если простоя нет). */
export const idle = () => new Promise(resolve =>
  (window.requestIdleCallback ?? (fn => setTimeout(fn, 50)))(() => resolve(), { timeout: 2000 }));

/** Открыт ли сейчас настоящий лист актора (не прогревочный) или карта Континента. */
const realSheetOpen = () => !!(
  document.querySelector(".application.vedmak.actor:not(.vd-prewarm)")
  || document.querySelector("#vedmak-continent-curtain.open")
);

/** Картинки из базовых стилей системы (листы, диалоги, худ). Шрифты, data: и редкие окна — мимо. */
function cssImages() {
  const out = [];
  const walk = (rules, base) => {
    for (const rule of rules) {
      if (rule.cssRules) walk(rule.cssRules, base);
      if (!rule.style) continue;
      for (const m of rule.style.cssText.matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
        const raw = m[1];
        if (/^(?:#|%23|data:)|\.(woff2?|ttf|otf)$/i.test(raw) || SKIP_TEXTURES.test(raw)) continue;
        try { out.push(new URL(raw, base).href); } catch { /* битый адрес — мимо */ }
      }
    }
  };
  for (const sheet of document.styleSheets) {
    if (!sheet.href?.includes(`systems/${SYSTEM_ID}/`) || SKIP_STYLES.test(sheet.href)) continue;
    try { walk(sheet.cssRules, sheet.href); } catch { /* чужой источник — правила закрыты */ }
  }
  return out;
}

/** Значки состояний и картинки персонажей игрока: их предметы и эффекты (вкладки листа, списки худа). */
function gameImages() {
  const out = (CONFIG.statusEffects ?? []).map(s => s.img ?? s.icon);
  const mine = game.user.isGM
    ? [game.user.character, ...(canvas.scene?.tokens.map(t => t.actor) ?? [])].filter(a => a?.type === "character").slice(0, 6)
    : game.actors.filter(a => a.isOwner && a.type === "character");
  for (const a of mine) {
    out.push(a.img);
    for (const i of a.items) out.push(i.img);
    for (const e of a.effects) out.push(e.img);
  }
  return out.filter(Boolean).map(src => { try { return new URL(src, document.baseURI).href; } catch { return null; } }).filter(Boolean);
}

async function decode(urls, perIdle = 2) {
  const list = urls.filter(u => !seen.has(u) && seen.add(u));
  for (let i = 0; i < list.length; i += perIdle) {
    await idle();
    // Не конкурируем с открытым листом: ждём немного, чтобы не тормозить прокрутку и вкладки
    if (realSheetOpen()) await new Promise(r => setTimeout(r, 400));
    await Promise.all(list.slice(i, i + perIdle).map(src => {
      const img = new Image();
      img.decoding = "async";
      img.src = src;
      return img.decode().catch(() => {});
    }));
  }
  return list.length;
}

/**
 * Лист актора — один раз невидимо (PLAN 4.176): прогревает шаблоны Handlebars, компиляцию стилей и шейдеров GPU.
 * Пропускает прогрев, если вкладка скрыта или настоящий лист уже открыт игроком.
 */
/** Дождаться двух кадров отрисовки или страховочного таймаута (если вкладка ушла в фон и rAF остановлен). */
const waitFramesOrTimeout = (ms = 500) => new Promise(resolve => {
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(fallback);
    resolve();
  };
  const fallback = setTimeout(finish, ms);
  requestAnimationFrame(() => requestAnimationFrame(finish));
});

async function prewarmActorType(type) {
  if (document.hidden || realSheetOpen()) return null;
  const owned = a => a?.type === type && a.testUserPermission(game.user, "OBSERVER");
  const actor = [game.user.character, ...(canvas?.scene?.tokens.map(t => t.actor) ?? []), ...game.actors].find(owned);
  if (!actor) return null;
  await idle();
  if (document.hidden || realSheetOpen()) return null;
  const sheet = new actor.sheet.constructor({ document: actor, id: `vd-prewarm-${type}-{id}`, classes: ["vd-prewarm"] });
  try {
    await sheet.render({ force: true });
    await waitFramesOrTimeout(500);
    await new Promise(resolve => setTimeout(resolve, 250));
  } catch { /* прогрев не обязателен */ } finally {
    try {
      if (sheet.rendered || sheet.element) await sheet.close({ animate: false });
    } catch { /* прогрев не обязателен */ }
    if (actor.apps) {
      for (const [k, app] of Object.entries(actor.apps)) {
        if (app === sheet) delete actor.apps[k];
      }
    }
    sheet.element?.remove?.();
  }
  return actor.name;
}

const preloadedSceneIds = new Set();
let scenePreloadActive = false;

/**
 * Бережный фоновый прелоад сцен из панели навигации (для Radmin VPN):
 * пока партия играет на текущей сцене, тихо (по 1 сцене за раз, в простое, с паузами)
 * подгружает текстуры до 3 ближайших навигационных сцен — переключение ведущим становится почти мгновенным!
 */
async function preloadNavigationScenes(maxCount = 3) {
  if (scenePreloadActive || !game?.scenes?.preload) return 0;
  scenePreloadActive = true;
  let loaded = 0;
  try {
    const candidates = game.scenes.contents
      .filter(s => s.navigation && !s.active && s.id !== canvas?.scene?.id && !preloadedSceneIds.has(s.id))
      .sort((a, b) => (a.navOrder ?? 0) - (b.navOrder ?? 0))
      .slice(0, maxCount);
    for (const sc of candidates) {
      await idle();
      while (document.hidden || realSheetOpen()) {
        await new Promise(r => setTimeout(r, 1500));
      }
      if (sc.active || preloadedSceneIds.has(sc.id)) continue;
      preloadedSceneIds.add(sc.id);
      try {
        await game.scenes.preload(sc.id, false);
        loaded++;
      } catch { /* прелоад необязателен */ }
      // Мягкая пауза между сценами, чтобы не забивать канал Radmin VPN ведущего
      await new Promise(r => setTimeout(r, 2600));
    }
  } finally {
    scenePreloadActive = false;
  }
  return loaded;
}

/** Запустить прогрев после входа в мир: с рандомным джиттером (для Radmin VPN), сначала лист, затем иконки, затем сцены навигации. */
export function startWarmup() {
  const jitterMs = 1800 + Math.round(Math.random() * 4200);
  setTimeout(async () => {
    const t0 = performance.now();
    const warmed = [];
    const pc = await prewarmActorType("character");
    if (pc) warmed.push(`персонаж «${pc}»`);
    if (game.user.isGM) {
      const mon = await prewarmActorType("monster");
      if (mon) warmed.push(`чудовище «${mon}»`);
    }
    const n = await decode([...cssImages(), ...gameImages()]);
    const scN = await preloadNavigationScenes(3);
    console.debug(`${SYSTEM_ID} | прогрев: ${n} картинок, ${scN} сцен${warmed.length ? `, листы: ${warmed.join(", ")}` : ""} за ${Math.round(performance.now() - t0)} мс`);
  }, jitterMs);

  // После перехода на новую сцену тихо подтягиваем следующую сцену навигации (с джиттером 5–12 с)
  Hooks.on("canvasReady", () => {
    const nextDelay = 5000 + Math.round(Math.random() * 7000);
    setTimeout(() => { preloadNavigationScenes(2).catch(() => {}); }, nextDelay);
  });
}
