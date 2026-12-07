// Текст способности на карточке (PLAN 4.303–4.304): суть — первой фразой, остальное — пунктами под «Правила», числа с
// единицами выделены. Общий для навыков высшего вампира, способностей профессий и персонажей мастера.

import { esc } from "../util.mjs";

/** Числа с единицами и пороги — жирным: «10 ОК», «СЛ 14», «Превращение 3», «1d6 раундов», «+2», «−3». */
const NUM_RE = /(СЛ\s*\d+|(?:Превращение|Порог(?:ом)? крови|навык роли)\s+\d+|\d+d\d+(?:\s*[+−-]\s*\d+)?(?:\s+раунд(?:а|ов)?)?|[+−]\d+|\d+(?:[,.]\d+)?\s*(?:ОК|Вын|ПЗ|ПБ|О\.У\.?|м(?![а-яё])|раунд(?:а|ов)?|ход(?:а|ов)?|час(?:а|ов)?|минут[аы]?|кроны?|крон|%))/g;

/** Экранировать и выделить числа. */
export const markNumbers = s => esc(s).replace(NUM_RE, "<b>$1</b>");

/** Фразы текста: по переводу строки и по точке, за которой — пробел и заглавная буква, кавычка или скобка. */
export function sentences(text) {
  return String(text ?? "")
    .split(/\n+|(?<=[.!?…])\s+(?=[«(А-ЯЁA-Z0-9])/)
    .map(x => x.trim().replace(/^[•·–—-]\s*/, ""))
    .filter(Boolean);
}

/**
 * Простой текст из HTML описания, если в нём только абзацы и переносы (без ссылок @UUID, таблиц, выделения); иначе null —
 * такое описание показывается как есть.
 */
export function plainFromHtml(html) {
  const src = String(html ?? "");
  if (src.includes("@") || /<(?!\/?(?:p|br)\b)[a-z/]/i.test(src)) return null;
  const marked = src.replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n");
  return new DOMParser().parseFromString(marked, "text/html").body.textContent.trim();
}

/**
 * Разбить текст способности: { summary, rules } — HTML первой фразы и пунктов. drop — фраза-зачин, которую карточка
 * уже показывает иначе (плашками, метками): отбрасывается, если первая фраза ей соответствует.
 */
export function abilityText(text, { drop = null } = {}) {
  const list = sentences(text);
  if (drop && drop.test(list[0] ?? "")) list.shift();
  const [first = "", ...rest] = list;
  return { summary: first ? markNumbers(first) : "", rules: rest.map(markNumbers) };
}
