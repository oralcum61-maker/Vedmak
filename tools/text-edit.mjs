// Добавить правки текстов (PLAN 4.270) в data/text-edits/<файл>.json по адресу записи, а не по тексту целиком.
//   node tools/text-edit.mjs <файл правок> <json со списком правок>
// Правка: {pack, doc, to} + одно из: field ("system.description", "system.definingSkill.effect", …) или
// ability (название способности профессии), trait (название черты расы), power (ключ навыка расы), result (номер
// строки таблицы, с 1). Исходный текст берётся из packs-src: так «from» совпадёт с генератором буква в букву.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const [file, specFile] = process.argv.slice(2);
if (!file || !specFile) { console.error("node tools/text-edit.mjs <файл правок> <json со списком правок>"); process.exit(1); }
const specs = JSON.parse(fs.readFileSync(specFile, "utf8"));
const packs = {};
const load = name => (packs[name] ??= JSON.parse(fs.readFileSync(path.join(ROOT, "packs-src", `${name}.json`), "utf8")));
const get = (obj, p) => p.split(".").reduce((o, k) => o?.[k], obj);

const target = path.join(ROOT, "data", "text-edits", file.endsWith(".json") ? file : `${file}.json`);
const current = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, "utf8")) : { edits: [] };
const byFrom = new Map(current.edits.map(e => [e.from, e]));
let added = 0, changed = 0;
const fail = [];
for (const s of specs) {
  const doc = load(s.pack).find(d => d.name === s.doc);
  if (!doc) { fail.push(`${s.pack}: нет «${s.doc}»`); continue; }
  let from;
  if (s.field) from = get(doc, s.field);
  else if (s.ability) {
    const all = [...(doc.system.branches ?? []), ...(doc.system.altBranches ?? [])].flatMap(b => b.abilities ?? []);
    from = s.ability === doc.system.definingSkill?.name ? doc.system.definingSkill.effect : all.find(a => a.name === s.ability)?.description;
  } else if (s.trait) from = doc.system.traits?.find(t => t.name === s.trait)?.effect;
  else if (s.power) from = doc.system.powers?.find(p => p.key === s.power)?.description;
  else if (s.result) { const r = doc.results?.[s.result - 1]; from = r?.description ?? r?.text; }
  if (typeof from !== "string" || !from.trim()) { fail.push(`${s.doc}: не найден текст (${s.field ?? s.ability ?? s.trait ?? s.power ?? s.result})`); continue; }
  const key = from.trim();
  const note = `${s.pack}/${s.doc}${s.ability ? ` · ${s.ability}` : s.trait ? ` · ${s.trait}` : s.field ? ` · ${s.field}` : ""}`;
  if (byFrom.has(key)) { if (byFrom.get(key).to !== s.to) { byFrom.get(key).to = s.to; changed++; } }
  else { byFrom.set(key, { where: note, from: key, to: s.to }); added++; }
}
const out = { edits: [...byFrom.values()] };
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(out, null, 1) + "\n");
// Список файлов правок — для миграции мира (module/migrations.mjs читает его по сети)
const dir = path.dirname(target);
const files = fs.readdirSync(dir).filter(f => f.endsWith(".json") && f !== "index.json").sort();
fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({ files }, null, 1) + "\n");
console.log(`${path.basename(target)}: добавлено ${added}, изменено ${changed}, всего ${out.edits.length}${fail.length ? `\nне найдено: ${fail.join("; ")}` : ""}`);
