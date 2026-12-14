// Переворот токена (PLAN 4.56): круглый жетон ↔ арт в полный рост. Кнопка в меню токена (HUD) и сочетание клавиш
// для выбранных токенов. Полный рост — портрет актёра (actor.img): ставится ногами на клетку, ширина — во всю клетку,
// кольцо токена на это время выключается. Прежний вид жетона хранится во флаге и возвращается как был.
// Модуль Token Flip, если стоит, не мешает: у него свои флаги и своя кнопка.

import { SYSTEM_ID } from "../util.mjs";

const FLAG = "flip";
const DEFAULT_IMG = /icons\/svg\/mystery-man|icons\/svg\/cowled/;
const FLIP_MS = 220;
const FLIPPING = new Set();

/** Пропорция картинки (высота ÷ ширина); не загрузилась — 1.4, как у портретов бестиария. */
async function aspect(src) {
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img.naturalWidth ? img.naturalHeight / img.naturalWidth : 1.4;
  } catch {
    return 1.4;
  }
}

/** Есть ли у токена второй облик: портрет актёра, отличный от жетона и не заглушка Foundry. */
export function canFlip(tokenDoc) {
  const saved = tokenDoc.getFlag(SYSTEM_ID, FLAG);
  if (saved?.full) return true;
  const art = tokenDoc.actor?.img;
  return !!art && !DEFAULT_IMG.test(art) && art !== tokenDoc._source.texture.src;
}

/** Перевернуть токен: жетон → полный рост или обратно. */
export async function flipToken(tokenDoc) {
  if (!tokenDoc?.isOwner || !canFlip(tokenDoc)) return;
  const lockKey = tokenDoc.uuid || tokenDoc.id;
  if (!lockKey || FLIPPING.has(lockKey)) return;
  // Блокировку ставим ДО любого await (вкл. aspect()), чтобы двойное нажатие не затёрло исходный scaleX
  FLIPPING.add(lockKey);
  const rawScaleX = Number(tokenDoc._source?.texture?.scaleX);
  const origScaleX = Number.isFinite(rawScaleX) && Math.abs(rawScaleX) > 0.001 ? rawScaleX : 1;
  let squashed = false;
  let completed = false;
  try {
    const saved = tokenDoc.getFlag(SYSTEM_ID, FLAG);
    let data;
    if (saved?.full) {
      // Обратно в жетон — ровно тот вид, что был
      data = {
        texture: saved.texture,
        ring: { enabled: saved.ring ?? false },
        [`flags.${SYSTEM_ID}.${FLAG}`]: { full: false }
      };
    } else {
      // Исходные данные, а не tokenDoc.texture: во время анимации v14 отдаёт промежуточные значения
      const t = foundry.utils.deepClone(tokenDoc._source.texture);
      const artSrc = tokenDoc.actor?.img;
      if (!artSrc) return;
      const k = Math.min(2.5, Math.max(1, await aspect(artSrc)));
      if (tokenDoc.parent?.tokens && !tokenDoc.parent.tokens.has(tokenDoc.id)) return;
      data = {
        // Картинка вписывается в клетку по высоте и растягивается в k раз: ширина — во всю клетку, ноги — на нижнем крае
        texture: { src: artSrc, fit: "contain", scaleX: k * Math.sign(t.scaleX || 1), scaleY: k, anchorX: 0.5, anchorY: 1 - 0.5 / k },
        ring: { enabled: false },
        [`flags.${SYSTEM_ID}.${FLAG}`]: {
          full: true, ring: !!tokenDoc._source.ring?.enabled,
          texture: { src: t.src, fit: t.fit, scaleX: t.scaleX, scaleY: t.scaleY, anchorX: t.anchorX, anchorY: t.anchorY, tint: t.tint }
        }
      };
    }
    // Сначала «ребром» — картинка сжимается до нуля по ширине, затем раскрывается новым обликом.
    await tokenDoc.update({ "texture.scaleX": 0.0001 }, { animation: { duration: FLIP_MS } });
    squashed = true;
    await new Promise(r => setTimeout(r, FLIP_MS + 40));
    if (tokenDoc.parent?.tokens && !tokenDoc.parent.tokens.has(tokenDoc.id)) return;
    await tokenDoc.update(data, { animation: { duration: FLIP_MS } });
    completed = true;
  } catch (err) {
    console.warn("vedmak | flipToken failed", err);
    throw err;
  } finally {
    if (squashed && !completed && (!tokenDoc.parent?.tokens || tokenDoc.parent.tokens.has(tokenDoc.id))) {
      await tokenDoc.update({ "texture.scaleX": origScaleX }, { animate: false }).catch(() => {});
    }
    FLIPPING.delete(lockKey);
  }
}

export function registerTokenFlip() {
  Hooks.on("renderTokenHUD", (hud, html) => {
    const doc = hud.object?.document;
    if (!doc || !doc.isOwner || !canFlip(doc)) return;
    const root = html instanceof HTMLElement ? html : html[0];
    const col = root?.querySelector(".col.right");
    if (!col) return;
    const full = !!doc.getFlag(SYSTEM_ID, FLAG)?.full;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "control-icon vedmak-flip";
    btn.dataset.tooltip = full ? "Вернуть жетон" : "В полный рост";
    btn.setAttribute("aria-label", btn.dataset.tooltip);
    btn.innerHTML = `<i class="fa-solid ${full ? "fa-circle-user" : "fa-person"}"></i>`;
    btn.addEventListener("click", async event => {
      event.preventDefault();
      await flipToken(doc);
      if (hud.rendered && hud.object?.document === doc) hud.render();
    });
    col.append(btn);
  });

  game.keybindings.register(SYSTEM_ID, "tokenFlip", {
    name: "Перевернуть токен",
    hint: "Выбранные токены: круглый жетон ↔ арт в полный рост (портрет актёра).",
    editable: [{ key: "KeyF", modifiers: ["Shift"] }],
    onDown: () => {
      const tokens = canvas.ready ? canvas.tokens.controlled : [];
      if (!tokens.length) return false;
      tokens.forEach(t => flipToken(t.document).catch(() => {}));
      return true;
    }
  });
}
