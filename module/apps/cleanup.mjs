// Меню ведущего «Чистка зависших эффектов»: эффекты и флаги, застывшие в мирах от прежних версий системы или от
// прерванных сценариев (бессрочные регенерации, поддержание без заклинателя, сроки, которые некому отсчитать,
// «Решимость» словесной дуэли). Окно ищет по всем акторам мира и по несвязанным токенам сцен, показывает находки
// с галочками и снимает только отмеченное.

import { timeIsUp } from "../magic/timed.mjs";
import { deleteEffectsClamped } from "../magic/buffs.mjs";
import { endMaintained } from "../magic/effects.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Виды находок: подпись в окне и отмечены ли по умолчанию. */
export const STUCK_KINDS = {
  orphanRegen: { label: "Регенерация без срока и без заклинания", checked: true },
  lostMaintain: { label: "Заклинание больше никто не поддерживает", checked: true },
  maintainNoSpell: { label: "Поддержание заклинания, которого у заклинателя нет", checked: true },
  expired: { label: "Срок вышел, а эффект висит", checked: true },
  roundsNoCombat: { label: "Срок в раундах вне боя — отсчитать некому", checked: true },
  orphanPoisonMeta: { label: "Свойства яда (poisonMeta) без статуса «Отравление»", checked: true },
  leshenNoCombat: { label: "Штраф «Отвар из лешего» вне боя", checked: true },
  toxicZero: { label: "Токсичное отравление при 0% токсичности", checked: true },
  aimNoCombat: { label: "Прицеливание (aim) вне боя или от завершённого боя", checked: true },
  ctRefNoCombat: { label: "Невосстановленный штраф Реакции (боевые приёмы) вне боя", checked: true },
  duelState: { label: "Стеки и модификаторы словесного боя вне дуэли", checked: true },
  orphanZone: { label: "Осиротевшая зона на сцене (бой завершён или заклинатель удалён)", checked: true },
  duelResolve: { label: "«Решимость» словесной дуэли (сбросится и кнопкой «Новая дуэль»)", checked: false }
};

function safeFromUuidSync(uuid) {
  if (!uuid) return null;
  try { return fromUuidSync(uuid); } catch { return null; }
}

/** Все акторы, которых касается чистка: мира и несвязанных токенов на сценах. */
function allActors() {
  const out = [...game.actors];
  for (const scene of game.scenes) {
    for (const token of scene.tokens) if (!token.actorLink && token.actor) out.push(token.actor);
  }
  return out;
}

/** Участвует ли актор (или конкретный несвязанный токен) в каком-нибудь бою (тогда сроки в раундах отсчитывает начало хода). */
function inAnyCombat(actor) {
  if (!actor) return false;
  const tokId = actor.isToken ? actor.token?.id : null;
  const sceneId = actor.isToken ? actor.token?.parent?.id : null;
  return game.combats.some(c => c.combatants.some(cb => {
    if (tokId) {
      if (cb.tokenId) return cb.tokenId === tokId && (!sceneId || !cb.sceneId || cb.sceneId === sceneId);
      return cb.actor?.uuid === actor.uuid;
    }
    if (cb.token && !cb.token.actorLink) return false;
    return cb.actor?.uuid === actor.uuid || cb.actorId === actor.id;
  }));
}

/** Поддерживает ли заклинатель заклинание из связи эффекта. */
function stillMaintained(link) {
  const caster = safeFromUuidSync(link.casterUuid);
  return !!caster?.effects?.some(e => e.flags?.vedmak?.maintain?.itemId === link.itemId);
}

/**
 * Найти зависшее.
 * @returns {{id: string, kind: string, actor: Actor|null, scene?: Scene, regionId?: string, effectId: string|null, label: string, where: string}[]}
 */
export function scanStuck() {
  const found = [];
  for (const actor of allActors()) {
    const where = actor.isToken ? `${actor.name} (токен на сцене «${actor.token?.parent?.name ?? "?"}»)` : actor.name;
    const fighting = inAnyCombat(actor);
    for (const e of actor.effects) {
      const f = e.flags?.vedmak ?? {};
      const link = f.spellLink?.maintain ? f.spellLink : f.spellBuff?.maintain ? f.spellBuff : null;
      let kind = null;
      if (link && link.casterUuid && link.itemId && !stillMaintained(link)) kind = "lostMaintain";
      else if (f.maintain?.itemId && !actor.items.has(f.maintain.itemId)) kind = "maintainNoSpell";
      else if (f.poisonMeta && !actor.statuses?.has("poisoned")) kind = "orphanPoisonMeta";
      else if (f.leshenPenalty && !fighting) kind = "leshenNoCombat";
      else if (f.toxicPoison && (Number(actor.system?.toxicity?.total ?? actor.system?.toxicity?.value ?? 0) || 0) <= 0) kind = "toxicZero";
      else if (f.regen && !f.spellLink && !e.isTemporary && !(f.timed?.rounds > 0)) kind = "orphanRegen";
      else if (e.isTemporary && !fighting && timeIsUp(e)) kind = "expired";
      else if (!fighting && !e.isTemporary && (f.timed?.rounds > 0 || f.statusRounds > 0) && !f.toxicPoison) kind = "roundsNoCombat";
      if (kind) found.push({ id: `${actor.uuid}|${e.id}`, kind, actor, effectId: e.id, label: e.name, where });
    }
    const aim = actor.getFlag?.("vedmak", "aim");
    if (aim !== undefined && (!fighting || (aim?.combatId && !game.combats.has(aim.combatId)))) {
      found.push({
        id: `${actor.uuid}|aimNoCombat`, kind: "aimNoCombat", actor, effectId: null,
        label: `Прицеливание${aim?.rounds ? ` (+${aim.rounds})` : ""}`, where
      });
    }
    const refSpent = Number(actor.getFlag?.("vedmak", "ctRefSpent")) || 0;
    if (refSpent > 0 && !fighting) {
      found.push({
        id: `${actor.uuid}|ctRefNoCombat`, kind: "ctRefNoCombat", actor, effectId: null,
        label: `Штраф Реакции −${refSpent} (боевые приёмы)`, where
      });
    }
    const inDuel = actor.getFlag?.("vedmak", "duelResolve") !== undefined;
    const duelStacks = actor.getFlag?.("vedmak", "duelStacks");
    const duelMods = actor.getFlag?.("vedmak", "duelMods");
    if (!inDuel && (duelStacks !== undefined || duelMods !== undefined)) {
      const parts = [duelStacks !== undefined ? "стеки" : "", duelMods !== undefined ? "модификаторы" : ""].filter(Boolean).join(", ");
      found.push({
        id: `${actor.uuid}|duelState`, kind: "duelState", actor, effectId: null,
        label: `Флаги словесного боя (${parts})`, where
      });
    }
    if (inDuel) {
      found.push({ id: `${actor.uuid}|duelResolve`, kind: "duelResolve", actor, effectId: null,
        label: `Решимость ${actor.getFlag("vedmak", "duelResolve")}`, where });
    }
  }
  for (const scene of game.scenes ?? []) {
    for (const region of scene.regions ?? []) {
      const z = region.flags?.vedmak?.zone;
      if (!z) continue;
      const deadCombat = Boolean(z.combatId && !game.combats.has(z.combatId));
      const deadCaster = Boolean(z.actorUuid && !safeFromUuidSync(z.actorUuid));
      if (!deadCombat && !deadCaster) continue;
      const reasons = [deadCombat ? "бой завершён" : "", deadCaster ? "заклинатель удалён" : ""].filter(Boolean).join(", ");
      found.push({
        id: `${region.uuid}|orphanZone`,
        kind: "orphanZone",
        actor: null,
        scene,
        regionId: region.id,
        effectId: null,
        label: `${region.name || "Зона"} (${reasons})`,
        where: `Сцена «${scene.name}»`
      });
    }
  }
  return found;
}

/**
 * Снять выбранное.
 * @param {ReturnType<typeof scanStuck>} items
 * @returns {Promise<number>} сколько снято
 */
export async function clearStuck(items) {
  let n = 0;
  const byActor = new Map();
  const byScene = new Map();
  for (const it of items) {
    if (it.kind === "orphanZone") {
      if (!it.scene || !it.regionId) continue;
      if (!byScene.has(it.scene)) byScene.set(it.scene, []);
      byScene.get(it.scene).push(it.regionId);
      continue;
    }
    if (!it.actor) continue;
    const key = it.actor.uuid ?? it.actor.token?.id ?? it.actor.id;
    let bucket = byActor.get(key);
    if (!bucket) { bucket = { actor: it.actor, list: [] }; byActor.set(key, bucket); }
    bucket.list.push(it);
  }
  for (const [scene, regionIds] of byScene) {
    const live = [...new Set(regionIds)].filter(id => scene.regions?.has(id));
    if (live.length) {
      await scene.deleteEmbeddedDocuments("Region", live);
      n += live.length;
    }
  }
  for (const { actor, list } of byActor.values()) {
    // Поддержание со щитом обнуляет щит — через общую функцию; прочие эффекты — одной пачкой, с урезанием ПЗ бонусов
    const plain = [];
    for (const it of list) {
      if (it.kind === "duelResolve") {
        if (actor.getFlag?.("vedmak", "duelResolve") !== undefined) { await actor.unsetFlag("vedmak", "duelResolve"); n++; }
        if (actor.getFlag?.("vedmak", "duelStacks") !== undefined) await actor.unsetFlag("vedmak", "duelStacks");
        if (actor.getFlag?.("vedmak", "duelMods") !== undefined) await actor.unsetFlag("vedmak", "duelMods");
        continue;
      }
      if (it.kind === "aimNoCombat") {
        if (actor.getFlag?.("vedmak", "aim") !== undefined) { await actor.unsetFlag("vedmak", "aim"); n++; }
        continue;
      }
      if (it.kind === "ctRefNoCombat") {
        if (actor.getFlag?.("vedmak", "ctRefSpent") !== undefined) { await actor.unsetFlag("vedmak", "ctRefSpent"); n++; }
        continue;
      }
      if (it.kind === "duelState") {
        let cleared = false;
        if (actor.getFlag?.("vedmak", "duelStacks") !== undefined) { await actor.unsetFlag("vedmak", "duelStacks"); cleared = true; }
        if (actor.getFlag?.("vedmak", "duelMods") !== undefined) { await actor.unsetFlag("vedmak", "duelMods"); cleared = true; }
        if (cleared) n++;
        continue;
      }
      if (!actor.effects.has(it.effectId)) continue;
      if (actor.effects.get(it.effectId).flags?.vedmak?.maintain) { await endMaintained(actor, it.effectId); n++; }
      else plain.push(it.effectId);
    }
    if (plain.length) { await deleteEffectsClamped(actor, plain); n += plain.length; }
  }
  return n;
}

export class CleanupApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-cleanup",
    tag: "form",
    classes: ["vedmak", "vedmak-dialog", "cleanup-app"],
    window: { title: "Чистка зависших эффектов", resizable: true },
    position: { width: 640, height: 600 },
    form: { handler: CleanupApp.#onSubmit, closeOnSubmit: false },
    actions: { rescan: CleanupApp.#onRescan }
  };

  static PARTS = {
    form: { template: "systems/vedmak/templates/apps/cleanup.hbs", scrollable: [".cleanup-list"] },
    footer: { template: "systems/vedmak/templates/apps/cleanup-footer.hbs" }
  };

  found = [];

  async _prepareContext() {
    this.found = scanStuck();
    const groups = Object.entries(STUCK_KINDS).map(([kind, k]) => ({
      kind, label: k.label,
      rows: this.found.filter(f => f.kind === kind).map(f => ({ id: f.id, label: f.label, where: f.where, checked: k.checked }))
    })).filter(g => g.rows.length);
    return { groups, total: this.found.length };
  }

  static #onRescan() { this.render(); }

  static async #onSubmit(event, form) {
    const picked = new Set([...form.querySelectorAll("input[type=checkbox][data-id]:checked")].map(i => i.dataset.id));
    const items = this.found.filter(f => picked.has(f.id));
    if (!items.length) return ui.notifications.info("Ничего не отмечено.");
    const n = await clearStuck(items);
    ui.notifications.info(`Снято: ${n}.`);
    this.render();
  }
}
