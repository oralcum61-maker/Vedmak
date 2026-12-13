// Боевой помощник ведущего для чудовищ и НИП: тактическая сводка хода, выбор приоритетной цели,
// быстрые способности бестиария, проверка знаний игроками с автооткрытием сведений и разделка туши.

import { MONSTER_CLASSES } from "../data/actor/monster.mjs";
import { unlockBestiaryEntry } from "../campaign/party-bestiary.mjs";
import { RESIST_KEYS } from "../config/combat.mjs";
import { STATUS_EFFECTS, statusRollMods } from "./statuses.mjs";
import { applyStatus } from "./damage.mjs";
import { actorToken, actorTokenDoc, resolveActor, postCard, asGM, registerGMHandler, displayActorName } from "./common.mjs";
import { spawnPlacementFor } from "../core/levels.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { findRecentMessage, verifiedCheckTotal, actorVisibleOnScene } from "../core/sockets.mjs";
import { registerChatAction } from "./chat-actions.mjs";
import { currencyForName } from "../character/money.mjs";
import { giveItems } from "../crafting/craft.mjs";
import { esc, cleanHtml, normName, refuse, partyActors, renderTemplate } from "../util.mjs";
import { playSound } from "../fx/sounds.mjs";
import { stripTags, parseAbilityMeta, analyzeMonsterTactics, STATUS_MATCHERS, SUSCEPT_SHORT } from "./tactics-analyze.mjs";
export { parseAbilityMeta, analyzeMonsterTactics };

const { DialogV2 } = foundry.applications.api;

/** Применить способность чудовища из HUD: карточка в чат + кнопки состояний и броска навыка. */
export async function triggerMonsterAbility(actor, index, { rollSkillNow = false } = {}) {
  const raw = actor?.system?.abilities?.[index];
  if (!raw) return null;
  const meta = parseAbilityMeta(actor, raw);
  const buttons = [];
  for (const st of meta.statuses) {
    buttons.push({ action: `monsterStatus:${st.id}`, label: `Наложить «${st.name}» цели` });
  }
  if (rollSkillNow && meta.skillKey) {
    await actor.rollSkill(meta.skillKey, { subtitle: `Способность: ${raw.name}` });
  }
  const hiddenAlias = String(actor.getFlag("vedmak", "hiddenName") || "").trim();
  const subtitle = hiddenAlias
    ? hiddenAlias
    : `${actor.name} · ${MONSTER_CLASSES[actor.system.monsterClass] ?? "Существо"}`;
  return postCard({
    template: "systems/vedmak/templates/chat/monster-tactic.hbs",
    data: {
      actorName: actor.name,
      actorImg: actor.img,
      title: raw.name,
      subtitle,
      html: cleanHtml(raw.description),
      tags: meta.tags,
      buttons
    },
    actor,
    flags: { monsterAbility: { actorUuid: actor.uuid, index, statuses: meta.statuses.map(s => s.id), dc: meta.dc } }
  });
}

/* --------------------- Проверка знаний о чудовище --------------------- */

function hasStorybook(actor) {
  return (actor?.itemTypes?.gear ?? []).some(g => normName(g.name) === "книга сказок" && !g.system?.stored && (g.system?.quantity ?? 1) > 0);
}

/** Отправить в чат карточку «Что известно о существе?» с кнопками броска для игроков (СЛ скрыта!). */
export async function promptMonsterKnowledge(actor) {
  if (!actor || actor.type !== "monster") return null;
  const sys = actor.system;
  const facts = [
    sys.info?.height ? `Рост: ${sys.info.height}` : "",
    sys.info?.weight ? `Вес: ${sys.info.weight}` : ""
  ].filter(Boolean).join(" · ");

  return postCard({
    template: "systems/vedmak/templates/chat/monster-lore-prompt.hbs",
    data: {
      actorName: actor.name,
      actorImg: actor.img,
      facts
    },
    actor,
    flags: {
      monsterLore: {
        monsterUuid: actor.uuid
      }
    }
  });
}

/** Игрок для броска знаний: выделенный свой персонаж или привязанный персонаж пользователя. */
function pickLearnerActor() {
  const ctrl = canvas?.tokens?.controlled?.find(t => t.actor?.type === "character" && t.actor.isOwner)?.actor;
  if (ctrl) return ctrl;
  if (game.user.character?.type === "character" && game.user.character.isOwner) return game.user.character;
  return game.actors.find(a => a.type === "character" && a.isOwner) ?? null;
}

function buildUnlockedLoreHtml(monster, kind) {
  const sys = monster.system;
  if (kind === "common") {
    const body = sys.commonKnowledge?.trim() || "<p>В народе об этой твари ходят лишь смутные слухи.</p>";
    return `<div data-lore-unlocked="common"><h4>Народные поверья</h4>${body}</div>`;
  }
  const cls = MONSTER_CLASSES[sys.monsterClass] ?? sys.monsterClass;
  const weak = [];
  if (sys.weakness === "silver") weak.push("серебро");
  else if (sys.weakness === "meteorite") weak.push("метеоритная сталь");
  for (const k of sys.susceptibilities ?? []) weak.push(SUSCEPT_SHORT[k] ?? RESIST_KEYS[k] ?? k);
  if (sys.info?.susceptText) weak.push(sys.info.susceptText);
  const metaLine = `<p><b>Класс:</b> ${esc(cls)}${weak.length ? ` · <b>Уязвимости:</b> ${esc(weak.join(", "))}` : ""}</p>`;
  const body = sys.witcherKnowledge?.trim() || "<p>Особых заметок цеха об этой особи нет.</p>";
  return `<div data-lore-unlocked="witcher"><h4>Ведьмачьи знания</h4>${metaLine}${body}</div>`;
}

async function writeUnlockedLoreGM(monsterUuid, kind) {
  const monster = resolveActor(monsterUuid);
  if (!monster || monster.type !== "monster") return;
  // Записываем в общий мировой «Бестиарий отряда» (не теряется между сценами и копиями токенов — F6!)
  await unlockBestiaryEntry(monster, kind, { encounteredDelta: 0 }).catch(() => {});
  // При открытии ведьмачьих знаний снимаем анти-спойлерную маску с твари
  if ((kind === "witcher" || kind === "both") && monster.getFlag("vedmak", "hiddenName")) {
    await monster.unsetFlag("vedmak", "hiddenName").catch(() => {});
  }
  const marker = `data-lore-unlocked="${kind}"`;
  const cur = String(monster.system.playerNotes ?? "");
  if (cur.includes(marker)) return;
  const block = buildUnlockedLoreHtml(monster, kind);
  const updates = { "system.playerNotes": cur ? `${cur}\n${block}` : block };
  // Даём игрокам «Ограниченный» доступ к листу, чтобы открытые знания читались и на листе существа
  if ((monster.ownership?.default ?? 0) < CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED) {
    updates["ownership.default"] = CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
  }
  await monster.update(updates);
}

/* --------------------- Автоматическая разделка туши --------------------- */

async function evalLootQuantity(rawQty) {
  const q = String(rawQty || "1").trim().replace(/[кk]/gi, "d").replace(/\s+/g, "");
  if (/^\d+$/.test(q)) return { count: Number(q), formula: "", rolled: null };
  const m = q.match(/^(\d*d\d+(?:[+-]\d+)?)(?:\/(\d+))?$/i);
  if (!m) return { count: 1, formula: "", rolled: null };
  const r = await new Roll(m[1]).evaluate();
  const div = Number(m[2]) || 1;
  const count = Math.max(0, Math.floor(r.total / div));
  return { count, formula: q, rolled: r };
}

/** Разделать тушу чудовища: рассчитать все формулы добычи, сложить предметы в актёр «Добыча» (или герою) и отметить взятым. */
export async function harvestMonsterLoot(monster, { targetActor = null, noteLine = "" } = {}) {
  if (!monster || monster.type !== "monster") return null;
  if (!game.user.isGM && !monster.isOwner) return refuse("Разделать добычу чудовища может ведущий.");

  const rows = foundry.utils.deepClone(monster.system.toObject().loot ?? []);
  const pendingIdx = rows.map((r, i) => (!r.taken && r.name ? i : -1)).filter(i => i >= 0);
  if (!pendingIdx.length) {
    ui.notifications.info(`У «${monster.name}» вся добыча уже собрана.`);
    return null;
  }

  const harvestedItems = [];
  const summaryLines = [];
  if (noteLine) summaryLines.push(noteLine);
  const rolls = [];
  const coinGrants = {};

  for (const idx of pendingIdx) {
    const row = rows[idx];
    // Монеты — прямо в кошелёк выбранного героя либо в сундук добычи
    const curKey = !row.uuid ? currencyForName(row.name) : null;
    if (curKey) {
      const ev = await evalLootQuantity(row.quantity);
      if (ev.rolled) rolls.push(ev.rolled);
      row.taken = true;
      if (targetActor?.type === "character") {
        if (ev.count > 0) {
          coinGrants[curKey] = (coinGrants[curKey] ?? 0) + ev.count;
          summaryLines.push(`${row.name}: +${ev.count}${ev.formula ? ` (${ev.formula})` : ""} → кошелёк ${targetActor.name}.`);
        } else {
          summaryLines.push(`${row.name}: пусто (${ev.formula || row.quantity}).`);
        }
        continue;
      }
      if (ev.count > 0) {
        summaryLines.push(`${row.name}: выпало ${ev.count}${ev.formula ? ` (${ev.formula})` : ""}.`);
        harvestedItems.push({
          data: {
            name: `${row.name} (${ev.count})`,
            type: "gear",
            img: "icons/commodities/currency/coins-assorted-mix-copper-silver-gold.webp",
            system: { category: "general", quantity: 1, weight: 0, cost: ev.count, description: `<p>Монеты с добычи (${esc(monster.name)}).</p>` }
          },
          quantity: 1
        });
      } else {
        summaryLines.push(`${row.name}: пусто (${ev.formula}).`);
      }
      continue;
    }

    const ev = await evalLootQuantity(row.quantity);
    if (ev.rolled) rolls.push(ev.rolled);
    row.taken = true;

    if (ev.count <= 0) {
      summaryLines.push(`${row.name}: не удалось срезать целым (выпало 0 из ${ev.formula || row.quantity}).`);
      continue;
    }

    let doc = row.uuid ? await fromUuid(row.uuid).catch(() => null) : null;
    if (doc?.documentName === "RollTable") {
      const draws = Math.min(ev.count, 10);
      const drawnNames = [];
      for (let d = 0; d < draws; d++) {
        const res = await doc.draw({ displayChat: false }).catch(() => null);
        if (res?.roll) rolls.push(res.roll);
        for (const entry of res?.results ?? []) {
          const itemDoc = entry.documentUuid ? await fromUuid(entry.documentUuid).catch(() => null) : null;
          if (itemDoc?.documentName === "Item") {
            harvestedItems.push({ data: itemDoc.toObject(), quantity: 1 });
            drawnNames.push(itemDoc.name);
          } else {
            const label = String(entry.name || entry.description || "").replace(/<[^>]+>/g, "").trim();
            if (!label) continue;
            harvestedItems.push({
              data: {
                name: label,
                type: "gear",
                img: entry.img || "icons/containers/bags/pack-leather-brown.webp",
                system: { category: "general", quantity: 1, weight: 0.2, cost: 5, description: `<p>Выпало по таблице «${esc(doc.name)}» с существа «${esc(monster.name)}».</p>` }
              },
              quantity: 1
            });
            drawnNames.push(label);
          }
        }
      }
      summaryLines.push(`${row.name} (${draws}× по таблице): ${drawnNames.length ? drawnNames.join(", ") : "пусто"}.`);
      continue;
    }
    if (!doc) {
      const pack = game.packs.get("vedmak.components");
      if (pack) {
        const hit = (await pack.getIndex()).find(e => normName(e.name) === normName(row.name));
        if (hit) doc = await pack.getDocument(hit._id);
      }
    }
    const itemData = doc ? doc.toObject() : {
      name: row.name,
      type: "component",
      img: "icons/commodities/biological/organ-heart-red.webp",
      system: { group: "hides", quantity: ev.count, weight: 0.5, cost: 20, description: `<p>Трофей с существа «${esc(monster.name)}».</p>` }
    };
    harvestedItems.push({ data: itemData, quantity: ev.count });
    summaryLines.push(`${row.name} ×${ev.count}${ev.formula ? ` (бросок ${ev.formula})` : ""}.`);
  }

  await monster.update({ "system.loot": rows });

  let container = targetActor;
  if (!container && harvestedItems.length && game.user.isGM) {
    const folder = game.folders.find(f => f.type === "Actor" && f.name === "Добыча")
      ?? await Folder.create({ name: "Добыча", type: "Actor", color: "#5c4a28" });
    container = await Actor.create({
      name: `Добыча: ${monster.name}`,
      type: "loot",
      img: monster.img || "icons/containers/bags/pack-leather-brown.webp",
      folder: folder.id,
      ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER }
    });
    const mTok = actorTokenDoc(monster, canvas?.scene) ?? actorToken(monster)?.document ?? null;
    if (mTok && canvas?.scene) {
      await canvas.scene.createEmbeddedDocuments("Token", [{
        name: `Добыча: ${monster.name}`,
        actorId: container.id,
        actorLink: true,
        x: mTok.x,
        y: mTok.y,
        ...spawnPlacementFor(mTok, canvas.scene),
        texture: { src: "icons/containers/bags/pack-leather-brown.webp" },
        disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL
      }]);
    }
  }

  if (container && harvestedItems.length) {
    await giveItems(container, harvestedItems);
  }
  if (container?.type === "character" && Object.keys(coinGrants).length) {
    const patch = {};
    for (const [k, amt] of Object.entries(coinGrants)) {
      patch[`system.money.${k}`] = (container.system.money?.[k] ?? 0) + amt;
    }
    await container.update(patch);
  }

  playSound("harvest");

  return postCard({
    template: "systems/vedmak/templates/chat/alchemy.hbs",
    data: {
      title: `Разделка: ${monster.name}`,
      subtitle: container ? `Сложено в «${container.name}»` : "Трофеи осмотрены",
      lines: summaryLines,
      buttons: container ? [{ action: "openHarvestContainer", label: `Открыть «${container.name}»` }] : []
    },
    actor: monster,
    rolls,
    flags: { harvest: { containerUuid: container?.uuid ?? "" } }
  });
}

/** Сбросить отметку «взято» у всей добычи чудовища (ведущему). */
export async function resetAllMonsterLoot(monster) {
  if (!game.user.isGM || !monster) return;
  const rows = foundry.utils.deepClone(monster.system.toObject().loot ?? []);
  for (const r of rows) r.taken = false;
  await monster.update({ "system.loot": rows });
  ui.notifications.info(`Добыча «${monster.name}» восстановлена.`);
}

const LOOTABLE_NPC_TYPES = new Set(["weapon", "armor", "gear", "alchemical", "component", "enhancement", "recipe"]);

/**
 * Единый сбор ВСЕЙ добычи после боя в один общий мешок на сцене (PLAN 4.363):
 * объединяет трофеи чудовищ (`system.loot`) И снаряжение/монеты поверженных НИП-гуманоидов (`items` + `system.money`).
 * @param {Combat|string[]} source — объект Combat или массив UUID акторов/токенов
 */
export async function collectAllCombatLoot(source, { scene = canvas?.scene } = {}) {
  if (!game.user?.isGM) return refuse("Собирать добычу боя может только ведущий.");
  const actors = [];
  const seen = new Set();
  const pushActor = (a, tok = null) => {
    if (!a || a.type !== "monster") return;
    const k = tok?.uuid || a.uuid;
    if (seen.has(k)) return;
    seen.add(k);
    actors.push({ actor: a, token: tok ?? actorTokenDoc(a, scene) });
  };

  if (Array.isArray(source)) {
    for (const u of source) {
      const doc = (u && typeof u === "object" && u.documentName)
        ? u
        : (resolveActor(u) ?? await fromUuid(u).catch(() => null));
      const a = doc?.documentName === "Token" ? doc.actor : doc;
      const tok = doc?.documentName === "Token" ? doc : null;
      pushActor(a, tok);
    }
  } else if (source?.combatants) {
    for (const c of source.combatants) {
      const a = c.actor;
      if (!a || a.type !== "monster") continue;
      const isDown = c.defeated || a.statuses?.has("dead") || (a.system.hp?.value ?? 1) <= 0;
      if (isDown) pushActor(a, c.token ?? null);
    }
  }

  if (!actors.length) {
    ui.notifications.info("Нет поверженных противников с несобранной добычей.");
    return null;
  }

  const harvestedItems = [];
  const coinTotals = {};
  const summaryLines = [];
  const rolls = [];
  const positions = [];
  const pendingMutations = [];

  for (const { actor, token } of actors) {
    if (token && Number.isFinite(token.x) && Number.isFinite(token.y)) positions.push({ x: token.x, y: token.y, tok: token });
    let actorHadLoot = false;
    const mutation = { actor, patch: {}, deleteItemIds: [] };

    // 1) Таблица трофеев system.loot (чудовища и НИП с прописанной добычей)
    const rows = foundry.utils.deepClone(actor.system.toObject().loot ?? []);
    const pendingIdx = rows.map((r, i) => (!r.taken && r.name ? i : -1)).filter(i => i >= 0);
    if (pendingIdx.length) {
      const parts = [];
      let rowsTouched = false;
      for (const idx of pendingIdx) {
        const row = rows[idx];
        const curKey = !row.uuid ? currencyForName(row.name) : null;
        const ev = await evalLootQuantity(row.quantity);
        if (ev.rolled) rolls.push(ev.rolled);
        if (ev.count <= 0) {
          row.taken = true;
          rowsTouched = true;
          continue;
        }
        if (curKey) {
          row.taken = true;
          rowsTouched = true;
          coinTotals[curKey] = (coinTotals[curKey] ?? 0) + ev.count;
          parts.push(`${ev.count} ${row.name}`);
          actorHadLoot = true;
          continue;
        }
        let doc = row.uuid ? await fromUuid(row.uuid).catch(() => null) : null;
        if (doc?.documentName === "RollTable") {
          row.taken = true;
          rowsTouched = true;
          const draws = Math.min(ev.count, 10);
          const drawnNames = [];
          for (let d = 0; d < draws; d++) {
            const res = await doc.draw({ displayChat: false }).catch(() => null);
            if (res?.roll) rolls.push(res.roll);
            for (const entry of res?.results ?? []) {
              const itemDoc = entry.documentUuid ? await fromUuid(entry.documentUuid).catch(() => null) : null;
              if (itemDoc?.documentName === "Item") {
                harvestedItems.push({ data: itemDoc.toObject(), quantity: 1 });
                drawnNames.push(itemDoc.name);
              } else if (!itemDoc) {
                const label = String(entry.name || entry.description || "").replace(/<[^>]+>/g, "").trim();
                if (!label) continue;
                harvestedItems.push({
                  data: {
                    name: label,
                    type: "gear",
                    img: entry.img || "icons/containers/bags/pack-leather-brown.webp",
                    system: { category: "general", quantity: 1, weight: 0.2, cost: 5, description: `<p>Выпало по таблице «${esc(doc.name)}» с существа «${esc(actor.name)}».</p>` }
                  },
                  quantity: 1
                });
                drawnNames.push(label);
              }
            }
          }
          parts.push(`${row.name} (${draws}× по таблице: ${drawnNames.length ? drawnNames.join(", ") : "пусто"})`);
          actorHadLoot = true;
          continue;
        }
        if (doc && doc.documentName !== "Item") continue;
        if (!doc) {
          const pack = game.packs.get("vedmak.components");
          if (pack) {
            const hit = (await pack.getIndex()).find(e => normName(e.name) === normName(row.name));
            if (hit) doc = await pack.getDocument(hit._id);
          }
        }
        if (doc && doc.documentName !== "Item") continue;
        row.taken = true;
        rowsTouched = true;
        const itemData = doc ? doc.toObject() : {
          name: row.name,
          type: "component",
          img: "icons/commodities/biological/organ-heart-red.webp",
          system: { group: "hides", quantity: ev.count, weight: 0.5, cost: 20, description: `<p>Трофей: ${esc(actor.name)}.</p>` }
        };
        harvestedItems.push({ data: itemData, quantity: ev.count });
        parts.push(`${row.name}${ev.count > 1 ? ` ×${ev.count}` : ""}`);
        actorHadLoot = true;
      }
      if (rowsTouched) mutation.patch["system.loot"] = rows;
      if (parts.length) summaryLines.push(`<b>${esc(actor.name)}</b> (трофеи): ${esc(parts.join(", "))}`);
    }

    // 2) Инвентарь и кошелёк поверженного НИП-гуманоида (и любых врагов с не-естественными вещами)
    if (!actor.getFlag("vedmak", "combatLooted")) {
      const carried = actor.items.filter(i =>
        LOOTABLE_NPC_TYPES.has(i.type) && !(i.type === "weapon" && i.system?.category === "natural")
      );
      const npcCoins = {};
      if (actor.system?.isHumanoid && actor.system?.money) {
        for (const [k, v] of Object.entries(actor.system.money)) {
          const amt = Math.max(0, Math.floor(Number(v) || 0));
          if (amt > 0) {
            npcCoins[k] = amt;
            coinTotals[k] = (coinTotals[k] ?? 0) + amt;
          }
        }
      }
      if (carried.length || Object.keys(npcCoins).length) {
        const gearNames = [];
        for (const item of carried) {
          const obj = item.toObject();
          delete obj._id;
          if (obj.system && "equipped" in obj.system) obj.system.equipped = false;
          if (obj.system && "inside" in obj.system) obj.system.inside = "";
          const qty = Math.max(1, Number(obj.system?.quantity) || 1);
          harvestedItems.push({ data: obj, quantity: qty });
          gearNames.push(`${item.name}${qty > 1 ? ` ×${qty}` : ""}`);
        }
        for (const [ck, cv] of Object.entries(npcCoins)) gearNames.push(`${cv} ${ck}`);
        mutation.patch["flags.vedmak.combatLooted"] = true;
        for (const ck of Object.keys(npcCoins)) mutation.patch[`system.money.${ck}`] = 0;
        if (carried.length) mutation.deleteItemIds.push(...carried.map(i => i.id));
        summaryLines.push(`<b>${esc(actor.name)}</b> (снаряжение): ${esc(gearNames.join(", "))}`);
        actorHadLoot = true;
      }
    }
    if (Object.keys(mutation.patch).length || mutation.deleteItemIds.length) pendingMutations.push(mutation);
    void actorHadLoot;
  }

  if (!harvestedItems.length && !Object.keys(coinTotals).length) {
    ui.notifications.info("Вся добыча поверженных врагов уже собрана.");
    return null;
  }

  const folder = game.folders.find(f => f.type === "Actor" && f.name === "Добыча")
    ?? await Folder.create({ name: "Добыча", type: "Actor", color: "#5c4a28" });
  const bagName = `Добыча боя (${new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })})`;
  const bag = await Actor.create({
    name: bagName,
    type: "loot",
    img: "icons/containers/bags/pack-leather-brown.webp",
    folder: folder.id,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
    system: { kind: "bag", money: coinTotals }
  });
  if (harvestedItems.length) await giveItems(bag, harvestedItems);

  // Мутации исходных акторов выполняем только ПОСЛЕ успешной выдачи предметов в мешок
  for (const m of pendingMutations) {
    if (Object.keys(m.patch).length) await m.actor.update(m.patch);
    if (m.deleteItemIds.length) {
      const liveIds = m.deleteItemIds.filter(id => m.actor.items.has(id));
      if (liveIds.length) await m.actor.deleteEmbeddedDocuments("Item", liveIds);
    }
  }

  const targetScene = scene ?? canvas?.scene;
  if (targetScene) {
    const avgX = positions.length ? Math.round(positions.reduce((s, p) => s + p.x, 0) / positions.length) : Math.round((targetScene.width || 1000) / 2);
    const avgY = positions.length ? Math.round(positions.reduce((s, p) => s + p.y, 0) / positions.length) : Math.round((targetScene.height || 1000) / 2);
    await targetScene.createEmbeddedDocuments("Token", [{
      name: bagName,
      actorId: bag.id,
      actorLink: true,
      x: avgX,
      y: avgY,
      ...spawnPlacementFor(positions[0]?.tok ?? null, targetScene),
      texture: { src: "icons/containers/bags/pack-leather-brown.webp" },
      disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL
    }]);
  }

  playSound("harvest");
  await postCard({
    template: "systems/vedmak/templates/chat/alchemy.hbs",
    data: {
      title: bagName,
      subtitle: `Общий мешок добычи · предметов: ${bag.items.size}${Object.keys(coinTotals).length ? ` · монеты: ${Object.entries(coinTotals).map(([k, v]) => `${v} ${k}`).join(", ")}` : ""}`,
      lines: summaryLines,
      buttons: [{ action: "openHarvestContainer", label: `Открыть «${bagName}»` }]
    },
    rolls,
    flags: { harvest: { containerUuid: bag.uuid } }
  });
  return bag;
}

/* --------------------- Регистрация обработчиков чата и сокетов --------------------- */

function isPureD10Roll(r) {
  if (!r) return false;
  const f = String(r.formula ?? "").replace(/\s+/g, "").toLowerCase();
  if (f !== "1d10" && f !== "1d10x10") return false;
  if ((r.terms?.length ?? 1) !== 1) return false;
  const dice = r.dice ?? [];
  if (dice.length !== 1) return false;
  const die = dice[0];
  if (die.faces !== 10 || die.number !== 1) return false;
  const active = (die.results ?? []).filter(x => x.active !== false);
  if (!active.length || active.some(x => !Number.isInteger(x.result) || x.result < 1 || x.result > 10)) return false;
  return active.reduce((s, x) => s + x.result, 0) === Number(r.total);
}

let registered = false;
export function registerTacticsHandlers() {
  if (registered) return;
  registered = true;

  registerGMHandler("unlockMonsterLore", async ({ monsterUuid, kind, promptMessageId, learnerUuid }, userId) => {
    if (!["common", "witcher"].includes(kind)) return { ok: false };
    const monster = resolveActor(monsterUuid);
    if (!monster || monster.type !== "monster") return { ok: false };
    const user = game.users.get(userId);
    if (!user?.isGM) {
      const promptMsg = promptMessageId
        ? (game.messages.get(promptMessageId) ?? await findRecentMessage(m => m.id === promptMessageId, { tries: 4, delayMs: 80 }))
        : null;
      const loreFlag = promptMsg?.flags?.vedmak?.monsterLore;
      if (!promptMsg?.author?.isGM || !loreFlag || loreFlag.monsterUuid !== monsterUuid) {
        console.warn(`vedmak | отклонён запрос unlockMonsterLore от ${user?.name ?? userId}`);
        return { ok: false };
      }
      const learner = learnerUuid ? resolveActor(learnerUuid) : null;
      if (!learner || !learner.testUserPermission(user, "OWNER")) {
        console.warn(`vedmak | отклонён запрос unlockMonsterLore (нет прав на персонажа) от ${user?.name ?? userId}`);
        return { ok: false };
      }
      if (!(kind === "common" && hasStorybook(learner))) {
        const dc = Number(kind === "common" ? monster.system.knowledge?.commonDC : monster.system.knowledge?.witcherDC) || 14;
        const skillKey = kind === "common" ? "education" : "monsterLore";
        const skBase = buildSkillParts(learner, skillKey).reduce((s, p) => s + (Number(p?.value) || 0), 0);
        const defSkill = learner.system?.profession?.system?.definingSkill;
        let defBase = -Infinity;
        if (kind === "witcher" && defSkill?.name === "Подготовка ведьмака") {
          const statusSum = statusRollMods(learner, "skill").reduce((s, p) => s + (Number(p?.value) || 0), 0);
          defBase = (Number(learner.system?.stats?.int?.effective) || 0)
            + (Number(defSkill.value) || 0)
            + (Number(learner.system?.derived?.actionMod) || 0)
            + statusSum + 2;
        }
        const bookBonus = kind === "witcher" && hasStorybook(learner) ? 1 : 0;
        const expectedBase = Math.max(skBase, defBase) + bookBonus;
        const luckCap = Math.max(0, Number(learner.system?.luck?.max ?? 10));
        // Аудит R3 (SEC-15): успешная проверка учёного, сверенная с чистым 1d10/1d10x10 и базой навыка, только один раз
        const passedMsg = await findRecentMessage(m => {
          if (m.author?.id !== userId || m.timestamp < promptMsg.timestamp || m.flags?.vedmak?.loreUsed) return false;
          if (m.speaker?.actor && m.speaker.actor !== learner.id) return false;
          const rolls = m.rolls ?? [];
          if (!isPureD10Roll(rolls[0])) return false;
          const natural = Number(rolls[0]?.dice?.[0]?.results?.[0]?.result);
          if (natural === 1 && !isPureD10Roll(rolls[1])) return false;
          if (natural !== 1 && rolls.length !== 1) return false;
          const chk = m.flags?.vedmak?.check;
          const real = verifiedCheckTotal(m, chk);
          if (real === null) return false;
          const luckUsed = Math.max(0, Math.min(luckCap, Number(chk?.luck) || 0));
          const cappedBase = Math.min(Number(chk.base), expectedBase + luckUsed);
          const verifiedTotal = natural === 1
            ? Math.max(Math.min(cappedBase, 0), cappedBase - Number(rolls[1].total))
            : cappedBase + Number(rolls[0].total);
          return verifiedTotal > dc;
        }, { tries: 6, delayMs: 120 });
        if (passedMsg) await passedMsg.setFlag("vedmak", "loreUsed", true).catch(() => null);
        if (!passedMsg) {
          console.warn(`vedmak | отклонён запрос unlockMonsterLore (нет успешной проверки) от ${user?.name ?? userId}`);
          return { ok: false };
        }
      }
    }
    await writeUnlockedLoreGM(monsterUuid, kind);
    return {
      ok: true,
      name: monster.name,
      html: kind === "common"
        ? (cleanHtml(monster.system.commonKnowledge) || "<p>Сведений нет.</p>")
        : cleanHtml(buildUnlockedLoreHtml(monster, "witcher"))
    };
  });

  for (const st of STATUS_MATCHERS) {
    registerChatAction(`monsterStatus:${st.id}`, async message => {
      if (!game.user.isGM) return ui.notifications.warn("Состояние способности накладывает ведущий.");
      const targets = [...game.user.targets].map(t => t.actor).filter(Boolean);
      if (!targets.length) return ui.notifications.info("Выделите цель (клавиша T по токену), чтобы наложить состояние.");
      for (const a of targets) await applyStatus(a, st.id);
      const label = STATUS_EFFECTS.find(s => s.id === st.id)?.name ?? st.id;
      ui.notifications.info(`Состояние «${label}» наложено на: ${targets.map(a => a.name).join(", ")}.`);
    });
  }

  registerChatAction("rollMonsterLoreCommon", async message => runLoreCheck(message, "common"));
  registerChatAction("rollMonsterLoreWitcher", async message => runLoreCheck(message, "witcher"));

  registerChatAction("openHarvestContainer", async message => {
    const uuid = message.flags?.vedmak?.harvest?.containerUuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    doc?.sheet?.render(true);
  });

  /** Пометить карточку урона как уже разделанную, чтобы кнопка погасла у всех клиентов. */
  async function markDamageHarvested(messageId) {
    const msg = messageId ? game.messages.get(messageId) : null;
    const dmg = msg?.flags?.vedmak?.damage;
    if (!dmg || dmg.harvested) return;
    const data = { ...dmg, applied: true, harvested: true };
    const content = await renderTemplate("systems/vedmak/templates/chat/damage.hbs", data);
    await msg.update({ content, "flags.vedmak.damage.harvested": true });
  }

  registerGMHandler("harvestMonster", async ({ monsterUuid, targetActorUuid, messageId, noteLine }, userId) => {
    const monster = resolveActor(monsterUuid);
    if (!monster || monster.type !== "monster") return;
    const user = game.users.get(userId);
    const dead = (monster.system.hp?.value ?? 1) <= 0 || monster.statuses?.has("dead");
    if (!user?.isGM && !dead) return;
    const targetActor = targetActorUuid ? resolveActor(targetActorUuid) : null;
    if (targetActor && !user?.isGM && !targetActor.testUserPermission(user, "OWNER")) return;
    // Аудит R3 (SEC-14): игрок разделывает только видимую тушу, складывает в своего персонажа (мешок на сцене — ведущему),
    // а карточка урона должна быть именно по этому чудовищу
    if (!user?.isGM) {
      if (!targetActor || !(monster.testUserPermission(user, "OBSERVER") || actorVisibleOnScene(monster))) {
        return console.warn(`vedmak | отклонена разделка от ${user?.name ?? userId}`);
      }
      const dmgTgt = messageId ? game.messages.get(messageId)?.flags?.vedmak?.damage?.target : null;
      if (messageId && !(resolveActor(dmgTgt?.tokenUuid) === monster || resolveActor(dmgTgt?.actorUuid) === monster
        || dmgTgt?.actorUuid === monster.uuid)) messageId = null;
    }
    const card = await harvestMonsterLoot(monster, { targetActor, noteLine: String(noteLine ?? "").slice(0, 180) });
    if (card || !(monster.system.loot ?? []).some(l => !l.taken && l.name)) {
      await markDamageHarvested(messageId);
    }
  }, { lockKey: ({ monsterUuid }) => monsterUuid || null });

  const harvestingCards = new Set();
  registerChatAction("harvestMonster", async (message, button) => {
    const dmg = message.flags?.vedmak?.damage;
    const monsterUuid = button?.dataset?.actor || button?.dataset?.fallback || dmg?.target?.tokenUuid || dmg?.target?.actorUuid;
    const monster = resolveActor(monsterUuid) ?? resolveActor(button?.dataset?.fallback || dmg?.target?.actorUuid);
    if (!monster || monster.type !== "monster") return ui.notifications.warn("Существо больше не найдено на сцене.");
    if (harvestingCards.has(message.id)) return;
    const monsterLabel = displayActorName(monster, { forGM: false, token: monster.token });
    const pending = (monster.system.loot ?? []).filter(l => !l.taken && l.name);
    if (!pending.length) {
      if (game.user.isGM && dmg && !dmg.harvested) await markDamageHarvested(message.id);
      return ui.notifications.info(`У «${monsterLabel}» вся добыча уже собрана.`);
    }

    // Определяем список героев, кому можно сложить добычу
    const heroes = game.user.isGM
      ? partyActors()
      : game.actors.filter(a => a.type === "character" && a.isOwner);
    const attacker = dmg?.attacker ? (resolveActor(dmg.attacker.tokenUuid) ?? resolveActor(dmg.attacker.actorUuid)) : null;
    const defaultHero = (attacker?.type === "character" && heroes.includes(attacker))
      ? attacker
      : (game.user.character && heroes.includes(game.user.character) ? game.user.character : heroes[0] ?? null);

    const preview = pending.slice(0, 6).map(r => `${esc(r.name)}${r.quantity && r.quantity !== "1" ? ` (${esc(r.quantity)})` : ""}`).join(", ")
      + (pending.length > 6 ? ` и ещё ${pending.length - 6}` : "");
    const targetOpts = [
      ...heroes.map(h => `<option value="${esc(h.uuid)}"${h === defaultHero ? " selected" : ""}>В сумку: ${esc(h.name)}</option>`),
      ...(game.user.isGM ? [`<option value=""${!defaultHero ? " selected" : ""}>Создать мешок добычи на сцене</option>`] : [])
    ].join("");
    if (!targetOpts) return ui.notifications.warn("Нет доступного персонажа для сбора добычи.");

    const picked = await DialogV2.wait({
      window: { title: `Разделка: ${monsterLabel}`, icon: "fa-solid fa-box-open" },
      classes: ["vedmak", "vedmak-dialog", "check-dialog"],
      position: { width: 460 },
      content: `<div class="vedmak-roll-dialog">
        <header class="dlg-head">
          <div class="dlg-ident">
            <span class="dlg-title">Разделка и добыча</span>
            <span class="dlg-sub">${esc(monsterLabel)} · позиций: ${pending.length}</span>
          </div>
        </header>
        <div class="dlg-body">
          <p class="hint" style="margin:0 0 8px"><b>Трофеи:</b> ${preview}</p>
          <div class="form-group">
            <label>Куда сложить добычу</label>
            <select name="targetUuid">${targetOpts}</select>
          </div>
          <label class="plate"><input type="checkbox" name="rollCheck">
            <span class="plate-text">Выполнить проверку Выживания / Монстрологии перед разделкой</span>
            <b class="plate-value">СЛ 12</b></label>
        </div>
      </div>`,
      buttons: [
        {
          action: "harvest",
          label: "Разделать",
          default: true,
          callback: (ev, btn) => ({
            targetUuid: btn.form.elements.targetUuid.value,
            rollCheck: !!btn.form.elements.rollCheck?.checked
          })
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return null;

    harvestingCards.add(message.id);
    try {
      let noteLine = "";
      const targetActor = picked.targetUuid ? resolveActor(picked.targetUuid) : null;
      if (picked.rollCheck && targetActor?.type === "character") {
        const ml = targetActor.system.skills?.monsterLore?.base ?? 0;
        const wl = targetActor.system.skills?.wilderness?.base ?? 0;
        const sk = ml >= wl ? "monsterLore" : "wilderness";
        const res = await targetActor.rollSkill(sk, { dc: 12, subtitle: `Разделка туши: ${monsterLabel}` });
        if (!res) return null;
        noteLine = res.success
          ? `${targetActor.name} аккуратно разделывает тушу (${res.total} против СЛ 12).`
          : `${targetActor.name} торопится при разделке (${res.total} против СЛ 12 — ведущий может урезать трофеи).`;
      }
      if (!game.user.isGM) playSound("harvest");
      await asGM("harvestMonster", {
        monsterUuid: monster.uuid,
        targetActorUuid: targetActor?.uuid ?? "",
        messageId: message.id,
        noteLine
      });
    } finally {
      harvestingCards.delete(message.id);
    }
  });
}

async function runLoreCheck(message, kind) {
  const info = message.flags?.vedmak?.monsterLore;
  if (!info?.monsterUuid) return;
  const monster = resolveActor(info.monsterUuid);
  if (!monster) return ui.notifications.warn("Существо больше не найдено.");
  const learner = pickLearnerActor();
  if (!learner) return ui.notifications.warn("Выберите токен своего персонажа для проверки знаний.");

  const book = hasStorybook(learner);
  const monsterLabel = displayActorName(monster, { forGM: false, token: monster.token });
  if (kind === "common") {
    if (book) {
      const unlockRes = game.user.isGM
        ? (await writeUnlockedLoreGM(monster.uuid, "common"), { ok: true, name: monster.name, html: cleanHtml(monster.system.commonKnowledge) || "<p>Сведений нет.</p>" })
        : await asGM("unlockMonsterLore", { monsterUuid: monster.uuid, kind: "common", promptMessageId: message.id, learnerUuid: learner.uuid });
      if (!unlockRes?.ok) return;
      return postCard({
        template: "systems/vedmak/templates/chat/monster-tactic.hbs",
        data: {
          actorName: learner.name,
          actorImg: learner.img,
          title: `Народные поверья: ${unlockRes.name || monsterLabel}`,
          subtitle: `${learner.name} · «Книга сказок» (автоуспех)`,
          html: unlockRes.html || cleanHtml(monster.system.commonKnowledge) || "<p>Сведений нет.</p>",
          tags: ["Отмечено в листе существа"],
          buttons: []
        },
        actor: learner
      });
    }
    const dc = game.user.isGM ? (Number(monster.system.knowledge?.commonDC) || 14) : null;
    const res = await learner.rollSkill("education", { dc, subtitle: `Поверья о существе: ${monsterLabel}` });
    if (!res || (dc !== null && !res.success)) return;
    const unlockRes = game.user.isGM
      ? (await writeUnlockedLoreGM(monster.uuid, "common"), { ok: true, name: monster.name, html: cleanHtml(monster.system.commonKnowledge) || "<p>Сведений нет.</p>" })
      : await asGM("unlockMonsterLore", { monsterUuid: monster.uuid, kind: "common", promptMessageId: message.id, learnerUuid: learner.uuid });
    if (!unlockRes?.ok) {
      if (!game.user.isGM) ui.notifications.info("Знаний недостаточно, чтобы вспомнить поверья об этом существе.");
      return;
    }
    return postCard({
      template: "systems/vedmak/templates/chat/monster-tactic.hbs",
      data: {
        actorName: unlockRes.name || monster.name,
        actorImg: monster.img,
        title: `Народные поверья: ${unlockRes.name || monster.name}`,
        subtitle: `Открыл ${learner.name}`,
        html: unlockRes.html || cleanHtml(monster.system.commonKnowledge) || "<p>Сведений нет.</p>",
        tags: ["Добавлено в заметки существа"],
        buttons: []
      },
      actor: learner
    });
  }

  // Ведьмачьи знания: Подготовка ведьмака (если выше Монстрологии) или Монстрология; «Книга сказок» даёт +1
  const dc = game.user.isGM ? (Number(monster.system.knowledge?.witcherDC) || 14) : null;
  const extraParts = book ? [{ label: "Книга сказок", value: 1, always: true }] : [];
  const prof = learner.system.profession;
  const useDefining = prof?.system?.definingSkill?.name === "Подготовка ведьмака"
    && (prof.system.definingSkill.value + (learner.system.stats.int?.effective ?? 0)) >= (learner.system.skills?.monsterLore?.base ?? 0);

  const res = useDefining
    ? await learner.rollDefining({ dc, extraParts, subtitle: `Ведьмачьи знания: ${monsterLabel}` })
    : await learner.rollSkill("monsterLore", { dc, extraParts, subtitle: `Ведьмачьи знания: ${monsterLabel}` });
  if (!res || (dc !== null && !res.success)) return;

  const unlockRes = game.user.isGM
    ? (await writeUnlockedLoreGM(monster.uuid, "witcher"), { ok: true, name: monster.name, html: cleanHtml(buildUnlockedLoreHtml(monster, "witcher")) })
    : await asGM("unlockMonsterLore", { monsterUuid: monster.uuid, kind: "witcher", promptMessageId: message.id, learnerUuid: learner.uuid });
  if (!unlockRes?.ok) {
    if (!game.user.isGM) ui.notifications.info("Знаний недостаточно, чтобы опознать существо.");
    return;
  }
  return postCard({
    template: "systems/vedmak/templates/chat/monster-tactic.hbs",
    data: {
      actorName: unlockRes.name || monster.name,
      actorImg: monster.img,
      title: `Ведьмачьи знания: ${unlockRes.name || monster.name}`,
      subtitle: `Открыл ${learner.name}`,
      html: unlockRes.html || cleanHtml(buildUnlockedLoreHtml(monster, "witcher")),
      tags: ["Уязвимости и тактика открыты"],
      buttons: []
    },
    actor: learner
  });
}
