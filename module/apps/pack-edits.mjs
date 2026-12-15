// Правки компендиумов системы (PLAN 4.255). Обновление системы — через Foundry или выгрузкой — заменяет её компендиумы
// целиком, и правки ведущего в них пропадали. Теперь каждая правка, новая запись или удаление в компендиуме системы
// сохраняется копией в компендиум мира «Правки компендиумов: …» (мир обновление не трогает). При загрузке ведущий
// сверяет: запись в компендиуме системы пришла заново (её время правки не то, что запомнено при сохранении) — правка
// возвращается. Правки, сделанные до этой версии, можно забрать из копии компендиума («Дублировать компендиум» в мир
// до обновления) — окно «Правки компендиумов» в настройках системы.

import { refuse, compareRu, esc } from "../util.mjs";

const SYS = "vedmak";
/** Компендиум мира для копий — по виду записей. */
const STORES = {
  Item: { name: "vedmak-edits-items", label: "Правки компендиумов: предметы" },
  Actor: { name: "vedmak-edits-actors", label: "Правки компендиумов: актёры" },
  JournalEntry: { name: "vedmak-edits-journal", label: "Правки компендиумов: журналы" },
  RollTable: { name: "vedmak-edits-tables", label: "Правки компендиумов: таблицы" },
  Macro: { name: "vedmak-edits-macros", label: "Правки компендиумов: макросы" },
  Scene: { name: "vedmak-edits-scenes", label: "Правки компендиумов: сцены" }
};
const docClass = type => CONFIG[type].documentClass;
const Compendiums = () => foundry.documents.collections?.CompendiumCollection ?? globalThis.CompendiumCollection;
const isSystemPack = pack => pack?.metadata.packageType === "system" && pack.metadata.packageName === SYS;
const flagOf = doc => doc.getFlag?.(SYS, "packEdit") ?? doc.flags?.[SYS]?.packEdit ?? null;

const storePending = new Map();

/** Компендиум мира для копий вида type; нет — создать (только ведущий, с защитой от параллельного создания). */
async function storeFor(type, create = true) {
  const s = STORES[type];
  if (!s) return null;
  const found = game.packs.find(p => p.metadata.packageType === "world" && p.metadata.name === s.name);
  if (found || !create || !game.user.isGM) return found ?? null;
  if (!storePending.has(type)) {
    const p = Compendiums().createCompendium({ type, label: s.label, name: s.name, packageType: "world" })
      .finally(() => storePending.delete(type));
    storePending.set(type, p);
  }
  return storePending.get(type);
}

/** Записать копию (заменяя прежнюю, с откатом при ошибке создания). */
async function writeCopy(type, data) {
  const store = await storeFor(type);
  if (!store) return null;
  const Cls = docClass(type);
  const old = await store.getDocument(data._id);
  const backup = old ? old.toObject() : null;
  if (old) await old.delete({ vedmakPackEdit: true });
  try {
    return await Cls.create(data, { pack: store.collection, keepId: true, vedmakPackEdit: true });
  } catch (err) {
    if (backup) {
      await Cls.create(backup, { pack: store.collection, keepId: true, vedmakPackEdit: true })
        .catch(rbErr => console.error("vedmak | откат копии правки компендиума", rbErr));
    }
    throw err;
  }
}

/* ------------------------------ Возврат правок ------------------------------ */

/** Все копии правок: [{ copy, flag, type }]. */
async function copies() {
  const out = [];
  for (const type of Object.keys(STORES)) {
    const store = await storeFor(type, false);
    if (!store) continue;
    for (const copy of await store.getDocuments()) {
      const flag = flagOf(copy);
      if (flag?.pack) out.push({ copy, flag, type });
    }
  }
  return out;
}

/** Данные копии для компендиума системы — без отметки копии. */
function restoreData(copy) {
  const data = copy.toObject();
  delete data.flags?.[SYS]?.packEdit;
  return data;
}

/**
 * Вернуть правки, которых нет в компендиумах системы (после обновления там записи из сборки). Компендиум на время
 * открывается и снова запирается. @returns {Promise<string[]>} имена возвращённых
 */
export async function restoreEdits({ force = null } = {}) {
  if (!game.user.isGM) return [];
  const list = await copies();
  const restored = [];
  const relock = new Map();
  try {
    for (const { copy, flag, type } of list) {
      if (force && !force.has(copy.uuid)) continue;
      const pack = game.packs.get(flag.pack);
      if (!pack) continue;
      const index = await pack.getIndex({ fields: ["_stats.modifiedTime", "folder"] });
      const cur = index.get(copy.id);
      const fresh = !cur || cur._stats?.modifiedTime !== flag.sysModified;
      if (!force && !(flag.deleted ? !!cur : fresh)) continue;
      if (pack.locked) {
        await pack.configure({ locked: false });
        relock.set(pack.collection, pack);
      }
      try {
        const Cls = docClass(type);
        if (flag.deleted) {
          if (cur) await (await pack.getDocument(copy.id))?.delete({ vedmakPackEdit: true });
        } else {
          const data = restoreData(copy);
          // Папка — та, где запись сейчас; новой записи — своя, если такая папка в компендиуме есть
          data.folder = cur ? cur.folder ?? null : pack.folders.has(data.folder) ? data.folder : null;
          // Предварительная проверка схемы TypeDataModel ДО удаления существующей записи компендиума
          new Cls(foundry.utils.deepClone(data), { pack: pack.collection });
          const existingDoc = cur ? await pack.getDocument(copy.id) : null;
          const backup = existingDoc ? existingDoc.toObject() : null;
          if (existingDoc) await existingDoc.delete({ vedmakPackEdit: true });
          let made;
          try {
            made = await Cls.create(data, { pack: pack.collection, keepId: true, vedmakPackEdit: true });
            if (!made) throw new Error(`Не удалось создать запись «${copy.name}» в компендиуме ${pack.collection}`);
          } catch (createErr) {
            if (backup) {
              await Cls.create(backup, { pack: pack.collection, keepId: true, vedmakPackEdit: true })
                .catch(rbErr => console.error(`vedmak | откат записи «${copy.name}» в компендиум`, rbErr));
            }
            throw createErr;
          }
          await copy.update({ [`flags.${SYS}.packEdit.sysModified`]: made._stats?.modifiedTime ?? null }, { vedmakPackEdit: true });
        }
        restored.push(`${copy.name} — ${pack.title}`);
      } catch (err) {
        console.error(`vedmak | возврат правки «${copy.name}»`, err);
      }
    }
  } finally {
    for (const pack of relock.values()) {
      await pack.configure({ locked: true }).catch(err => console.error(`vedmak | не удалось запереть компендиум ${pack.collection}`, err));
    }
  }
  return restored;
}

/* ------------------------------ Правки из копии компендиума ------------------------------ */

/** Сравниваемое содержание записи: без служебного (время, порядок, папка, права, отметки копий); ключи — по алфавиту. */
function content(data) {
  const strip = o => {
    if (Array.isArray(o)) return o.map(strip);
    if (!o || typeof o !== "object") return o;
    const out = {};
    for (const k of Object.keys(o).sort()) {
      if (["_stats", "sort", "folder", "ownership"].includes(k)) continue;
      out[k] = strip(o[k]);
    }
    return out;
  };
  const d = strip(data);
  delete d.flags?.[SYS]?.packEdit;
  delete d.flags?.core;
  return JSON.stringify(d);
}

/** Правлена ли запись в Foundry (сама или вложенная): у собранных сборщиком «кем изменено» пусто. */
function editedInFoundry(data) {
  if (data?._stats?.lastModifiedBy) return true;
  for (const k of ["items", "effects", "pages", "results"]) if ((data?.[k] ?? []).some(editedInFoundry)) return true;
  return false;
}

/**
 * Записи копии компендиума (мира), отличные от компендиума системы с тем же видом: та же запись (по id) с другим
 * содержанием или новая. edited — запись правили в Foundry (не только обновление её поменяло).
 * @returns {Promise<{source, items: [{id, name, isNew, edited}]}>}
 */
export async function diffCopy(worldPack) {
  const type = worldPack.documentName;
  const systemPacks = game.packs.filter(p => isSystemPack(p) && p.documentName === type);
  const indexes = await Promise.all(systemPacks.map(async p => ({ pack: p, index: await p.getIndex() })));
  const copyDocs = await worldPack.getDocuments();
  // Источник — компендиум системы, где нашлось больше всего тех же id
  const hits = indexes.map(x => ({ ...x, n: copyDocs.filter(d => x.index.has(d.id)).length })).sort((a, b) => b.n - a.n);
  const source = hits[0]?.n ? hits[0] : null;
  if (!source) return { source: null, items: [] };
  const items = [];
  const current = new Map((await source.pack.getDocuments()).map(d => [d.id, d]));
  for (const d of copyDocs) {
    const cur = current.get(d.id);
    const data = d.toObject();
    if (!cur) { items.push({ id: d.id, name: d.name, isNew: true, edited: true }); continue; }
    if (content(data) !== content(cur.toObject())) items.push({ id: d.id, name: d.name, isNew: false, edited: editedInFoundry(data) });
  }
  return { source: source.pack, items, docs: new Map(copyDocs.map(d => [d.id, d])) };
}

/** Перенести выбранные записи копии как правки компендиума системы и сразу вернуть их туда. */
export async function adoptFromCopy(worldPack, ids) {
  const { source, docs } = await diffCopy(worldPack);
  if (!source) return [];
  const type = worldPack.documentName;
  const made = [];
  for (const id of ids) {
    const d = docs.get(id);
    if (!d) continue;
    const data = d.toObject();
    foundry.utils.setProperty(data, `flags.${SYS}.packEdit`, { pack: source.collection, sysModified: null, at: Date.now(),
      by: game.user.name, from: worldPack.title });
    made.push(await writeCopy(type, data));
  }
  return restoreEdits({ force: new Set(made.filter(Boolean).map(c => c.uuid)) });
}

/** Забыть сохранённую правку: больше не возвращать (сама запись в компендиуме системы не меняется). */
export async function forgetEdit(uuid) {
  const copy = await fromUuid(uuid);
  if (!copy || !flagOf(copy)) return false;
  await copy.delete({ vedmakPackEdit: true });
  return true;
}

/** Сравнить поля сохранённой правки с текущей записью в системном компендиуме (PLAN 4.363). */
export async function diffSavedEdit(copyUuid) {
  const copy = await fromUuid(copyUuid);
  const flag = copy ? flagOf(copy) : null;
  if (!copy || !flag?.pack) return [];
  const pack = game.packs.get(flag.pack);
  const sysDoc = pack ? await pack.getDocument(copy.id).catch(() => null) : null;
  const flatCopy = foundry.utils.flattenObject(restoreData(copy));
  const flatSys = sysDoc ? foundry.utils.flattenObject(sysDoc.toObject()) : {};
  const keys = new Set([...Object.keys(flatCopy), ...Object.keys(flatSys)]);
  const diffs = [];
  for (const k of [...keys].sort()) {
    if (k.startsWith("_stats.") || k === "_id" || k === "sort" || k === "folder" || k.startsWith("ownership")) continue;
    const a = flatSys[k];
    const b = flatCopy[k];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    diffs.push({
      path: k,
      sysVal: a === undefined ? "—" : (typeof a === "object" ? JSON.stringify(a) : String(a)).slice(0, 140),
      editVal: b === undefined ? "—" : (typeof b === "object" ? JSON.stringify(b) : String(b)).slice(0, 140)
    });
  }
  return diffs;
}

/** Экспортировать все сохранённые правки в JSON для переноса в другой мир. */
export async function exportPackEditsJson() {
  const list = await copies();
  return JSON.stringify({
    format: "vedmak-pack-edits-v1",
    exportedAt: new Date().toISOString(),
    edits: list.map(({ copy, type }) => ({ type, data: copy.toObject() }))
  }, null, 2);
}

/** Импортировать правки из JSON в текущий мир и вернуть их в системные компендиумы. */
export async function importPackEditsJson(rawJson) {
  if (!game.user.isGM) return [];
  const parsed = JSON.parse(rawJson);
  const list = Array.isArray(parsed?.edits) ? parsed.edits : [];
  const importedUuids = new Set();
  for (const row of list) {
    if (!row?.type || !STORES[row.type] || !row?.data?._id) continue;
    const saved = await writeCopy(row.type, row.data);
    if (saved) importedUuids.add(saved.uuid);
  }
  if (!importedUuids.size) return [];
  return restoreEdits({ force: importedUuids });
}

/* ------------------------------ Окно ------------------------------ */

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export class PackEditsApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-pack-edits",
    classes: ["vedmak", "vedmak-dialog", "pack-edits"],
    window: { title: "Правки компендиумов", icon: "fa-solid fa-box-archive", resizable: true },
    position: { width: 660, height: 660 },
    actions: {
      forget: PackEditsApp.#onForget,
      inspect: PackEditsApp.#onInspect,
      compare: PackEditsApp.#onCompare,
      adopt: PackEditsApp.#onAdopt,
      restore: PackEditsApp.#onRestore,
      exportJson: PackEditsApp.#onExportJson,
      importJson: PackEditsApp.#onImportJson
    }
  };

  static PARTS = { body: { template: "systems/vedmak/templates/apps/pack-edits.hbs", scrollable: [".pe-scroll"] } };

  /** Сравнение с копией: { pack, source, items } */
  compared = null;

  async _prepareContext() {
    const list = await copies();
    const edits = list.map(({ copy, flag }) => ({ uuid: copy.uuid, name: copy.name, img: copy.img,
      pack: game.packs.get(flag.pack)?.title ?? flag.pack, deleted: !!flag.deleted, from: flag.from ?? "",
      when: flag.at ? new Date(flag.at).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" }) : "", by: flag.by ?? "" }))
      .sort((a, b) => compareRu(a.pack, b.pack) || compareRu(a.name, b.name));
    const worldPacks = game.packs.filter(p => p.metadata.packageType === "world" && STORES[p.documentName]
      && !Object.values(STORES).some(s => s.name === p.metadata.name)).map(p => ({ id: p.collection, label: `${p.title} (${p.documentName})`,
      selected: p.collection === this.compared?.pack }));
    return { edits, worldPacks, compared: this.compared };
  }

  static async #onForget(event, target) {
    const uuid = target.closest("[data-uuid]").dataset.uuid;
    const ok = await foundry.applications.api.DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"], window: { title: "Забыть правку" },
      content: "<p>Правку больше не возвращать после обновлений? Сама запись в компендиуме сейчас не изменится.</p>", rejectClose: false });
    if (ok && await forgetEdit(uuid)) this.render();
  }

  static async #onCompare() {
    const id = this.element.querySelector("select[name=copy]")?.value;
    const pack = game.packs.get(id);
    if (!pack) return refuse("Выберите копию компендиума.");
    const { source, items } = await diffCopy(pack);
    this.compared = { pack: id, source: source?.title ?? "", items };
    if (!source) ui.notifications.warn("В этой копии нет записей компендиумов системы.");
    this.render();
  }

  static async #onAdopt() {
    const pack = game.packs.get(this.compared?.pack);
    const ids = [...this.element.querySelectorAll("input[name=adopt]:checked")].map(i => i.value);
    if (!pack || !ids.length) return refuse("Отметьте записи для переноса.");
    const done = await adoptFromCopy(pack, ids);
    ui.notifications.info(`Правки перенесены в компендиумы системы: ${done.length}.`);
    this.compared = null;
    this.render();
  }

  static async #onRestore() {
    const done = await restoreEdits();
    ui.notifications.info(done.length ? `Возвращено правок: ${done.length}.` : "Все правки уже на месте.");
    this.render();
  }

  static async #onInspect(_ev, target) {
    const uuid = target.closest("[data-uuid]")?.dataset.uuid;
    if (!uuid) return;
    const diffs = await diffSavedEdit(uuid);
    const rows = diffs.length
      ? diffs.slice(0, 40).map(d => `<tr><td><code>${esc(d.path)}</code></td><td>${esc(d.sysVal)}</td><td><b>${esc(d.editVal)}</b></td></tr>`).join("")
      : `<tr><td colspan="3">Отличий от текущей записи в системе не найдено.</td></tr>`;
    new DialogV2({
      window: { title: "Сравнение полей правки", icon: "fa-solid fa-code-compare" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 620 },
      content: `<div style="max-height:420px;overflow:auto"><table class="vd-diff-tbl" style="width:100%;font-size:12px"><thead><tr><th>Поле</th><th>В системе</th><th>Ваша правка</th></tr></thead><tbody>${rows}</tbody></table></div>`,
      buttons: [{ action: "ok", label: "Закрыть", default: true }]
    }).render({ force: true });
  }

  static async #onExportJson() {
    const json = await exportPackEditsJson();
    await navigator.clipboard?.writeText?.(json).catch(() => {});
    ui.notifications.info("JSON правок компендиумов скопирован в буфер обмена.");
  }

  static async #onImportJson() {
    const raw = await DialogV2.prompt({
      window: { title: "Импорт правок компендиумов (JSON)", icon: "fa-solid fa-file-import" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 520 },
      content: `<div class="vedmak-roll-dialog"><textarea name="json" rows="8" placeholder="Вставьте JSON из экспорта правок…"></textarea></div>`,
      ok: { label: "Импортировать", callback: (_e, b) => String(b.form.elements.json?.value ?? "").trim() },
      rejectClose: false
    });
    if (!raw) return;
    try {
      const done = await importPackEditsJson(raw);
      ui.notifications.info(`Импортировано и применено правок: ${done.length}.`);
      this.render();
    } catch (err) {
      ui.notifications.error(`Ошибка JSON: ${err.message}`);
    }
  }
}
