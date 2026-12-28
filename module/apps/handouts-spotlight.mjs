// Раздатки (Handouts) в стиле «Ведьмака» и «Показ портрета/арта игрокам» (Art Spotlight, PLAN 4.363).
// Поддерживает 4 стиля раздаток (письмо с сургучом, объявление с доски, страница бестиария, шифровка со скрытым блоком на проверку навыка!),
// мгновенный показ всем/выбранным игрокам по сокету и сохранение в папку Журнала «Раздатки».

import { SYSTEM_ID, esc, cleanHtml, refuse, compareRu } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import {
  asGM, broadcast, registerGMHandler, setWorldSetting, resolveActor, userOwnsAny, findRecentMessage, verifiedCheckTotal
} from "../core/sockets.mjs";
import { playSound } from "../fx/sounds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const HANDOUTS_ARCHIVE_SETTING = "handoutsArchive";
const HANDOUTS_ARCHIVE_MAX = 50;
const GM_HANDOUT_SECRETS = new Map();
const GM_HANDOUT_TARGETS = new Map();
const GM_HANDOUT_ATTEMPTS = new Map();
const CONSUMED_HANDOUT_NONCES = new Set();
let closeActiveArtSpotlight = null;
let closeActiveHandoutOverlay = null;

function safeImg(src) {
  const s = String(src ?? "").trim();
  if (!s || s.length > 500 || /[\u0000-\u001f"<>]/.test(s)) return "";
  if (/^\s*(javascript|data|vbscript|blob):/i.test(s)) return "";
  return s;
}

function lookupGmHandoutSecret(handoutId) {
  if (!game.user?.isGM || !handoutId) return null;
  if (GM_HANDOUT_SECRETS.has(handoutId)) return GM_HANDOUT_SECRETS.get(handoutId);
  const archived = readHandoutsArchive().items.find(x => x.id === handoutId);
  if (!archived) return null;
  const targetUsers = GM_HANDOUT_TARGETS.has(handoutId)
    ? (GM_HANDOUT_TARGETS.get(handoutId) ?? [])
    : (Array.isArray(archived.targetUsers) ? [...archived.targetUsers] : []);
  return {
    id: archived.id,
    title: archived.title,
    secretBody: archived.secretBody,
    secretSkill: archived.secretSkill,
    secretDc: archived.secretDc,
    targetUsers
  };
}

export const HANDOUT_STYLES = {
  letter:    { label: "Письмо с сургучной печатью",    icon: "fa-envelope-open-text", seal: "Печать дома" },
  notice:    { label: "Объявление с доски",            icon: "fa-scroll",             seal: "Прибито гвоздём" },
  bestiary:  { label: "Вырванная страница бестиария",  icon: "fa-book-skull",         seal: "Из архива Каэр Морхена" },
  cipher:    { label: "Тайная / зашифрованная записка", icon: "fa-user-secret",       seal: "Скрытый смысл" },
  parchment: { label: "Состаренная карта / пергамент", icon: "fa-map",                seal: "Картографическая запись" }
};

export function readHandoutsArchive() {
  if (!game.user?.isGM) return { v: 1, items: [] };
  try {
    const raw = game.settings.get(SYSTEM_ID, HANDOUTS_ARCHIVE_SETTING);
    if (raw && Array.isArray(raw.items)) return foundry.utils.deepClone(raw);
  } catch {}
  return { v: 1, items: [] };
}

function handoutSignature(h) {
  return [
    String(h?.title ?? "").trim(),
    String(h?.style ?? "letter"),
    String(h?.seal ?? "").trim(),
    safeImg(h?.img),
    String(h?.body ?? "").trim(),
    String(h?.secretBody ?? "").trim(),
    String(h?.secretSkill ?? "awareness"),
    Number(h?.secretDc) || 14
  ].join("\u001f");
}

export async function saveHandoutToArchive(payload) {
  const img = safeImg(payload?.img);
  if (!game.user?.isGM || (!payload?.body && !img)) return null;
  const store = readHandoutsArchive();
  const sig = handoutSignature({ ...payload, img });
  const prev = store.items.find(x => (payload.id && x.id === payload.id) || handoutSignature(x) === sig);
  const targetUsers = Array.isArray(payload.targetUsers)
    ? [...new Set(payload.targetUsers.map(String).filter(Boolean))]
    : (Array.isArray(prev?.targetUsers) ? [...prev.targetUsers] : []);
  const entry = {
    id: prev?.id || payload.id || foundry.utils.randomID(),
    title: payload.title,
    style: payload.style,
    seal: payload.seal,
    img,
    body: payload.body,
    secretBody: payload.secretBody,
    secretSkill: payload.secretSkill,
    secretDc: payload.secretDc,
    targetUsers,
    createdAt: Date.now()
  };
  const rest = store.items.filter(x => x.id !== entry.id && handoutSignature(x) !== sig);
  const items = [entry, ...rest].slice(0, HANDOUTS_ARCHIVE_MAX);
  await setWorldSetting(HANDOUTS_ARCHIVE_SETTING, { v: 1, items });
  return entry;
}

export async function deleteHandoutFromArchive(id) {
  if (!game.user?.isGM || !id) return false;
  const store = readHandoutsArchive();
  const items = store.items.filter(x => x.id !== id);
  if (items.length === store.items.length) return false;
  await setWorldSetting(HANDOUTS_ARCHIVE_SETTING, { v: 1, items });
  return true;
}

/* -------------------------------------------------------------------------- */
/*  Показ портрета / арта игрокам (Art Spotlight)                             */
/* -------------------------------------------------------------------------- */

export function renderArtSpotlightOverlay(data) {
  const img = safeImg(data?.img);
  if (!img) return;
  if (Array.isArray(data.targetUsers) && data.targetUsers.length && !game.user?.isGM && !data.targetUsers.includes(game.user?.id)) {
    return;
  }
  closeActiveArtSpotlight?.();
  document.getElementById("vd-art-spotlight")?.remove();
  const wrap = document.createElement("div");
  wrap.id = "vd-art-spotlight";
  wrap.className = "vd-spotlight-backdrop";
  wrap.innerHTML = `
    <div class="vd-spotlight-frame">
      <button type="button" class="vd-spotlight-close" title="Закрыть (Esc)"><i class="fa-solid fa-xmark"></i></button>
      <img src="${esc(img)}" alt="${esc(data.title || "")}">
      ${data.title || data.subtitle ? `<div class="vd-spotlight-cap">
        ${data.title ? `<h3>${esc(data.title)}</h3>` : ""}
        ${data.subtitle ? `<p>${esc(data.subtitle)}</p>` : ""}
      </div>` : ""}
    </div>`;
  const onKey = ev => { if (ev.key === "Escape") close(); };
  const close = () => {
    wrap.remove();
    window.removeEventListener("keydown", onKey);
    if (closeActiveArtSpotlight === close) closeActiveArtSpotlight = null;
  };
  closeActiveArtSpotlight = close;
  wrap.addEventListener("click", ev => {
    if (ev.target === wrap || ev.target.closest(".vd-spotlight-close")) close();
  });
  window.addEventListener("keydown", onKey);
  document.body.append(wrap);
  playSound("parchment");
}

/** Показать портрет/иллюстрацию всем (или выбранным) игрокам по сокету. */
export async function showArtSpotlight({ img, title = "", subtitle = "", actorUuid = "", targetUsers = [] } = {}) {
  if (!game.user?.isGM) return refuse("Показывать арты игрокам может только ведущий.");
  const safe = safeImg(img);
  if (!safe) return refuse("Укажите корректный путь к изображению.");
  const payload = { img: safe, title: String(title ?? ""), subtitle: String(subtitle ?? ""), actorUuid, targetUsers };
  renderArtSpotlightOverlay(payload);
  const recipients = Array.isArray(targetUsers) && targetUsers.length ? targetUsers : null;
  broadcast("artSpotlight", payload, recipients ? { recipients } : null);
  return payload;
}

/* -------------------------------------------------------------------------- */
/*  Показ раздатки игрокам (с поддержкой скрытого блока по проверке навыка!)  */
/* -------------------------------------------------------------------------- */

export function renderHandoutOverlay(data) {
  if (!data) return;
  if (game.user?.isGM && data.id && Array.isArray(data.targetUsers)) {
    GM_HANDOUT_TARGETS.set(data.id, [...data.targetUsers]);
    if (GM_HANDOUT_TARGETS.size > 100) {
      GM_HANDOUT_TARGETS.delete(GM_HANDOUT_TARGETS.keys().next().value);
    }
  }
  if (Array.isArray(data.targetUsers) && data.targetUsers.length && !game.user?.isGM && !data.targetUsers.includes(game.user?.id)) {
    return;
  }
  closeActiveHandoutOverlay?.();
  document.getElementById("vd-handout-overlay")?.remove();
  const styleKey = HANDOUT_STYLES[data.style] ? data.style : "letter";
  const skillLabel = SKILLS[data.secretSkill]?.label ?? "Внимание";
  const secretDc = Number(data.secretDc) || 14;
  const gmSecretBody = game.user?.isGM
    ? String(data.secretBody ?? lookupGmHandoutSecret(data.id)?.secretBody ?? "").trim()
    : "";
  const hasSecret = Boolean(data.hasSecret || gmSecretBody);
  const img = safeImg(data.img);
  const bodyHtml = cleanHtml(String(data.body ?? "").replace(/\n/g, "<br>"));
  const gmSecretHtml = gmSecretBody ? cleanHtml(gmSecretBody.replace(/\n/g, "<br>")) : "";

  const wrap = document.createElement("div");
  wrap.id = "vd-handout-overlay";
  wrap.className = "vd-spotlight-backdrop";
  wrap.innerHTML = `
    <article class="vd-handout-sheet style-${esc(styleKey)}">
      <button type="button" class="vd-spotlight-close" title="Закрыть (Esc)"><i class="fa-solid fa-xmark"></i></button>
      <header class="vd-ho-head">
        <span class="vd-ho-seal"><i class="fa-solid ${HANDOUT_STYLES[styleKey].icon}"></i> ${esc(data.seal || HANDOUT_STYLES[styleKey].seal)}</span>
        <h2>${esc(data.title || "Послание")}</h2>
      </header>
      ${img ? `<figure class="vd-ho-img" style="margin:0 0 12px;text-align:center"><img src="${esc(img)}" alt="${esc(data.title || "")}" data-act="zoomImg" title="Нажмите, чтобы рассмотреть крупнее" style="max-width:100%;max-height:52vh;border-radius:3px;border:1px solid rgba(110,82,45,.55);box-shadow:0 4px 16px rgba(0,0,0,.45);cursor:zoom-in"></figure>` : ""}
      ${bodyHtml ? `<div class="vd-ho-body">${bodyHtml}</div>` : ""}
      ${hasSecret ? `<div class="vd-ho-secret">
        ${game.user?.isGM
          ? `<div class="vd-ho-secret-open"><b>Скрытые сведения (видно ГМ / при успехе ${esc(skillLabel)} СЛ ${secretDc}):</b><div>${gmSecretHtml}</div></div>`
          : `<div class="vd-ho-secret-lock">
              <p><i class="fa-solid fa-lock"></i> В документе скрыт тайный смысл или незаметная деталь.</p>
              <button type="button" class="vd-tbtn sm primary" data-act="decode"><i class="fa-solid fa-magnifying-glass"></i> Осмотреть / Расшифровать (${esc(skillLabel)}, СЛ ${secretDc})</button>
            </div>
            <div class="vd-ho-secret-open" hidden></div>`}
      </div>` : ""}
    </article>`;

  const onKey = ev => { if (ev.key === "Escape") close(); };
  const close = () => {
    wrap.remove();
    window.removeEventListener("keydown", onKey);
    if (closeActiveHandoutOverlay === close) closeActiveHandoutOverlay = null;
  };
  closeActiveHandoutOverlay = close;
  wrap.addEventListener("click", async ev => {
    if (ev.target === wrap || ev.target.closest(".vd-spotlight-close")) return close();
    if (img && ev.target.closest('[data-act="zoomImg"]')) {
      const Popout = foundry.applications?.apps?.ImagePopout ?? globalThis.ImagePopout;
      if (Popout) new Popout({ src: img, window: { title: data.title || "Иллюстрация" } }).render({ force: true });
      return;
    }
    const dec = ev.target.closest('[data-act="decode"]');
    if (!dec || dec.disabled) return;
    const actor = canvas?.tokens?.controlled?.find(t => t.actor?.isOwner && t.actor.type === "character")?.actor
      ?? game.user.character
      ?? game.actors.find(a => a.type === "character" && a.isOwner);
    if (!actor) return ui.notifications.warn("Выберите своего персонажа для проверки.");
    dec.disabled = true;
    const nonce = foundry.utils.randomID();
    let res = null;
    try {
      res = await actor.rollSkill(data.secretSkill || "awareness", {
        dc: secretDc,
        subtitle: `Раздатка: ${data.title || "Записка"}`,
        flags: { handoutDecode: { handoutId: data.id || "", nonce } }
      });
    } catch {
      dec.disabled = false;
      return;
    }
    if (!res) {
      dec.disabled = false;
      return;
    }
    const ack = await asGM("decodeHandoutSecret", { handoutId: data.id || "", actorUuid: actor.uuid, nonce });
    if (ack?.ok && ack.secretHtml) {
      wrap.querySelector(".vd-ho-secret-lock")?.setAttribute("hidden", "");
      const openEl = wrap.querySelector(".vd-ho-secret-open");
      if (openEl) {
        openEl.innerHTML = `<b>Скрытые сведения:</b><div>${cleanHtml(ack.secretHtml)}</div>`;
        openEl.removeAttribute("hidden");
      }
      playSound("ui-success");
    } else if (ack?.locked || !res.success) {
      dec.disabled = true;
      dec.textContent = "Попытка использована";
      ui.notifications.info(ack?.error || "Скрытых деталей заметить не удалось.");
    } else {
      dec.disabled = false;
      ui.notifications.warn(ack?.error || "Скрытых деталей заметить не удалось.");
    }
  });
  window.addEventListener("keydown", onKey);
  document.body.append(wrap);
  playSound("parchment");
}

/** Расшифровка скрытого блока раздатки на стороне ведущего (секрет не уходит игрокам до успешной проверки). */
async function handleDecodeHandoutSecret({ handoutId, actorUuid, nonce = "" } = {}, userId) {
  const user = game.users.get(userId);
  if (!user || !handoutId) return { ok: false, error: "Раздатка не найдена." };
  const hid = String(handoutId);
  const entry = lookupGmHandoutSecret(hid);
  const rawSecret = String(entry?.secretBody ?? "").trim();
  if (!entry || !rawSecret) return { ok: false, error: "Скрытые сведения не найдены." };

  const targets = Array.isArray(entry.targetUsers) && entry.targetUsers.length
    ? entry.targetUsers
    : (GM_HANDOUT_TARGETS.get(hid) ?? []);
  if (!user.isGM && targets.length && !targets.includes(user.id)) {
    return { ok: false, error: "У вас нет доступа к этой раздатке." };
  }

  const secretHtml = cleanHtml(rawSecret.replace(/\n/g, "<br>"));
  if (user.isGM) return { ok: true, secretHtml };

  const actor = resolveActor(actorUuid);
  if (!actor || !userOwnsAny(userId, actor)) {
    return { ok: false, error: "Нет прав на выбранного персонажа." };
  }

  const attemptKey = `${hid}:${userId}:${actor.id}`;
  const prevAttempt = GM_HANDOUT_ATTEMPTS.get(attemptKey);
  if (prevAttempt) {
    if (prevAttempt.ok) return { ok: true, secretHtml };
    return { ok: false, locked: true, error: "Этот персонаж уже пытался осмотреть эту раздатку." };
  }

  const cleanNonce = String(nonce ?? "").trim();
  if (!cleanNonce || cleanNonce.length > 64) {
    return { ok: false, error: "Требуется подтверждённая проверка навыка." };
  }
  if (CONSUMED_HANDOUT_NONCES.has(cleanNonce)) {
    return { ok: false, error: "Эта проверка уже была использована." };
  }

  const secretSkill = SKILLS[entry.secretSkill] ? entry.secretSkill : "awareness";
  const secretDc = Math.max(5, Math.min(30, Number(entry.secretDc) || 14));
  const skillLabel = SKILLS[secretSkill]?.label ?? secretSkill;

  const rawBase = actor.system?.skills?.[secretSkill]?.base;
  const verifyOpts = { expectedDc: secretDc };
  if (Number.isFinite(Number(rawBase))) {
    verifyOpts.expectedBase = Number(rawBase);
    verifyOpts.maxExtraMod = 15 + Math.max(0, Number(actor.system?.luck?.max) || 0);
  }
  const msg = await findRecentMessage(m => {
    if ((m.author?.id ?? m.user?.id) !== userId) return false;
    if (!m.rolls?.length || m.speaker?.actor !== actor.id) return false;
    if (m.getFlag(SYSTEM_ID, "handoutDecodeUsed")) return false;
    const hd = m.flags?.[SYSTEM_ID]?.handoutDecode;
    const chk = m.flags?.[SYSTEM_ID]?.check;
    if (!hd || !chk) return false;
    if (hd.handoutId !== hid || hd.nonce !== cleanNonce) return false;
    if (chk.title !== skillLabel) return false;
    return verifiedCheckTotal(m, chk, verifyOpts) !== null;
  });
  if (!msg) return { ok: false, error: "Не найдена подтверждённая проверка для расшифровки." };
  const chk = msg.flags[SYSTEM_ID].check;
  const realTotal = verifiedCheckTotal(msg, chk, verifyOpts);
  const passed = realTotal !== null && realTotal > secretDc;
  await msg.setFlag(SYSTEM_ID, "handoutDecodeUsed", true).catch(() => null);
  CONSUMED_HANDOUT_NONCES.add(cleanNonce);
  if (CONSUMED_HANDOUT_NONCES.size > 500) {
    CONSUMED_HANDOUT_NONCES.delete(CONSUMED_HANDOUT_NONCES.values().next().value);
  }
  GM_HANDOUT_ATTEMPTS.set(attemptKey, { ok: passed, at: Date.now() });
  if (GM_HANDOUT_ATTEMPTS.size > 500) {
    GM_HANDOUT_ATTEMPTS.delete(GM_HANDOUT_ATTEMPTS.keys().next().value);
  }
  if (!passed) {
    return { ok: false, locked: true, error: "Скрытых деталей заметить не удалось." };
  }
  return { ok: true, secretHtml };
}

/** Показать раздатку игрокам и (опционально) сохранить в папку Журнала «Раздатки». */
export async function showWitcherHandout(opts = {}) {
  if (!game.user?.isGM) return refuse("Отправлять раздатки игрокам может только ведущий.");
  const payload = {
    title: String(opts.title ?? "Послание").trim() || "Послание",
    style: HANDOUT_STYLES[opts.style] ? opts.style : "letter",
    seal: String(opts.seal ?? "").trim(),
    img: safeImg(opts.img),
    body: String(opts.body ?? "").trim(),
    secretBody: String(opts.secretBody ?? "").trim(),
    secretSkill: SKILLS[opts.secretSkill] ? opts.secretSkill : "awareness",
    secretDc: Math.max(5, Math.min(30, Number(opts.secretDc) || 14)),
    targetUsers: Array.isArray(opts.targetUsers) ? opts.targetUsers : []
  };
  if (!payload.body && !payload.img) return refuse("Введите текст или укажите изображение раздатки.");

  let handoutId = String(opts.id ?? "").trim() || foundry.utils.randomID();
  if (!opts.skipArchive) {
    const archived = await saveHandoutToArchive({ ...payload, id: handoutId });
    if (archived?.id) handoutId = archived.id;
  }

  GM_HANDOUT_TARGETS.set(handoutId, [...payload.targetUsers]);
  if (GM_HANDOUT_TARGETS.size > 100) {
    GM_HANDOUT_TARGETS.delete(GM_HANDOUT_TARGETS.keys().next().value);
  }
  for (const k of GM_HANDOUT_ATTEMPTS.keys()) {
    if (k.startsWith(`${handoutId}:`)) GM_HANDOUT_ATTEMPTS.delete(k);
  }

  if (payload.secretBody) {
    GM_HANDOUT_SECRETS.set(handoutId, {
      id: handoutId,
      title: payload.title,
      secretBody: payload.secretBody,
      secretSkill: payload.secretSkill,
      secretDc: payload.secretDc,
      targetUsers: [...payload.targetUsers]
    });
    if (GM_HANDOUT_SECRETS.size > 100) {
      GM_HANDOUT_SECRETS.delete(GM_HANDOUT_SECRETS.keys().next().value);
    }
  }

  const styleMeta = HANDOUT_STYLES[payload.style];
  const skillLabel = SKILLS[payload.secretSkill]?.label ?? "Внимание";
  if (opts.saveJournal) {
    const folder = game.folders.find(f => f.type === "JournalEntry" && f.name === "Раздатки")
      ?? await Folder.create({ name: "Раздатки", type: "JournalEntry", color: "#5e4626" });
    const ownership = { default: payload.targetUsers.length ? CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE : CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER };
    for (const uid of payload.targetUsers) ownership[uid] = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
    const imgSection = payload.img
      ? `<figure class="vd-ho-img"><img src="${esc(payload.img)}" alt="${esc(payload.title)}"></figure>`
      : "";
    const bodySection = payload.body
      ? `<p>${esc(payload.body).replace(/\n/g, "<br>")}</p>`
      : "";
    const secretSection = payload.secretBody
      ? `<section class="secret"><p><strong>Скрытые сведения (${esc(skillLabel)}, СЛ ${payload.secretDc}):</strong></p><p>${esc(payload.secretBody).replace(/\n/g, "<br>")}</p></section>`
      : "";
    const content = `<p><em>${esc(payload.seal || styleMeta.seal)}</em></p>${imgSection}${bodySection}${secretSection}`;
    await JournalEntry.create({
      name: payload.title,
      folder: folder.id,
      ownership,
      flags: {
        vedmak: {
          handout: {
            id: handoutId,
            style: payload.style,
            seal: payload.seal,
            img: payload.img,
            hasSecret: Boolean(payload.secretBody),
            secretSkill: payload.secretSkill,
            secretDc: payload.secretDc,
            title: payload.title,
            body: payload.body
          }
        }
      },
      pages: [{
        name: payload.title,
        type: "text",
        text: { content, format: 1 }
      }]
    });
  }

  const publicPayload = {
    id: handoutId,
    title: payload.title,
    style: payload.style,
    seal: payload.seal,
    img: payload.img,
    body: payload.body,
    hasSecret: Boolean(payload.secretBody),
    secretSkill: payload.secretSkill,
    secretDc: payload.secretDc,
    targetUsers: payload.targetUsers
  };

  renderHandoutOverlay({ ...publicPayload, secretBody: payload.secretBody });
  const recipients = Array.isArray(payload.targetUsers) && payload.targetUsers.length ? payload.targetUsers : null;
  broadcast("witcherHandout", publicPayload, recipients ? { recipients } : null);
  ui.notifications.info(`Раздатка «${payload.title}» показана игрокам.`);
  return { ...payload, id: handoutId, hasSecret: Boolean(payload.secretBody) };
}

/* -------------------------------------------------------------------------- */
/*  Окно «Раздатки и Показ артов» (ApplicationV2)                             */
/* -------------------------------------------------------------------------- */

export class HandoutsSpotlightApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-handouts",
    classes: ["vedmak", "vd-tool-win", "vd-handouts-app"],
    window: { title: "Раздатки и Показ артов", icon: "fa-solid fa-envelope-open-text", resizable: true },
    position: { width: 760, height: 680 },
    actions: {
      sendHandout: HandoutsSpotlightApp.#onSendHandout,
      pickHandoutImg: HandoutsSpotlightApp.#onPickHandoutImg,
      spotlightToken: HandoutsSpotlightApp.#onSpotlightToken,
      spotlightCustom: HandoutsSpotlightApp.#onSpotlightCustom,
      replayHandout: HandoutsSpotlightApp.#onReplayHandout,
      loadHandout: HandoutsSpotlightApp.#onLoadHandout,
      deleteHandout: HandoutsSpotlightApp.#onDeleteHandout,
      createTome: HandoutsSpotlightApp.#onCreateTome,
      openTome: HandoutsSpotlightApp.#onOpenTome,
      showTome: HandoutsSpotlightApp.#onShowTome
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/handouts-spotlight.hbs", scrollable: [".vd-ho-form"] }
  };

  #draft = {
    title: "",
    style: "letter",
    seal: "",
    img: "",
    body: "",
    secretBody: "",
    secretSkill: "awareness",
    secretDc: 14,
    saveJournal: true
  };

  static open() {
    if (!game.user?.isGM) return refuse("Раздатки доступны только ведущему.");
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      Promise.resolve(existing.render({ force: true })).then(() => { if (existing.rendered) existing.bringToFront?.(); });
      return existing;
    }
    const app = new this();
    app.render({ force: true });
    return app;
  }

  #captureDraft() {
    const root = this.element;
    if (!root) return;
    this.#draft = {
      title: String(root.querySelector('input[name="hoTitle"]')?.value ?? ""),
      style: String(root.querySelector('select[name="hoStyle"]')?.value ?? "letter"),
      seal: String(root.querySelector('input[name="hoSeal"]')?.value ?? ""),
      img: safeImg(root.querySelector('input[name="hoImg"]')?.value ?? ""),
      body: String(root.querySelector('textarea[name="hoBody"]')?.value ?? ""),
      secretBody: String(root.querySelector('textarea[name="hoSecret"]')?.value ?? ""),
      secretSkill: String(root.querySelector('select[name="hoSkill"]')?.value ?? "awareness"),
      secretDc: Math.max(5, Math.min(30, Number(root.querySelector('input[name="hoDc"]')?.value) || 14)),
      saveJournal: Boolean(root.querySelector('input[name="hoSave"]')?.checked)
    };
  }

  async _prepareContext() {
    if (!game.user?.isGM) {
      return { styles: [], players: [], skills: [], draft: this.#draft, archive: [], tomes: [] };
    }
    const players = game.users.filter(u => !u.isGM).map(u => ({ id: u.id, name: u.name }));
    const skills = Object.entries(SKILLS)
      .map(([key, s]) => ({ key, label: s.label, selected: key === this.#draft.secretSkill }))
      .sort((a, b) => compareRu(a.label, b.label));
    const archive = readHandoutsArchive().items.map(it => {
      const st = HANDOUT_STYLES[it.style] ?? HANDOUT_STYLES.letter;
      const flat = String(it.body ?? "").replace(/\s+/g, " ").trim();
      return {
        id: it.id,
        title: it.title || "Послание",
        style: it.style,
        styleLabel: st.label,
        icon: st.icon,
        hasImg: Boolean(safeImg(it.img)),
        hasSecret: Boolean(String(it.secretBody ?? "").trim()),
        secretSkillLabel: SKILLS[it.secretSkill]?.label ?? "Внимание",
        secretDc: Number(it.secretDc) || 14,
        preview: flat.length > 96 ? `${flat.slice(0, 93)}…` : flat
      };
    });
    const TOME_META = {
      tome:   { label: "Фолиант",  icon: "fa-book" },
      scroll: { label: "Свиток",   icon: "fa-scroll" },
      tablet: { label: "Табличка", icon: "fa-monument" },
      diary:  { label: "Дневник",  icon: "fa-book-journal-whills" }
    };
    const tomes = (game.journal?.contents ?? [])
      .filter(j => Boolean(j.flags?.[SYSTEM_ID]?.tome))
      .sort((a, b) => compareRu(a.name, b.name))
      .map(j => {
        const tc = j.flags[SYSTEM_ID].tome;
        const meta = TOME_META[tc.format] ?? TOME_META.tome;
        return {
          id: j.id,
          name: j.name,
          formatLabel: meta.label,
          icon: meta.icon,
          subtitle: String(tc.subtitle ?? ""),
          pagesCount: j.pages?.size ?? 0
        };
      });
    return {
      styles: Object.entries(HANDOUT_STYLES).map(([key, v]) => ({ key, label: v.label, selected: key === this.#draft.style })),
      players,
      skills,
      draft: this.#draft,
      archive,
      tomes
    };
  }

  static async #onSendHandout() {
    this.#captureDraft();
    const root = this.element;
    const selectedUsers = [...root.querySelectorAll('input[name="hoUser"]:checked')].map(el => el.value);
    await showWitcherHandout({
      ...this.#draft,
      targetUsers: selectedUsers
    });
  }

  static async #onReplayHandout(_event, target) {
    this.#captureDraft();
    const id = target?.dataset?.id || target?.closest("[data-id]")?.dataset?.id;
    const entry = readHandoutsArchive().items.find(x => x.id === id);
    if (!entry) return ui.notifications.warn("Сохранённая раздатка не найдена.");
    const selectedUsers = [...(this.element?.querySelectorAll('input[name="hoUser"]:checked') ?? [])].map(el => el.value);
    await showWitcherHandout({
      ...entry,
      saveJournal: false,
      targetUsers: selectedUsers
    });
  }

  static async #onPickHandoutImg() {
    this.#captureDraft();
    const FP = foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
    if (!FP) return;
    const fp = new FP({
      type: "image",
      current: this.#draft.img || "",
      callback: path => {
        const clean = safeImg(path);
        this.#draft.img = clean;
        const inp = this.element?.querySelector('input[name="hoImg"]');
        if (inp) inp.value = clean;
      }
    });
    fp.browse();
  }

  static async #onLoadHandout(_event, target) {
    const id = target?.dataset?.id || target?.closest("[data-id]")?.dataset?.id;
    const entry = readHandoutsArchive().items.find(x => x.id === id);
    if (!entry) return ui.notifications.warn("Сохранённая раздатка не найдена.");
    this.#captureDraft();
    this.#draft = {
      title: String(entry.title ?? ""),
      style: HANDOUT_STYLES[entry.style] ? entry.style : "letter",
      seal: String(entry.seal ?? ""),
      img: safeImg(entry.img),
      body: String(entry.body ?? ""),
      secretBody: String(entry.secretBody ?? ""),
      secretSkill: SKILLS[entry.secretSkill] ? entry.secretSkill : "awareness",
      secretDc: Math.max(5, Math.min(30, Number(entry.secretDc) || 14)),
      saveJournal: this.#draft.saveJournal
    };
    await this.render();
    this.element?.querySelector(".vd-ho-form")?.scrollTo({ top: 0, behavior: "smooth" });
    ui.notifications.info(`Раздатка «${this.#draft.title || "Послание"}» загружена в форму.`);
  }

  static async #onDeleteHandout(_event, target) {
    this.#captureDraft();
    const id = target?.dataset?.id || target?.closest("[data-id]")?.dataset?.id;
    if (!id) return;
    const ok = await deleteHandoutFromArchive(id);
    if (ok) ui.notifications.info("Раздатка удалена из архива.");
  }

  static async #onSpotlightToken() {
    const tok = canvas?.tokens?.controlled?.[0];
    if (!tok?.actor) return ui.notifications.warn("Выделите токен на сцене, чтобы показать его портрет игрокам.");
    const alias = String(tok.actor.getFlag("vedmak", "hiddenName") || "").trim();
    await showArtSpotlight({
      img: tok.actor.img || tok.document.texture?.src,
      title: alias || tok.name,
      subtitle: alias ? "" : (tok.actor.type === "monster" ? "Существо / НИП" : ""),
      actorUuid: tok.actor.uuid
    });
  }

  static async #onSpotlightCustom() {
    const root = this.element;
    const img = String(root.querySelector('input[name="artImg"]')?.value ?? "").trim();
    const title = String(root.querySelector('input[name="artTitle"]')?.value ?? "").trim();
    const subtitle = String(root.querySelector('input[name="artSub"]')?.value ?? "").trim();
    await showArtSpotlight({ img, title, subtitle });
  }

  static async #onCreateTome() {
    const j = await game.vedmak?.tomes?.openCreate?.();
    if (j && this.rendered) this.render();
  }

  static async #onOpenTome(_event, target) {
    const id = target?.dataset?.id || target?.closest("[data-id]")?.dataset?.id;
    const j = id ? game.journal?.get(id) : null;
    if (!j) return ui.notifications.warn("Фолиант не найден.");
    await j.sheet?.render({ force: true });
  }

  static async #onShowTome(_event, target) {
    const id = target?.dataset?.id || target?.closest("[data-id]")?.dataset?.id;
    const j = id ? game.journal?.get(id) : null;
    if (!j) return ui.notifications.warn("Фолиант не найден.");
    const selectedUsers = [...(this.element?.querySelectorAll('input[name="hoUser"]:checked') ?? [])].map(el => el.value);
    await game.vedmak?.tomes?.show?.(j, { targetUsers: selectedUsers });
  }
}

let handoutHandlersRegistered = false;
export function registerHandoutsHandlers() {
  if (handoutHandlersRegistered) return;
  handoutHandlersRegistered = true;
  registerGMHandler("decodeHandoutSecret", (payload, userId) => handleDecodeHandoutSecret(payload, userId ?? game.user?.id), {
    auth: "active",
    serialKey: ({ handoutId } = {}, userId) => (handoutId ? `${handoutId}:${userId ?? ""}` : null)
  });
}
registerHandoutsHandlers();
