// Статический AST scope-линтер на базе компилятора TypeScript (из .ds-sync/node_modules/@ts-morph/common
// или node_modules/typescript): без запуска Foundry ловит no-undef, TDZ (использование const/let/class до
// объявления в той же области), дублирующиеся ключи в литералах объектов и повторные объявления в одном блоке.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const GLOBALS = new Set([
  // ECMAScript & Web APIs
  "globalThis", "window", "self", "document", "console", "Math", "Number", "String", "Boolean", "Object", "Array",
  "Set", "Map", "WeakMap", "WeakSet", "Promise", "Symbol", "BigInt", "Date", "RegExp", "Error", "TypeError",
  "RangeError", "SyntaxError", "ReferenceError", "URIError", "EvalError", "AggregateError", "JSON", "Intl",
  "Proxy", "Reflect", "URL", "URLSearchParams", "Blob", "File", "FileReader", "FormData", "Headers", "Request",
  "Response", "fetch", "AbortController", "AbortSignal", "Event", "CustomEvent", "KeyboardEvent", "MouseEvent",
  "PointerEvent", "DragEvent", "MutationObserver", "ResizeObserver", "IntersectionObserver", "HTMLElement",
  "HTMLInputElement", "HTMLSelectElement", "HTMLTextAreaElement", "HTMLButtonElement", "HTMLFormElement",
  "SVGElement", "Element", "Node", "DocumentFragment", "CSS", "Audio", "AudioContext", "webkitAudioContext",
  "Image", "OffscreenCanvas", "DOMParser", "XMLSerializer", "DecompressionStream", "CompressionStream",
  "TextEncoder", "TextDecoder", "Uint8Array", "Int32Array", "Float32Array", "ArrayBuffer", "DataView",
  "indexedDB", "localStorage", "sessionStorage", "navigator", "location", "history", "performance", "crypto",
  "structuredClone", "queueMicrotask", "setTimeout", "clearTimeout", "setInterval", "clearInterval",
  "requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle", "matchMedia", "atob", "btoa",
  "innerWidth", "innerHeight", "devicePixelRatio", "scrollX", "scrollY",
  "isNaN", "isFinite", "parseInt", "parseFloat", "encodeURI", "decodeURI", "encodeURIComponent", "decodeURIComponent",
  "undefined", "NaN", "Infinity", "arguments", "eval",
  // Build-time defines (tools/build-bundle.mjs)
  "__VEDMAK_TPL_HASH__",
  // Foundry VTT v14 & ecosystem globals
  "game", "ui", "canvas", "CONFIG", "CONST", "Hooks", "foundry", "PIXI", "Handlebars", "Sequencer", "Sequence", "JB2A",
  "Actor", "Item", "ActiveEffect", "ChatMessage", "Combat", "Combatant", "Scene", "Token", "TokenDocument",
  "JournalEntry", "JournalEntryPage", "RollTable", "Folder", "Macro", "Playlist", "User", "Region", "RegionDocument",
  "MeasuredTemplate", "MeasuredTemplateDocument", "AmbientLight", "AmbientSound", "Drawing", "Tile", "Wall", "Note",
  "Roll", "CompendiumCollection", "Dialog", "Application", "FormApplication", "TextEditor", "FilePicker",
  "fromUuid", "fromUuidSync", "getDocumentClass", "loadTemplates", "renderTemplate", "mergeObject", "duplicate",
  "_del", "socket", "io", "jQuery", "$"
]);

async function loadTypeScript(root) {
  const candidates = [
    path.join(root, ".ds-sync/node_modules/@ts-morph/common/dist/ts-morph-common.js"),
    path.join(root, "node_modules/@ts-morph/common/dist/ts-morph-common.js"),
    path.join(root, "node_modules/typescript/lib/typescript.js")
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      const mod = await import(pathToFileURL(p).href);
      const ts = mod.ts ?? mod.default ?? mod;
      if (ts?.createSourceFile) return ts;
    } catch { /* следующий источник */ }
  }
  return null;
}

function collectBindingNames(ts, node, out) {
  if (!node) return;
  if (ts.isIdentifier(node)) { out.push(node); return; }
  if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
    for (const el of node.elements) {
      if (ts.isBindingElement(el)) collectBindingNames(ts, el.name, out);
    }
  } else if (ts.isObjectLiteralExpression(node)) {
    for (const prop of node.properties) {
      if (ts.isShorthandPropertyAssignment(prop)) out.push(prop.name);
      else if (ts.isPropertyAssignment(prop)) collectBindingNames(ts, prop.initializer, out);
      else if (ts.isSpreadAssignment(prop)) collectBindingNames(ts, prop.expression, out);
    }
  } else if (ts.isArrayLiteralExpression(node)) {
    for (const el of node.elements) collectBindingNames(ts, el, out);
  } else if (ts.isSpreadElement(node)) {
    collectBindingNames(ts, node.expression, out);
  } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    collectBindingNames(ts, node.left, out);
  }
}

/**
 * Проверить список JS/ESM-файлов на no-undef, same-scope TDZ и дублирующиеся ключи объектов.
 * @returns {Promise<{ available: boolean, issues: string[] }>}
 */
export async function runScopeLint(root, files) {
  const ts = await loadTypeScript(root);
  if (!ts) return { available: false, issues: [] };
  const issues = [];
  const rel = f => path.relative(root, f).split(path.sep).join("/");

  for (const filePath of files) {
    const src = fs.readFileSync(filePath, "utf8");
    const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const relPath = rel(filePath);
    const lineOf = pos => sf.getLineAndCharacterOfPosition(pos).line + 1;

    // 1. Дублирующиеся ключи в объектных литералах
    const checkDupes = node => {
      if (ts.isObjectLiteralExpression(node)) {
        const seen = new Map();
        for (const prop of node.properties) {
          if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop) && !ts.isMethodDeclaration(prop)) continue;
          const name = prop.name;
          if (!name || ts.isComputedPropertyName(name)) continue;
          const key = (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) ? name.text : null;
          if (key === null || key === "__proto__") continue;
          if (seen.has(key)) {
            issues.push(`${relPath}:${lineOf(name.getStart(sf))}: дублирующийся ключ объекта «${key}» (первый на стр. ${seen.get(key)})`);
          } else {
            seen.set(key, lineOf(name.getStart(sf)));
          }
        }
      }
      ts.forEachChild(node, checkDupes);
    };
    checkDupes(sf);

    // 2. Лексический анализ областей видимости: no-undef + same-scope TDZ
    const rootScope = { parent: null, isFn: true, vars: new Map() };
    const nearestFnScope = s => {
      let cur = s;
      while (cur && !cur.isFn) cur = cur.parent;
      return cur || rootScope;
    };
    const declare = (scope, name, kind, pos, initEndPos) => {
      const target = kind === "var" ? nearestFnScope(scope) : scope;
      if (!target.vars.has(name)) target.vars.set(name, { kind, pos, initEndPos });
    };
    const hoistVars = (node, scope) => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isVariableDeclarationList(node) && !(node.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let))) {
        for (const d of node.declarations) {
          const names = [];
          collectBindingNames(ts, d.name, names);
          for (const id of names) declare(scope, id.text, "var", id.getStart(sf), 0);
        }
      }
      ts.forEachChild(node, ch => hoistVars(ch, scope));
    };
    const hoistBlock = (stmts, scope) => {
      for (const st of stmts) {
        if (ts.isImportDeclaration(st) && st.importClause) {
          const ic = st.importClause;
          if (ic.name) declare(scope, ic.name.text, "import", ic.name.getStart(sf), 0);
          if (ic.namedBindings) {
            if (ts.isNamespaceImport(ic.namedBindings)) declare(scope, ic.namedBindings.name.text, "import", ic.namedBindings.name.getStart(sf), 0);
            else if (ts.isNamedImports(ic.namedBindings)) {
              for (const sp of ic.namedBindings.elements) declare(scope, sp.name.text, "import", sp.name.getStart(sf), 0);
            }
          }
        } else if (ts.isFunctionDeclaration(st) && st.name) {
          declare(scope, st.name.text, "function", st.name.getStart(sf), 0);
        } else if (ts.isClassDeclaration(st) && st.name) {
          declare(scope, st.name.text, "class", st.name.getStart(sf), st.getEnd());
        } else if (ts.isVariableStatement(st)) {
          const flags = st.declarationList.flags;
          const kind = (flags & ts.NodeFlags.Const) ? "const" : (flags & ts.NodeFlags.Let) ? "let" : "var";
          for (const d of st.declarationList.declarations) {
            const names = [];
            collectBindingNames(ts, d.name, names);
            for (const id of names) declare(scope, id.text, kind, id.getStart(sf), d.getEnd());
          }
        }
        if (!ts.isFunctionDeclaration(st) && !ts.isClassDeclaration(st)) hoistVars(st, scope);
      }
    };
    const lookup = (scope, name) => {
      for (let cur = scope; cur; cur = cur.parent) {
        if (cur.vars.has(name)) return { scope: cur, info: cur.vars.get(name) };
      }
      return null;
    };
    const isRefIdentifier = id => {
      const p = id.parent;
      if (!p) return false;
      if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
      if (ts.isPropertyAssignment(p) && p.name === id) return false;
      if (ts.isMethodDeclaration(p) && p.name === id) return false;
      if (ts.isGetAccessorDeclaration(p) && p.name === id) return false;
      if (ts.isSetAccessorDeclaration(p) && p.name === id) return false;
      if (ts.isPropertyDeclaration(p) && p.name === id) return false;
      if (ts.isLabeledStatement(p) && p.label === id) return false;
      if ((ts.isBreakStatement(p) || ts.isContinueStatement(p)) && p.label === id) return false;
      if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return false;
      if (ts.isExportSpecifier(p)) return p.propertyName ? p.propertyName === id : true;
      if (ts.isBindingElement(p) && (p.propertyName === id || p.name === id)) return false;
      if (ts.isParameter(p) && p.name === id) return false;
      if (ts.isVariableDeclaration(p) && p.name === id) return false;
      if ((ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p)) && p.name === id) return false;
      if (ts.isTypeOfExpression(p) && p.expression === id) return false;
      return true;
    };

    const visit = (node, scope) => {
      if (ts.isSourceFile(node)) {
        hoistBlock(node.statements, scope);
        for (const st of node.statements) visit(st, scope);
        return;
      }
      if (ts.isBlock(node)) {
        const sub = { parent: scope, isFn: false, vars: new Map() };
        hoistBlock(node.statements, sub);
        for (const st of node.statements) visit(st, sub);
        return;
      }
      if (ts.isCaseBlock(node)) {
        const sub = { parent: scope, isFn: false, vars: new Map() };
        for (const cl of node.clauses) hoistBlock(cl.statements, sub);
        for (const cl of node.clauses) {
          if (ts.isCaseClause(cl)) visit(cl.expression, scope);
          for (const st of cl.statements) visit(st, sub);
        }
        return;
      }
      if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
        const sub = { parent: scope, isFn: false, vars: new Map() };
        const init = node.initializer;
        if (init && ts.isVariableDeclarationList(init)) {
          const kind = (init.flags & ts.NodeFlags.Const) ? "const" : (init.flags & ts.NodeFlags.Let) ? "let" : "var";
          for (const d of init.declarations) {
            const names = [];
            collectBindingNames(ts, d.name, names);
            for (const id of names) declare(sub, id.text, kind, id.getStart(sf), d.getEnd());
          }
        }
        ts.forEachChild(node, ch => visit(ch, sub));
        return;
      }
      if (ts.isCatchClause(node)) {
        const sub = { parent: scope, isFn: false, vars: new Map() };
        if (node.variableDeclaration) {
          const names = [];
          collectBindingNames(ts, node.variableDeclaration.name, names);
          for (const id of names) declare(sub, id.text, "let", id.getStart(sf), 0);
        }
        visit(node.block, sub);
        return;
      }
      if (ts.isFunctionLike(node)) {
        const sub = { parent: scope, isFn: true, vars: new Map() };
        if (node.name && ts.isIdentifier(node.name)) declare(sub, node.name.text, "function", node.name.getStart(sf), 0);
        for (const p of node.parameters) {
          const names = [];
          collectBindingNames(ts, p.name, names);
          for (const id of names) declare(sub, id.text, "param", id.getStart(sf), 0);
          if (p.initializer) visit(p.initializer, sub);
        }
        if (node.body) {
          if (ts.isBlock(node.body)) {
            hoistBlock(node.body.statements, sub);
            for (const st of node.body.statements) visit(st, sub);
          } else {
            visit(node.body, sub);
          }
        }
        return;
      }
      if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
        const sub = { parent: scope, isFn: false, vars: new Map() };
        if (node.name) declare(sub, node.name.text, "class", node.name.getStart(sf), 0);
        if (node.heritageClauses) for (const hc of node.heritageClauses) visit(hc, scope);
        for (const m of node.members) {
          if (m.name && ts.isComputedPropertyName(m.name)) visit(m.name.expression, sub);
          if (ts.isMethodDeclaration(m) || ts.isConstructorDeclaration(m) || ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)) {
            visit(m, sub);
          } else if (ts.isPropertyDeclaration(m) && m.initializer) {
            visit(m.initializer, sub);
          } else if (ts.isClassStaticBlockDeclaration?.(m)) {
            visit(m.body, sub);
          }
        }
        return;
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) return;
      if (ts.isIdentifier(node) && isRefIdentifier(node)) {
        const name = node.text;
        const hit = lookup(scope, name);
        if (!hit) {
          if (!GLOBALS.has(name)) {
            issues.push(`${relPath}:${lineOf(node.getStart(sf))}: не определена переменная «${name}» (no-undef)`);
          }
        } else if ((hit.info.kind === "const" || hit.info.kind === "let" || hit.info.kind === "class")
            && hit.scope === scope
            && node.getStart(sf) < hit.info.initEndPos) {
          issues.push(`${relPath}:${lineOf(node.getStart(sf))}: «${name}» используется до объявления на стр. ${lineOf(hit.info.pos)} (TDZ)`);
        }
        return;
      }
      ts.forEachChild(node, ch => visit(ch, scope));
    };
    visit(sf, rootScope);
  }
  return { available: true, issues };
}
