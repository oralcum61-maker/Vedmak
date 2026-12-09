// Разбор CSS для инструментов стенда (PLAN 4.336, 4.340): блоки с учётом комментариев и строк, списки селекторов,
// мёртвые селекторы. Общий для tools/dead-ui.mjs и отчёта о неработающих стилях run.mjs --css-usage.

/** Индекс парной «)» для «(» в позиции open. */
export function closeParen(s, open) {
  let d = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "(") d++;
    else if (s[i] === ")" && --d === 0) return i;
  }
  return s.length - 1;
}
/** Разбить список по запятым верхнего уровня (не внутри :is(), :not()). */
export function splitTop(s) {
  const out = [];
  let d = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") d++;
    else if (ch === ")") d--;
    if (ch === "," && !d) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}
export const classesIn = s => [...s.replace(/url\([^)]*\)|"[^"]*"|'[^']*'/g, "").matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(c => c[1]);
/** Селектор без :not(…): класс под отрицанием элемент не обязан носить (`:not(.vd-x)` — нарочно несуществующий класс для веса). */
export const stripNot = s => {
  let out = "", i = 0;
  while (i < s.length) {
    if (s.startsWith(":not(", i)) { i = closeParen(s, i + 4) + 1; continue; }
    out += s[i++];
  }
  return out;
};
/** Селектор не совпадёт ни с чем: в нём мёртвый класс вне :not(), или мертвы все варианты :is()/:where()/:has(). */
export function selDead(s, dead) {
  let rest = "", i = 0;
  while (i < s.length) {
    const m = /^:(not|is|where|has|matches|-webkit-any)\(/.exec(s.slice(i, i + 16));
    if (m) {
      const open = i + m[0].length - 1, close = closeParen(s, open);
      if (m[1] !== "not" && splitTop(s.slice(open + 1, close)).every(x => selDead(x, dead))) return true;
      i = close + 1;
      continue;
    }
    rest += s[i++];
  }
  return classesIn(rest).some(c => dead.has(c));
}

/** Разбор CSS на блоки: { start (начало селектора, без комментариев перед ним), open, close, pre, children }.
 *  Комментарии и строки пропускаются; граница прелюдии — последняя «;», «{» или «}» вне них. */
export function parseCss(t, i = 0, top = true) {
  const nodes = [];
  let bound = i;
  while (i < t.length) {
    if (t.startsWith("/*", i)) { const e = t.indexOf("*/", i + 2); i = e < 0 ? t.length : e + 2; continue; }
    const ch = t[i];
    if (ch === '"' || ch === "'") { i++; while (i < t.length && t[i] !== ch) i += t[i] === "\\" ? 2 : 1; i++; continue; }
    if (ch === ";") { bound = i + 1; i++; continue; }
    if (ch === "{") {
      let s = bound;
      for (;;) {
        while (s < i && /\s/.test(t[s])) s++;
        if (t.startsWith("/*", s)) { s = t.indexOf("*/", s + 2) + 2; continue; }
        break;
      }
      const [children, close] = parseCss(t, i + 1, false);
      nodes.push({ start: s, open: i, close, pre: t.slice(s, i), children });
      i = close + 1;
      bound = i;
      continue;
    }
    if (ch === "}" && !top) return [nodes, i];
    i++;
  }
  return [nodes, i];
}
