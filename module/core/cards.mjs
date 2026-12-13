// Слой 1 (ядро инфраструктуры): единый фасад отправки карточек в чат.
// Устраняет конфликт двух несовместимых `postCard` (util.mjs vs combat/common.mjs).

import { esc, renderTemplate, defaultMessageMode } from "../util.mjs";

function maskedSpeaker(actor, speaker) {
  if (speaker) return speaker;
  const sp = ChatMessage.getSpeaker({ actor });
  const alias = String(actor?.getFlag?.("vedmak", "hiddenName") || "").trim();
  if (alias) sp.alias = alias;
  return sp;
}

function maskTemplateData(actor, data) {
  const alias = String(actor?.getFlag?.("vedmak", "hiddenName") || "").trim();
  if (!alias || !data || typeof data !== "object") return data;
  const real = actor?.name || "";
  if (!real) return data;
  const out = { ...data };
  if (out.name === real) out.name = alias;
  if (out.actorName === real) out.actorName = alias;
  if (out.attacker && typeof out.attacker === "object" && out.attacker.name === real) {
    out.attacker = { ...out.attacker, name: alias };
  }
  if (out.defender && typeof out.defender === "object" && out.defender.name === real) {
    out.defender = { ...out.defender, name: alias };
  }
  if (typeof out.subtitle === "string" && out.subtitle.includes(real)) {
    out.subtitle = out.subtitle.split(real).join(alias);
  }
  return out;
}

/**
 * Простая HTML-карточка в общем стиле системы.
 * @param {Actor|null} actor
 * @param {string} title
 * @param {string} body — HTML
 * @param {object} [opts] — {subtitle, icon, img, cls, rolls, flags, messageMode, speaker}
 */
export function postSimpleCard(actor, title, body, {
  subtitle = "", icon = "", img = "", cls = "", rolls, flags, messageMode, speaker
} = {}) {
  const alias = String(actor?.getFlag?.("vedmak", "hiddenName") || "").trim();
  const real = actor?.name || "";
  const safeTitle = alias && real && String(title).includes(real) ? String(title).split(real).join(alias) : title;
  const safeSub = alias && real && String(subtitle).includes(real) ? String(subtitle).split(real).join(alias) : subtitle;
  const glyph = img
    ? `<img class="card-img" src="${esc(img)}" alt="">`
    : (icon ? `<span class="card-glyph"><i class="${esc(icon)}"></i></span>` : "");
  const content = `<div class="vedmak-card ${cls}"><header class="card-head">`
    + glyph
    + `<div class="card-ident"><span class="card-name">${esc(safeTitle)}</span>`
    + `${safeSub ? `<span class="card-sub">${esc(safeSub)}</span>` : ""}</div></header>`
    + `<div class="card-body">${body}</div></div>`;
  return ChatMessage.create({
    speaker: maskedSpeaker(actor, speaker),
    content,
    rolls,
    flags
  }, { messageMode: defaultMessageMode(messageMode) });
}

/**
 * Шаблонная карточка боя/механики из .hbs-файла.
 */
export async function postTemplateCard({ template, data, actor, flags, rolls, messageMode, speaker }) {
  const renderData = maskTemplateData(actor, data);
  const content = await renderTemplate(template, renderData);
  return ChatMessage.create({
    speaker: maskedSpeaker(actor, speaker),
    content,
    rolls,
    flags: { vedmak: flags ?? {} }
  }, { messageMode: defaultMessageMode(messageMode) });
}

/**
 * Унифицированная `postCard`: понимает и объектный вызов `{ template, data, ... }`,
 * и позиционный `(actor, title, body, opts)` (а также `{ actor, card: { title, subtitle, img, lines }, ... }`).
 */
export function postCard(first, title, body, opts) {
  if (first && typeof first === "object" && !first.documentName && typeof title === "undefined") {
    if (first.template) return postTemplateCard(first);
    if (first.card) {
      const c = first.card;
      const html = Array.isArray(c.lines)
        ? c.lines.map(l => `<p>${esc(l)}</p>`).join("")
        : String(c.body ?? "");
      return postSimpleCard(first.actor ?? null, c.title ?? "", html, {
        subtitle: c.subtitle ?? "",
        icon: c.icon ?? "",
        img: c.img ?? "",
        cls: c.cls ?? first.cls ?? "",
        rolls: first.rolls,
        flags: first.flags,
        messageMode: first.messageMode,
        speaker: first.speaker
      });
    }
  }
  return postSimpleCard(first, title, body, opts);
}
