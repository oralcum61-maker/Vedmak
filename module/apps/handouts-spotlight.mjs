// Раздатки (Handouts) в стиле «Ведьмака» и «Показ портрета/арта игрокам» (Art Spotlight, PLAN 4.363).
// Поддерживает 4 стиля раздаток (письмо с сургучом, объявление с доски, страница бестиария, шифровка со скрытым блоком на проверку навыка!),
// мгновенный показ всем/выбранным игрокам по сокету и сохранение в папку Журнала «Раздатки».

import { esc, cleanHtml, refuse, compareRu } from "../util.mjs";
import { SKILLS } from "../config/skills.mjs";
import { broadcast } from "../core/sockets.mjs";
import { playSound } from "../fx/sounds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const HANDOUT_STYLES = {
  letter:   { label: "Письмо с сургучной печатью", icon: "fa-envelope-open-text", seal: "Печать дома" },
  notice:   { label: "Объявление с доски",         icon: "fa-scroll",             seal: "Прибито гвоздём" },
  bestiary: { label: "Вырванная страница бестиария", icon: "fa-book-skull",       seal: "Из архива Каэр Морхена" },
  cipher:   { label: "Тайная / зашифрованная записка", icon: "fa-user-secret",    seal: "Скрытый смысл" }
};

/* -------------------------------------------------------------------------- */
/*  Показ портрета / арта игрокам (Art Spotlight)                             */
/* -------------------------------------------------------------------------- */

export function renderArtSpotlightOverlay(data) {
  if (!data?.img) return;
  if (Array.isArray(data.targetUsers) && data.targetUsers.length && !game.user?.isGM && !data.targetUsers.includes(game.user?.id)) {
    return;
  }
  document.getElementById("vd-art-spotlight")?.remove();
  const wrap = document.createElement("div");
  wrap.id = "vd-art-spotlight";
  wrap.className = "vd-spotlight-backdrop";
  wrap.innerHTML = `
    <div class="vd-spotlight-frame">
      <button type="button" class="vd-spotlight-close" title="Закрыть (Esc)"><i class="fa-solid fa-xmark"></i></button>
      <img src="${esc(data.img)}" alt="${esc(data.title || "")}">
      ${data.title || data.subtitle ? `<div class="vd-spotlight-cap">
        ${data.title ? `<h3>${esc(data.title)}</h3>` : ""}
        ${data.subtitle ? `<p>${esc(data.subtitle)}</p>` : ""}
      </div>` : ""}
    </div>`;
  const close = () => {
    wrap.remove();
    window.removeEventListener("keydown", onKey);
  };
  const onKey = ev => { if (ev.key === "Escape") close(); };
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
  if (!img) return refuse("Укажите путь к изображению.");
  const payload = { img, title: String(title ?? ""), subtitle: String(subtitle ?? ""), actorUuid, targetUsers };
  renderArtSpotlightOverlay(payload);
  broadcast("artSpotlight", payload);
  return payload;
}

/* -------------------------------------------------------------------------- */
/*  Показ раздатки игрокам (с поддержкой скрытого блока по проверке навыка!)  */
/* -------------------------------------------------------------------------- */

export function renderHandoutOverlay(data) {
  if (!data) return;
  if (Array.isArray(data.targetUsers) && data.targetUsers.length && !game.user?.isGM && !data.targetUsers.includes(game.user?.id)) {
    return;
  }
  document.getElementById("vd-handout-overlay")?.remove();
  const styleKey = HANDOUT_STYLES[data.style] ? data.style : "letter";
  const skillLabel = SKILLS[data.secretSkill]?.label ?? "Внимание";
  const secretDc = Number(data.secretDc) || 14;
  const hasSecret = Boolean(String(data.secretBody ?? "").trim());
  const bodyHtml = cleanHtml(String(data.body ?? "").replace(/\n/g, "<br>"));
  const secretHtml = hasSecret ? cleanHtml(String(data.secretBody ?? "").replace(/\n/g, "<br>")) : "";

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
      <div class="vd-ho-body">${bodyHtml}</div>
      ${hasSecret ? `<div class="vd-ho-secret">
        ${game.user?.isGM
          ? `<div class="vd-ho-secret-open"><b>Скрытые сведения (видно ГМ / при успехе ${esc(skillLabel)} СЛ ${secretDc}):</b><div>${secretHtml}</div></div>`
          : `<div class="vd-ho-secret-lock">
              <p><i class="fa-solid fa-lock"></i> В документе скрыт тайный смысл или незаметная деталь.</p>
              <button type="button" class="vd-tbtn sm primary" data-act="decode"><i class="fa-solid fa-magnifying-glass"></i> Осмотреть / Расшифровать (${esc(skillLabel)}, СЛ ${secretDc})</button>
            </div>
            <div class="vd-ho-secret-open" hidden><b>Скрытые сведения:</b><div>${secretHtml}</div></div>`}
      </div>` : ""}
    </article>`;

  const close = () => {
    wrap.remove();
    window.removeEventListener("keydown", onKey);
  };
  const onKey = ev => { if (ev.key === "Escape") close(); };
  wrap.addEventListener("click", async ev => {
    if (ev.target === wrap || ev.target.closest(".vd-spotlight-close")) return close();
    const dec = ev.target.closest('[data-act="decode"]');
    if (!dec) return;
    const actor = canvas?.tokens?.controlled?.find(t => t.actor?.isOwner && t.actor.type === "character")?.actor
      ?? game.user.character
      ?? game.actors.find(a => a.type === "character" && a.isOwner);
    if (!actor) return ui.notifications.warn("Выберите своего персонажа для проверки.");
    dec.disabled = true;
    const res = await actor.rollSkill(data.secretSkill || "awareness", { dc: secretDc, subtitle: `Раздатка: ${data.title || "Записка"}` });
    if (res?.success) {
      wrap.querySelector(".vd-ho-secret-lock")?.setAttribute("hidden", "");
      wrap.querySelector(".vd-ho-secret-open")?.removeAttribute("hidden");
      playSound("ui-success");
    } else {
      dec.disabled = false;
      ui.notifications.info("Скрытых деталей заметить не удалось.");
    }
  });
  window.addEventListener("keydown", onKey);
  document.body.append(wrap);
  playSound("parchment");
}

/** Показать раздатку игрокам и (опционально) сохранить в папку Журнала «Раздатки». */
export async function showWitcherHandout(opts = {}) {
  if (!game.user?.isGM) return refuse("Отправлять раздатки игрокам может только ведущий.");
  const payload = {
    title: String(opts.title ?? "Послание").trim() || "Послание",
    style: HANDOUT_STYLES[opts.style] ? opts.style : "letter",
    seal: String(opts.seal ?? "").trim(),
    body: String(opts.body ?? "").trim(),
    secretBody: String(opts.secretBody ?? "").trim(),
    secretSkill: SKILLS[opts.secretSkill] ? opts.secretSkill : "awareness",
    secretDc: Math.max(5, Math.min(30, Number(opts.secretDc) || 14)),
    targetUsers: Array.isArray(opts.targetUsers) ? opts.targetUsers : []
  };
  if (!payload.body) return refuse("Введите текст раздатки.");

  if (opts.saveJournal) {
    const folder = game.folders.find(f => f.type === "JournalEntry" && f.name === "Раздатки")
      ?? await Folder.create({ name: "Раздатки", type: "JournalEntry", color: "#5e4626" });
    const ownership = { default: payload.targetUsers.length ? CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE : CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER };
    for (const uid of payload.targetUsers) ownership[uid] = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
    await JournalEntry.create({
      name: payload.title,
      folder: folder.id,
      ownership,
      pages: [{
        name: payload.title,
        type: "text",
        text: { content: `<p><em>${esc(payload.seal || HANDOUT_STYLES[payload.style].seal)}</em></p><p>${esc(payload.body).replace(/\n/g, "<br>")}</p>`, format: 1 }
      }]
    });
  }

  renderHandoutOverlay(payload);
  broadcast("witcherHandout", payload);
  ui.notifications.info(`Раздатка «${payload.title}» показана игрокам.`);
  return payload;
}

/* -------------------------------------------------------------------------- */
/*  Окно «Раздатки и Показ артов» (ApplicationV2)                             */
/* -------------------------------------------------------------------------- */

export class HandoutsSpotlightApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-handouts",
    classes: ["vedmak", "vd-tool-win", "vd-handouts-app"],
    window: { title: "Раздатки и Показ артов", icon: "fa-solid fa-envelope-open-text", resizable: true },
    position: { width: 760, height: 640 },
    actions: {
      sendHandout: HandoutsSpotlightApp.#onSendHandout,
      spotlightToken: HandoutsSpotlightApp.#onSpotlightToken,
      spotlightCustom: HandoutsSpotlightApp.#onSpotlightCustom
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/handouts-spotlight.hbs", scrollable: [".vd-ho-form"] }
  };

  static open() {
    if (!game.user?.isGM) return refuse("Раздатки доступны только ведущему.");
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) { existing.render({ force: true }); existing.bringToFront?.(); return existing; }
    const app = new this();
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    const players = game.users.filter(u => !u.isGM).map(u => ({ id: u.id, name: u.name }));
    const skills = Object.entries(SKILLS)
      .map(([key, s]) => ({ key, label: s.label, selected: key === "awareness" }))
      .sort((a, b) => compareRu(a.label, b.label));
    return {
      styles: Object.entries(HANDOUT_STYLES).map(([key, v]) => ({ key, label: v.label })),
      players,
      skills
    };
  }

  static async #onSendHandout() {
    const root = this.element;
    const selectedUsers = [...root.querySelectorAll('input[name="hoUser"]:checked')].map(el => el.value);
    await showWitcherHandout({
      title: root.querySelector('input[name="hoTitle"]')?.value,
      style: root.querySelector('select[name="hoStyle"]')?.value,
      seal: root.querySelector('input[name="hoSeal"]')?.value,
      body: root.querySelector('textarea[name="hoBody"]')?.value,
      secretBody: root.querySelector('textarea[name="hoSecret"]')?.value,
      secretSkill: root.querySelector('select[name="hoSkill"]')?.value,
      secretDc: Number(root.querySelector('input[name="hoDc"]')?.value) || 14,
      saveJournal: Boolean(root.querySelector('input[name="hoSave"]')?.checked),
      targetUsers: selectedUsers
    });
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
}
