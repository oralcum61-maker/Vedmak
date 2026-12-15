// Ленивые помощники жизненного пути, мастера создания и расследований.
// ВАЖНО: lifepath.mjs, wizard.mjs и investigation-app.mjs импортируются ТОЛЬКО динамически (code-splitting chunks/).

import { lifepathRegion } from "./bio-context.mjs";
import { ensureRareCss } from "../../apps/lazy-ui.mjs";

let _lpMod;
export const loadLifepath = () => (_lpMod ??= import("../../character/lifepath.mjs"));

/** Идёт бросок пути для конкретного листа: второй щелчок не бросает ту же строку дважды. */
const LIFEPATH_BUSY = new WeakSet();

/** Новый жизненный путь по расе, происхождению, профессии и возрасту с листа. */
export function newLifepath(actor) {
  const witcher = actor.system.raceKey === "witcher" || actor.system.professionKey === "witcher";
  return {
    rolls: {}, witcher,
    age: Number.parseInt(actor.system.details.age) || (witcher ? 80 : 25),
    region: lifepathRegion(actor.system),
    race: actor.system.raceKey || "human",
    // Магу — путь мага «Тома Хаоса» (стр. 18): книга предлагает его вместо обычного
    kind: actor.system.professionKey === "mage" ? "tomeMage" : "",
    gender: actor.system.details.gender ?? ""
  };
}

/** Жизненный путь карточками: броски хранятся в system.lifepath, разделы собираются заново. */
export async function prepareLifepathContext(sheet) {
  if (!sheet.actor.system.lifepath) return null;
  const lpMod = await loadLifepath();
  const saved = lpMod.readLifepath(sheet.actor.system.lifepath);
  if (!saved) return null;
  // Путь бросается по шагу: next — следующий бросок, пока путь не брошен до конца
  const lp = lpMod.buildFromSaved(foundry.utils.deepClone(saved));
  const nextAction = sheet.isEditable ? "lifepathStep" : null;
  // Для чтения — летопись; в правке — карточки со списками и костями у каждой строки
  const edit = sheet.lifepathEdit && sheet.isEditable;
  return {
    edit, age: saved.age, next: lp.next,
    cards: edit ? lpMod.lifepathCards(lp.sections, { editable: true, action: "lifepathReroll", nextAction, noteAction: "lifepathNote" }) : null,
    story: edit ? null : lpMod.lifepathStory(lp.sections, { nextAction, sectionAction: nextAction && "lifepathSection" }),
    summary: lp.next ? [] : lpMod.lifepathSummary(lp.effects)
  };
}

/** Поменять сохранённый жизненный путь. Недостающие после правки броски делаются кнопкой «Бросить». */
export async function saveLifepath(actor, mutate) {
  const lpMod = await loadLifepath();
  const data = lpMod.readLifepath(actor.system.lifepath);
  if (!data) return;
  mutate(data, lpMod);
  await actor.update({ "system.lifepath": lpMod.writeLifepath(data) });
}

/**
 * Следующий бросок пути — в чат. `initialData` — уже прочитанный путь (или новый),
 * `mutate` — что поменять перед броском (переброс строки, сброс всего).
 */
export async function stepLifepath(sheet, initialData = undefined, mutate = null) {
  if (LIFEPATH_BUSY.has(sheet)) return;
  LIFEPATH_BUSY.add(sheet);
  try {
    const lpMod = await loadLifepath();
    const data = initialData ?? lpMod.readLifepath(sheet.actor.system.lifepath);
    if (!data) return;
    mutate?.(data, lpMod);
    const res = await lpMod.rollLifepathStep(data.rolls, lpMod.savedOpts(data));
    await sheet.actor.update({ "system.lifepath": lpMod.writeLifepath(data) });
    if (res) await lpMod.postLifepathRolls(sheet.actor, res.rows, { roll: res.roll });
  } finally {
    LIFEPATH_BUSY.delete(sheet);
  }
}

/* --------------------- Действия жизненного пути и ленивых окон --------------------- */

export function onLifepathEdit() {
  this.lifepathEdit = !this.lifepathEdit;
  this.render();
}

/** Переброс строки: она бросается заново (в чат), зависящие от неё — следующими шагами. */
export async function onLifepathReroll(_event, target) {
  await stepLifepath(this, undefined, (data, lpMod) => lpMod.rerollPath(data.rolls, target.dataset.path));
}

export async function onLifepathRerollAll() {
  const ok = await foundry.applications.api.DialogV2.confirm({
    classes: ["vedmak", "vedmak-dialog"],
    window: { title: "Жизненный путь" },
    content: "<p>Перебросить весь жизненный путь? Он начнётся заново с первого броска; поведение ведьмака по десятилетиям сохранится.</p>"
  });
  if (ok) await stepLifepath(this, undefined, data => {
    data.rolls = Object.fromEntries(Object.entries(data.rolls).filter(([k]) => k.endsWith(".risk")));
  });
}

export async function onLifepathStep() {
  await stepLifepath(this);
}

/** Бросить раздел: броски карточки по одному — каждый в чат и сразу на лист. */
export async function onLifepathSection() {
  if (LIFEPATH_BUSY.has(this)) return;
  LIFEPATH_BUSY.add(this);
  try {
    const lpMod = await loadLifepath();
    const data = lpMod.readLifepath(this.actor.system.lifepath);
    if (!data) return;
    await lpMod.rollLifepathSection(data.rolls, lpMod.savedOpts(data), async res => {
      await this.actor.update({ "system.lifepath": lpMod.writeLifepath(data) });
      await lpMod.postLifepathRolls(this.actor, res.rows, { roll: res.roll });
    });
  } finally {
    LIFEPATH_BUSY.delete(this);
  }
}

/** Добросить остаток пути разом — все броски одной карточкой в чат. */
export async function onLifepathRest() {
  // Тот же замок, что у «Раздела»: второй щелчок читал бы путь до записи первого — две разные карточки в чате,
  // а на листе остался бы только второй результат
  if (LIFEPATH_BUSY.has(this)) return;
  LIFEPATH_BUSY.add(this);
  try {
    const lpMod = await loadLifepath();
    const data = lpMod.readLifepath(this.actor.system.lifepath);
    if (!data) return;
    const res = lpMod.rollLifepathRest(data.rolls, lpMod.savedOpts(data));
    await this.actor.update({ "system.lifepath": lpMod.writeLifepath(data) });
    await lpMod.postLifepathRolls(this.actor, res.rows);
  } finally {
    LIFEPATH_BUSY.delete(this);
  }
}

/**
 * Начать жизненный путь персонажу без него: по расе, происхождению и возрасту с листа.
 * Первый бросок — сразу, остальные — кнопкой «Бросить» по одному.
 */
export async function onLifepathRoll() {
  await stepLifepath(this, newLifepath(this.actor));
}

/** Начать путь без бросков: каждый результат выбирается из списка в карточках правки. */
export async function onLifepathChoose() {
  const lpMod = await loadLifepath();
  this.lifepathEdit = true;
  await this.actor.update({ "system.lifepath": lpMod.writeLifepath(newLifepath(this.actor)) });
}

/** Своё описание строки: окно с текстом книги и полем для своего. */
export async function onLifepathNote(_event, target) {
  const [, lpMod] = await Promise.all([ensureRareCss(), loadLifepath()]);
  const saved = lpMod.readLifepath(this.actor.system.lifepath);
  const entry = saved && lpMod.findEntry(lpMod.buildFromSaved(foundry.utils.deepClone(saved)), target.dataset.path);
  if (!entry) return;
  const notes = foundry.utils.deepClone(saved.notes ?? {});
  if (!await lpMod.editLifepathNote(entry, notes)) return;
  // Пока окно было открыто, путь могли поменять: записываем только эту строку
  const path = entry.path;
  await saveLifepath(this.actor, data => {
    data.notes = { ...data.notes };
    if (notes[path]) data.notes[path] = notes[path];
    else delete data.notes[path];
  });
}

export async function onLifepathClear() {
  const ok = await foundry.applications.api.DialogV2.confirm({
    classes: ["vedmak", "vedmak-dialog"],
    window: { title: "Жизненный путь" }, content: "<p>Убрать жизненный путь с листа? Биография и то, что мастер уже выдал, останутся.</p>"
  });
  if (!ok) return;
  this.lifepathEdit = false;
  await this.actor.update({ "system.lifepath": "" });
}

/** Ленивое открытие окна расследований. */
export function onOpenInvestigation() {
  return Promise.all([ensureRareCss(), import("../../apps/investigation-app.mjs")]).then(([, m]) => m.InvestigationApp.open());
}

/** Ленивое открытие мастера создания персонажа. */
export async function onOpenWizard() {
  const [, { CharacterWizard }] = await Promise.all([ensureRareCss(), import("../../character/wizard.mjs")]);
  new CharacterWizard({ actor: this.actor }).render(true);
}
