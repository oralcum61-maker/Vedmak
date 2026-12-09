// Неработающие стили по живому браузеру (PLAN 4.340): `run.mjs --css-usage` (только Edge). Протокол отладки отмечает
// правила собранных стилей, которые хоть раз совпали с элементом (CSS.startRuleUsageTracking / takeCoverageDelta), —
// за все сценарии прогона, с перезагрузками. В конце — отчёт results/css-usage.md: правила, которые не сработали ни
// разу, по исходным файлам styles/. Это не приговор, как и dead-ui: правило может ждать окна, до которого прогон не
// дошёл, настройки клиента или состояния (наведение, фокус) — такие вынесены отдельно.
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseCss, splitTop } from "../../lib/css.mjs";

const BUNDLES = ["styles/vedmak-core.min.css", "styles/vedmak-rare.min.css"];
/** Состояния, которых прогон без мыши и клавиатуры не вызывает. */
const STATE = /:(hover|focus|focus-visible|focus-within|active|-moz-[\w-]+)\b|::?(-webkit-[\w-]+|-moz-[\w-]+|selection|placeholder|backdrop)\b/;
const norm = s => s.replace(/\s+|["']/g, "");

export function createCssUsage(repo) {
  const texts = new Map(BUNDLES.map(f => [readFileSync(join(repo, f), "utf8"), f]));
  const used = new Map(BUNDLES.map(f => [f, new Set()]));
  let foreign = 0;
  return {
    /** Включить отметку правил в странице (после входа в мир и после каждой перезагрузки). */
    async attach(b) {
      if (b.kind !== "edge") return;
      b.__sheets = new Map();
      await b.send("DOM.enable");
      await b.send("CSS.enable");
      await b.send("CSS.startRuleUsageTracking");
    },
    /** Забрать отметки с прошлого раза (перед перезагрузкой и после сценария). */
    async collect(b) {
      if (b.kind !== "edge" || !b.__sheets) return;
      const r = await b.send("CSS.takeCoverageDelta");
      for (const u of r.result?.coverage ?? []) {
        if (!u.used) continue;
        let file = b.__sheets.get(u.styleSheetId);
        if (file === undefined) {
          const t = await b.send("CSS.getStyleSheetText", { styleSheetId: u.styleSheetId });
          file = texts.get(t.result?.text ?? "") ?? null;
          b.__sheets.set(u.styleSheetId, file);
          if (!file) foreign++;
        }
        if (file) used.get(file).add(u.startOffset);
      }
    },
    /** Отчёт: какие правила собранных стилей не сработали ни разу, сгруппировано по исходникам. */
    report(outDir, scenarios) {
      // Исходник правила — по селектору без пробелов и кавычек (сборщик их сжимает)
      const srcOf = new Map();
      const walk = d => readdirSync(d).flatMap(n => {
        const p = join(d, n);
        return statSync(p).isDirectory() ? walk(p) : (p.endsWith(".css") && !p.endsWith(".min.css") ? [p] : []);
      });
      for (const f of walk(join(repo, "styles"))) {
        const t = readFileSync(f, "utf8");
        const visit = nodes => nodes.forEach(n => {
          if (!n.pre.trim().startsWith("@")) srcOf.set(norm(n.pre), relative(repo, f).split(sep).join("/"));
          visit(n.children);
        });
        visit(parseCss(t)[0]);
      }
      const total = { rules: 0, used: 0, state: 0, cond: 0, dead: 0 };
      const byFile = new Map();
      for (const [text, bundle] of texts) {
        const usedSet = used.get(bundle);
        const visit = (nodes, cond) => nodes.forEach(n => {
          const pre = n.pre.trim();
          if (pre.startsWith("@")) {
            if (/^@(keyframes|font-face|property|page)/.test(pre)) return;
            return visit(n.children, cond || /^@(media|supports|container)/.test(pre));
          }
          if (/^(from|to|\d+(\.\d+)?%)/.test(pre)) return;
          total.rules++;
          if (usedSet.has(n.start)) { total.used++; return; }
          if (splitTop(pre).every(s => STATE.test(s))) { total.state++; return; }
          if (cond) { total.cond++; return; }
          total.dead++;
          const src = srcOf.get(norm(pre)) ?? `${bundle} (исходник не найден)`;
          if (!byFile.has(src)) byFile.set(src, []);
          byFile.get(src).push(pre.length > 160 ? pre.slice(0, 157) + "…" : pre);
          visit(n.children, cond);
        });
        visit(parseCss(text)[0], false);
      }
      const md = ["# Неработающие стили по живому браузеру", "",
        `Отчёт \`run.mjs --css-usage\` (PLAN 4.340): сценариев — ${scenarios}. Правил в собранных стилях — ${total.rules}; ` +
        `сработали хоть раз — ${total.used}; не сработали: в состояниях (наведение, фокус, ползунок) — ${total.state}, ` +
        `под @media/@supports — ${total.cond}, **прочие — ${total.dead}**.${foreign ? ` Чужих таблиц стилей с отметками — ${foreign}.` : ""}`, "",
        "Прочие — кандидаты в мёртвые, но не приговор: окно, до которого прогон не дошёл, настройка клиента (`body.vd-lite`), " +
        "редкое состояние документа. Перед удалением — поиск по репозиторию и `dead-ui.mjs`.", ""];
      for (const [file, list] of [...byFile].sort((a, b) => b[1].length - a[1].length)) {
        md.push(`## ${file} — ${list.length}`, "", ...list.map(s => `- \`${s.replace(/`/g, "'")}\``), "");
      }
      writeFileSync(join(outDir, "css-usage.md"), md.join("\n") + "\n");
      return total;
    }
  };
}
