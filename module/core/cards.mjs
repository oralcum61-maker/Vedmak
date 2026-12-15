// Слой 1 (ядро инфраструктуры): единый фасад отправки карточек в чат.
// Устраняет конфликт двух несовместимых `postCard` (util.mjs vs combat/common.mjs).

import { esc, renderTemplate, defaultMessageMode } from "../util.mjs";
import { resolveActor } from "./sockets.mjs";

function maskedSpeaker(actor, speaker) {
  if (speaker) return speaker;
  const sp = ChatMessage.getSpeaker({ actor });
  const alias = String(actor?.getFlag?.("vedmak", "hiddenName") || "").trim();
  if (alias) sp.alias = alias;
  return sp;
}

function hiddenAliasOf(ref) {
  if (!ref || typeof ref !== "object") return "";
  const direct = String(ref.getFlag?.("vedmak", "hiddenName") || "").trim();
  if (direct) return direct;
  const tokDoc = ref.tokenUuid ? fromUuidSync(ref.tokenUuid) : null;
  const tokAlias = String(tokDoc?.getFlag?.("vedmak", "hiddenName") || tokDoc?.actor?.getFlag?.("vedmak", "hiddenName") || "").trim();
  if (tokAlias) return tokAlias;
  const act = resolveActor(ref.actorUuid || ref.uuid || "");
  return String(act?.getFlag?.("vedmak", "hiddenName") || "").trim();
}

function maskRefName(ref, alias) {
  if (!ref || typeof ref !== "object" || ref.name === alias) return ref;
  if (ref.documentName) {
    return {
      id: ref.id ?? "",
      uuid: ref.uuid ?? "",
      actorUuid: ref.actorUuid ?? (ref.documentName === "Actor" ? ref.uuid : (ref.actor?.uuid ?? "")),
      tokenUuid: ref.tokenUuid ?? (ref.documentName === "Token" ? ref.uuid : (ref.token?.uuid ?? "")),
      img: ref.img ?? ref.texture?.src ?? "",
      name: alias
    };
  }
  return { ...ref, name: alias };
}

function maskTemplateData(actor, data, { gmOnly = false } = {}) {
  if (!data || typeof data !== "object") return data;
  let out = null;
  const ensureOut = () => (out ??= { ...data });
  const replaceSub = (real, alias) => {
    const sub = (out ?? data).subtitle;
    if (real && alias && typeof sub === "string" && sub.includes(real)) {
      ensureOut().subtitle = sub.split(real).join(alias);
    }
  };

  const alias = String(actor?.getFlag?.("vedmak", "hiddenName") || "").trim();
  const real = actor?.name || "";
  if (alias && real) {
    const o = ensureOut();
    if (o.name === real) o.name = alias;
    if (o.actorName === real) o.actorName = alias;
    if (o.attacker && typeof o.attacker === "object" && o.attacker.name === real) {
      o.attacker = maskRefName(o.attacker, alias);
    }
    if (o.defender && typeof o.defender === "object" && o.defender.name === real) {
      o.defender = maskRefName(o.defender, alias);
    }
    replaceSub(real, alias);
  }

  if (!gmOnly) {
    for (const key of ["attacker", "defender", "target"]) {
      const ref = (out ?? data)[key];
      if (!ref || typeof ref !== "object") continue;
      const refAlias = hiddenAliasOf(ref);
      if (!refAlias) continue;
      const refReal = String(ref.name || "");
      const o = ensureOut();
      if (ref.name !== refAlias) {
        o[key] = maskRefName(ref, refAlias);
      }
      if (key === "attacker" && refReal && o.attackerName === refReal) o.attackerName = refAlias;
      if (key === "defender" && refReal && o.defenderName === refReal) o.defenderName = refAlias;
      replaceSub(refReal, refAlias);
    }
  }
  return out ?? data;
}

/** Пометить кнопку чат-карточки выполненной (иконка FontAwesome вместо текстовой галочки). */
export function markButtonDone(button, label, { applied = false, tooltip } = {}) {
  if (!button) return;
  if (tooltip !== undefined) button.dataset.tooltip = tooltip;
  button.dataset.done = "1";
  button.disabled = true;
  if (applied) button.classList.add("vd-applied");
  if (label) button.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(label)}`;
}

/**
 * Простая HTML-карточка в общем стиле системы.
 * @param {Actor|null} actor
 * @param {string} title
 * @param {string} body — HTML
 * @param {object} [opts] — {subtitle, icon, img, cls, buttons, rolls, flags, messageMode, speaker}
 */
export function postSimpleCard(actor, title, body, {
  subtitle = "", icon = "", img = "", cls = "", buttons = "", rolls, flags, messageMode, speaker
} = {}) {
  const alias = String(actor?.getFlag?.("vedmak", "hiddenName") || "").trim();
  const real = actor?.name || "";
  const safeTitle = alias && real && String(title).includes(real) ? String(title).split(real).join(alias) : title;
  const safeSub = alias && real && String(subtitle).includes(real) ? String(subtitle).split(real).join(alias) : subtitle;
  const glyph = img
    ? `<img class="card-img" src="${esc(img)}" alt="">`
    : (icon ? `<span class="card-glyph"><i class="${esc(icon)}"></i></span>` : "");
  const btnBlock = buttons ? `<div class="card-buttons">${buttons}</div>` : "";
  const content = `<div class="vedmak-card ${cls}"><header class="card-head">`
    + glyph
    + `<div class="card-ident"><span class="card-name">${esc(safeTitle)}</span>`
    + `${safeSub ? `<span class="card-sub">${esc(safeSub)}</span>` : ""}</div></header>`
    + `<div class="card-body">${body}</div>${btnBlock}</div>`;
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
  const mode = defaultMessageMode(messageMode);
  const gmOnly = mode === "gm" || (mode === "self" && Boolean(game.user?.isGM));
  const renderData = maskTemplateData(actor, data, { gmOnly });
  const content = await renderTemplate(template, renderData);
  return ChatMessage.create({
    speaker: maskedSpeaker(actor, speaker),
    content,
    rolls,
    flags: { vedmak: flags ?? {} }
  }, { messageMode: mode });
}

/**
 * Унифицированная `postCard`: понимает и объектный вызов `{ template, data, ... }`, `{ content, ... }`,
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
        buttons: c.buttons ?? first.buttons ?? "",
        rolls: first.rolls,
        flags: first.flags,
        messageMode: first.messageMode,
        speaker: first.speaker
      });
    }
    if (typeof first.content === "string") {
      const msgData = {
        speaker: maskedSpeaker(first.actor ?? null, first.speaker),
        content: first.content,
        rolls: first.rolls,
        flags: first.flags
      };
      if (first.whisper) msgData.whisper = first.whisper;
      return ChatMessage.create(msgData, { messageMode: defaultMessageMode(first.messageMode) });
    }
  }
  return postSimpleCard(first, title, body, opts);
}
