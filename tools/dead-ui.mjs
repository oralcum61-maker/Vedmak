// Мёртвые кнопки и стили (PLAN 4.335): статический отчёт без Foundry.
//
//   node tools/dead-ui.mjs            — отчёт в tools/bench/results/dead-ui.md (и краткий итог в консоль)
//   node tools/dead-ui.mjs --json     — то же JSON-ом в tools/bench/results/dead-ui.json
//   node tools/dead-ui.mjs --prune    — убрать из styles/*.css правила, которые не совпадут ни с чем (PLAN 4.336):
//     правило целиком, если мертвы все селекторы списка, иначе — мёртвые селекторы из списка; заодно опустевшие
//     @media/@supports и комментарии, стоявшие только над убранным. После — сверить отпечаток стилей
//     (tools/bench/style-snapshot.js, style-diff.mjs) и облик (look-same.mjs).
//
// Кнопки:
//   • data-action="X" в шаблонах и коде, у которого нет обработчика: ни в `actions: { X: … }` окон системы и ядра
//     Foundry, ни в своих слушателях (`dataset.action === "X"`, `[data-action="X"]`, `case "X"`);
//   • data-vedmak="X" (кнопки карточек чата), не зарегистрированные registerChatAction / registerLazyChatAction;
//   • обработчики окон и чата, на которые не ведёт ни одна кнопка и чьё имя нигде больше не встречается строкой.
// Стили:
//   • классы из styles/*.css, которых нет ни в шаблонах и коде системы, ни в коде и шаблонах ядра Foundry (его классы
//     системы перекрашивают). Классы, собираемые на лету (`t-${…}`, `"is-" + …`, `{{#if}} x{{/if}}` с переменной),
//     вынесены отдельно как «возможно живые»: проверка видит только целые слова.
// Это подсказка для чистки, а не приговор: класс может приходить из настройки, из модуля или из данных компендиума.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FOUNDRY = process.env.FOUNDRY_APP || "D:/FoundryVTT-WindowsPortable-14.365/App/resources/app";
const OUT_DIR = path.join(ROOT, "tools/bench/results");

const walk = (dir, exts, skip = []) => {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (skip.some(s => p.includes(s))) return [];
    if (e.isDirectory()) return walk(p, exts, skip);
    return exts.some(x => e.name.endsWith(x)) ? [p] : [];
  });
};
const rel = p => path.relative(ROOT, p).split(path.sep).join("/");
const read = p => fs.readFileSync(p, "utf8");

const codeFiles = [path.join(ROOT, "vedmak.mjs"), ...walk(path.join(ROOT, "module"), [".mjs"])];
const tplFiles = walk(path.join(ROOT, "templates"), [".hbs"]);
const cssFiles = walk(path.join(ROOT, "styles"), [".css"]).filter(f => !f.endsWith(".min.css"));
const code = new Map(codeFiles.map(f => [f, read(f)]));
const tpl = new Map(tplFiles.map(f => [f, read(f)]));
const foundryFiles = [...walk(path.join(FOUNDRY, "client"), [".mjs", ".js"]), ...walk(path.join(FOUNDRY, "templates"), [".hbs", ".html"])];
const foundryText = foundryFiles.map(read).join("\n");

/* ------------------------------------------------------------------ Кнопки */

const where = new Map(); // имя → [файл:строка]
const note = (map, key, file, text, idx) => {
  const line = text.slice(0, idx).split("\n").length;
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(`${rel(file)}:${line}`);
};

/** Кнопки: data-action и data-vedmak с буквальным значением (не {{…}} и не ${…}). */
const usedActions = new Map(), usedChat = new Map();
for (const [f, t] of [...tpl, ...code]) {
  for (const m of t.matchAll(/data-action=(["'])([A-Za-z][\w-]*)\1/g)) note(usedActions, m[2], f, t, m.index);
  for (const m of t.matchAll(/data-vedmak=(["'])([A-Za-z][\w-]*)\1/g)) note(usedChat, m[2], f, t, m.index);
  // dataset.action = "x" / { action: "x" } у кнопок, которые строит код
  for (const m of t.matchAll(/dataset\.action\s*=\s*["']([A-Za-z][\w-]*)["']/g)) note(usedActions, m[1], f, t, m.index);
}

/** Ключи объектов `actions: { … }` (окна ApplicationV2). Разбор по скобкам, без вложенных функций-значений. */
function actionKeys(text) {
  const keys = new Set();
  for (const m of text.matchAll(/\bactions\s*:\s*\{/g)) {
    let i = m.index + m[0].length, depth = 1, start = i;
    while (i < text.length && depth > 0) {
      const c = text[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      i++;
    }
    const body = text.slice(start, i - 1);
    // ключи верхнего уровня: в начале строки или после запятой, перед «:» или «(» (метод)
    let d = 0, tokenStart = 0;
    for (let j = 0; j <= body.length; j++) {
      const c = body[j];
      if (c === "{" || c === "(" || c === "[") d++;
      else if (c === "}" || c === ")" || c === "]") d--;
      if ((c === "," && d === 0) || j === body.length) {
        const part = body.slice(tokenStart, j).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").trim();
        const km = part.match(/^(?:async\s+)?["']?([A-Za-z_$][\w$-]*)["']?\s*[:(]/) ?? part.match(/^([A-Za-z_$][\w$]*)$/);
        if (km) keys.add(km[1]);
        tokenStart = j + 1;
      }
    }
  }
  return keys;
}

const handlers = new Map(); // имя → [файл]
for (const [f, t] of code) for (const k of actionKeys(t)) note(handlers, k, f, t, t.search(new RegExp(`\\b${k}\\b`)));
const coreActions = actionKeys(foundryText);
// Свои слушатели data-action (не через actions: окна)
const manual = new Set();
for (const [, t] of code) {
  for (const m of t.matchAll(/dataset\.action\s*===?\s*["']([A-Za-z][\w-]*)["']/g)) manual.add(m[1]);
  for (const m of t.matchAll(/\[data-action=["']?([A-Za-z][\w-]*)["']?\]/g)) manual.add(m[1]);
  for (const m of t.matchAll(/case\s+["']([A-Za-z][\w-]*)["']\s*:/g)) manual.add(m[1]);
  for (const m of t.matchAll(/["']([A-Za-z][\w-]*)["']\s*:\s*(?:\(\)|async|\(?[a-z_$][\w$]*\)?\s*=>)/g)) manual.add(m[1]); // таблицы { имя: () => … }
}
const chatHandlers = new Map();
for (const [f, t] of code) {
  for (const m of t.matchAll(/register(?:Lazy)?ChatAction\(\s*["']([A-Za-z][\w-]*)["']/g)) note(chatHandlers, m[1], f, t, m.index);
}
// Все строковые литералы кода — имя обработчика, встреченное строкой, считается используемым
const strings = new Set();
for (const [, t] of [...code, ...tpl]) for (const m of t.matchAll(/["'`]([A-Za-z][\w-]{2,})["'`]/g)) strings.add(m[1]);

const deadButtons = [...usedActions].filter(([a]) => !handlers.has(a) && !coreActions.has(a) && !manual.has(a));
// Кнопки чата обрабатывают и без реестра: switch в слушателе (case "defend"), таблицы-объекты обработчиков
// ({ pulseApplyRumor: async (…) => … }), которые потом регистрируются циклом
const objectKeys = new Set();
for (const [, t] of code) {
  for (const m of t.matchAll(/(?:^|[{,\s])([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/gm)) objectKeys.add(m[1]);
  // методы в таблицах обработчиков: { async stunSave(message, button) { … } }
  for (const m of t.matchAll(/^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm)) objectKeys.add(m[1]);
}
const deadChatButtons = [...usedChat].filter(([a]) => !chatHandlers.has(a) && !manual.has(a) && !objectKeys.has(a));
const viaManualOnly = [...usedActions.keys()].filter(a => !handlers.has(a) && !coreActions.has(a) && manual.has(a));
const unusedHandlers = [...handlers].filter(([a]) => !usedActions.has(a) && !manual.has(a)
  && ![...code.values(), ...tpl.values()].some(t => t.includes(`"${a}"`) || t.includes(`'${a}'`) || t.includes(`{{${a}}}`)));
const unusedChat = [...chatHandlers].filter(([a]) => !usedChat.has(a) && !strings.has(a));

/* ------------------------------------------------------------------- Стили */

/** Индекс парной «)» для «(» в позиции open. */
function closeParen(s, open) {
  let d = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "(") d++;
    else if (s[i] === ")" && --d === 0) return i;
  }
  return s.length - 1;
}
/** Разбить список по запятым верхнего уровня (не внутри :is(), :not()). */
function splitTop(s) {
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
const classesIn = s => [...s.replace(/url\([^)]*\)|"[^"]*"|'[^']*'/g, "").matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(c => c[1]);
/** Селектор без :not(…): класс под отрицанием элемент не обязан носить (`:not(.vd-x)` — нарочно несуществующий класс для веса). */
const stripNot = s => {
  let out = "", i = 0;
  while (i < s.length) {
    if (s.startsWith(":not(", i)) { i = closeParen(s, i + 4) + 1; continue; }
    out += s[i++];
  }
  return out;
};
/** Селектор не совпадёт ни с чем: в нём мёртвый класс вне :not(), или мертвы все варианты :is()/:where()/:has(). */
function selDead(s, dead) {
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

const classDefs = new Map(); // класс → [файл:строка]
for (const f of cssFiles) {
  const t = read(f).replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, " "));
  // селекторы — то, что перед «{», вне @-правил с параметрами и значений свойств
  for (const m of t.matchAll(/([^{}]+)\{/g)) {
    const sel = m[1];
    if (/^\s*@/.test(sel) && !/^\s*@(media|supports|layer|container)/.test(sel)) continue;
    for (const c of classesIn(stripNot(sel))) note(classDefs, c, f, t, m.index);
  }
}
// Где ещё бывают классы: журналы правил и описания в компендиумах (packs-src), строки языка
const dataText = [...walk(path.join(ROOT, "packs-src"), [".json"]), ...walk(path.join(ROOT, "lang"), [".json"])].map(read).join("\n");
const ourText = [...code.values(), ...tpl.values(), dataText].join("\n");
const wordIn = (text, w) => new RegExp(`(^|[^\\w-])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\w-])`).test(text);
// Приставки, из которых классы собираются на лету: `t-${…}`, "is-" + …, class="x-{{…}}"
const dynamicPrefixes = new Set();
// приставка с дефисом (`cb-el-${…}`) — любой хвост; без дефиса (`n${i}`) — только число
for (const m of ourText.matchAll(/(?<![\w-])([A-Za-z][\w-]*)(?:\$\{|\{\{|["'`]\s*\+)/g)) dynamicPrefixes.add(m[1]);
const fitsDynamic = (cls, p) => cls.startsWith(p) && (p.endsWith("-") ? cls.length > p.length : /^\d+$/.test(cls.slice(p.length)));
const deadClasses = [], maybeClasses = [];
for (const [cls, locs] of classDefs) {
  if (wordIn(ourText, cls) || wordIn(foundryText, cls)) continue;
  const dyn = [...dynamicPrefixes].find(p => fitsDynamic(cls, p));
  (dyn ? maybeClasses : deadClasses).push({ cls, locs, dyn });
}

/** Правила, у которых каждый селектор списка ссылается на мёртвый класс, — их можно убрать целиком. */
const deadSet = new Set(deadClasses.map(x => x.cls));

/** Разбор CSS на блоки: { start (начало селектора, без комментариев перед ним), open, close, pre, children }.
 *  Комментарии и строки пропускаются; граница прелюдии — последняя «;», «{» или «}» вне них. */
function parseCss(t, i = 0, top = true) {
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

/** Что убрать из файла: [начало, конец, замена] — правила с одними мёртвыми селекторами и мёртвые селекторы списков. */
function pruneEdits(t) {
  const edits = [];
  let rules = 0, sels = 0, bytes = 0;
  const visit = nodes => {
    for (const n of nodes) {
      const pre = n.pre.trim();
      if (pre.startsWith("@")) { visit(n.children); continue; }
      if (/^(from|to|\d+(\.\d+)?%)\b/.test(pre)) continue; // кадры @keyframes
      const list = splitTop(n.pre);
      const alive = list.filter(s => !selDead(s, deadSet));
      if (!alive.length) {
        edits.push([n.start, n.close + 1, "\u0000"]);
        rules++;
        bytes += n.close + 1 - n.start;
        continue;
      }
      if (alive.length < list.length) {
        sels += list.length - alive.length;
        const sep = /,[ \t]*\r?\n/.test(n.pre) ? (t.includes("\r\n") ? ",\r\n" : ",\n") : ", ";
        edits.push([n.start, n.open, alive.map(s => s.trim()).join(sep) + " "]);
      }
      visit(n.children);
    }
  };
  visit(parseCss(t)[0]);
  return { edits, rules, sels, bytes };
}

/** Применить чистку: убранное помечается \0, затем уходят опустевшие обёртки и комментарии, стоявшие только над убранным. */
function applyPrune(t, edits) {
  for (const [s, e, r] of [...edits].sort((a, b) => b[0] - a[0])) t = t.slice(0, s) + r + t.slice(e);
  const ws = "(?:\\s|\\u0000)*";
  for (let k = 0; k < 6; k++) {
    const before = t;
    // @media/@supports/@container/@layer, в которых ничего не осталось
    t = t.replace(new RegExp(`@(?:media|supports|container|layer)[^{};]*\\{${ws}\\}`, "g"), "\u0000");
    // комментарий, за которым только убранное и дальше другой комментарий, конец блока или файла
    t = t.replace(new RegExp(`/\\*(?:(?!\\*/)[\\s\\S])*\\*/(?=[ \\t]*\\r?\\n?${ws}\\u0000${ws}(?:/\\*|\\}|$))`, "g"), "\u0000");
    if (t === before) break;
  }
  const eol = t.includes("\r\n") ? "\r\n" : "\n";
  // строки, где были только убранные куски, — прочь; на месте убранного не оставлять двух пустых строк подряд
  const out = [];
  let cut = false;
  for (const l of t.split(/\r?\n/)) {
    if (l.includes("\u0000") && !l.replace(/\u0000/g, "").trim()) { cut = true; continue; }
    if (cut && !l.trim() && (!out.length || !out.at(-1).trim())) continue;
    out.push(l.replace(/\u0000/g, ""));
    if (l.trim()) cut = false;
  }
  return out.join(eol);
}

const removable = new Map(); // файл → { rules, sels, bytes }
const PRUNE = process.argv.includes("--prune");
for (const f of cssFiles) {
  const t = read(f);
  const { edits, rules, sels, bytes } = pruneEdits(t);
  if (!rules && !sels) continue;
  removable.set(rel(f), { rules, sels, bytes });
  if (PRUNE) fs.writeFileSync(f, applyPrune(t, edits));
}

/* ------------------------------------------------------------------ Отчёт */

const byFile = list => {
  const m = new Map();
  for (const x of list) {
    const file = x.locs[0].split(":")[0];
    if (!m.has(file)) m.set(file, []);
    m.get(file).push(x);
  }
  return [...m].sort((a, b) => b[1].length - a[1].length);
};
const md = [];
md.push("# Мёртвые кнопки и стили", "",
  `Отчёт \`node tools/dead-ui.mjs\` (PLAN 4.335). Шаблонов — ${tplFiles.length}, модулей — ${codeFiles.length}, файлов стилей — ${cssFiles.length}; ` +
  `кнопок data-action — ${usedActions.size}, data-vedmak — ${usedChat.size}; обработчиков окон — ${handlers.size}, чата — ${chatHandlers.size}; ` +
  `классов в стилях — ${classDefs.size}.`, "",
  "Это подсказка для чистки: класс может приходить из настройки или модуля, имя обработчика — собираться из частей. " +
  "Перед удалением — поиск по репозиторию.", "");
md.push(`## Кнопки без обработчика — ${deadButtons.length}`, "");
if (deadButtons.length) { md.push("| data-action | Где |", "|---|---|"); for (const [a, l] of deadButtons) md.push(`| \`${a}\` | ${l.slice(0, 4).join(", ")}${l.length > 4 ? ` … (${l.length})` : ""} |`); }
else md.push("Нет.");
md.push("", `## Кнопки чата без регистрации — ${deadChatButtons.length}`, "");
if (deadChatButtons.length) { md.push("| data-vedmak | Где |", "|---|---|"); for (const [a, l] of deadChatButtons) md.push(`| \`${a}\` | ${l.slice(0, 4).join(", ")} |`); }
else md.push("Нет.");
md.push("", `## Обработчики окон, на которые не ведёт ни одна кнопка — ${unusedHandlers.length}`, "");
if (unusedHandlers.length) { md.push("| Обработчик | Где объявлен |", "|---|---|"); for (const [a, l] of unusedHandlers) md.push(`| \`${a}\` | ${l.join(", ")} |`); }
else md.push("Нет.");
md.push("", `## Действия чата без кнопок — ${unusedChat.length}`, "");
if (unusedChat.length) { md.push("| Действие | Где |", "|---|---|"); for (const [a, l] of unusedChat) md.push(`| \`${a}\` | ${l.join(", ")} |`); }
else md.push("Нет.");
md.push("", `## Классы стилей, которых нет ни в шаблонах, ни в коде — ${deadClasses.length}`, "");
const remTotal = [...removable.values()].reduce((s, r) => ({ rules: s.rules + r.rules, sels: s.sels + r.sels, bytes: s.bytes + r.bytes }), { rules: 0, sels: 0, bytes: 0 });
md.push(`Правил, у которых все селекторы мёртвые (убираются целиком, \`--prune\`): ${remTotal.rules}, ~${(remTotal.bytes / 1024).toFixed(1)} КБ исходника; ` +
  `мёртвых селекторов в живых списках — ${remTotal.sels}${remTotal.rules || remTotal.sels ? " — " : "."}` +
  [...removable].sort((a, b) => b[1].bytes - a[1].bytes).map(([f, r]) => `${f} ${r.rules} (${(r.bytes / 1024).toFixed(1)} КБ)`).join(", ") + ".", "");
for (const [file, list] of byFile(deadClasses)) {
  md.push(`- **${file}** (${list.length}): ${list.map(x => `\`.${x.cls}\``).join(", ")}`);
}
md.push("", `## Возможно живые: собираются на лету — ${maybeClasses.length}`, "");
for (const [file, list] of byFile(maybeClasses)) {
  md.push(`- **${file}** (${list.length}): ${list.map(x => `\`.${x.cls}\` (${x.dyn}…)`).join(", ")}`);
}
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, "dead-ui.md"), md.join("\n") + "\n");
if (process.argv.includes("--json")) {
  fs.writeFileSync(path.join(OUT_DIR, "dead-ui.json"), JSON.stringify({
    deadButtons: Object.fromEntries(deadButtons), deadChatButtons: Object.fromEntries(deadChatButtons),
    unusedHandlers: Object.fromEntries(unusedHandlers), unusedChat: Object.fromEntries(unusedChat),
    deadClasses, maybeClasses
  }, null, 1));
}
if (process.argv.includes("--debug")) console.log("через свои слушатели:", viaManualOnly.join(", "));
console.log(`Кнопок без обработчика: ${deadButtons.length}; кнопок чата без регистрации: ${deadChatButtons.length}; ` +
  `обработчиков без кнопок: ${unusedHandlers.length}; действий чата без кнопок: ${unusedChat.length}; ` +
  `мёртвых классов: ${deadClasses.length} (ещё ${maybeClasses.length} собираются на лету). Отчёт — ${rel(path.join(OUT_DIR, "dead-ui.md"))}`
  + (PRUNE ? `\nУбрано: правил ${remTotal.rules}, селекторов из списков ${remTotal.sels}, ~${(remTotal.bytes / 1024).toFixed(1)} КБ.` : ""));
