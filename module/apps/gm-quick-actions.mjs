// Быстрые действия ведущего «в 1 клик» (PLAN 4.365):
//  1. «⚡ Прохожий на коленке» — мгновенный НИП с именем, внешностью, голосом, секретом и кнопками «Токен» / «В Реестр».
//  2. «Кинуть добычу на стол» — интерактивная карточка монет и предметов в чате с авто-делением долей и защитой от двойного забора.
//  3. «Быстрый запрос проверки с живым счётчиком» — обновление карточки проверки в реальном времени по мере бросков игроков.

import { SYSTEM_ID, esc, normName, compareRu, refuse, partyActors, ringHtml } from "../util.mjs";
import { displayActorName } from "../combat/common.mjs";
import { SKILLS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { worldCurrency, currencies, toCrowns } from "../config/money.mjs";
import { currencyForName } from "../character/money.mjs";
import { STORAGE_KINDS } from "../data/actor/loot.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { asGM, registerGMHandler, findRecentMessage, verifiedCheckTotal } from "../core/sockets.mjs";
import { playSound } from "../fx/sounds.mjs";
import { generateNpcBlueprint, createForgedNpc, FORGE_ARCHETYPES, FORGE_REGIONS } from "./npc-forge.mjs";

const { DialogV2 } = foundry.applications.api;

/* -------------------------------------------------------------------------- */
/*  1. «⚡ Прохожий на коленке» (Improv NPC в 1 клик)                         */
/* -------------------------------------------------------------------------- */

export const QUICK_NPC_ROLES = [
  { key: "guard",     archetype: "guard",     threat: "grunt",    label: "Стражник / Солдат",   icon: "fa-shield-halved" },
  { key: "merchant",  archetype: "merchant",  threat: "civilian", label: "Купец / Корчмарь",    icon: "fa-coins" },
  { key: "commoner",  archetype: "commoner",  threat: "civilian", label: "Горожанин / Селянин", icon: "fa-person" },
  { key: "bandit",    archetype: "bandit",    threat: "grunt",    label: "Разбойник / Наёмник", icon: "fa-skull" },
  { key: "noble",     archetype: "noble",     threat: "civilian", label: "Дворянин / Чиновник", icon: "fa-crown" },
  { key: "priest",    archetype: "priest",    threat: "grunt",    label: "Жрец / Вечный Огонь", icon: "fa-fire-flame-curved" },
  { key: "mage",      archetype: "mage",      threat: "veteran",  label: "Чародей / Знахарь",   icon: "fa-wand-sparkles" },
  { key: "scout",     archetype: "scout",     threat: "grunt",    label: "Охотник / Разведчик", icon: "fa-bow-arrow" }
];

const QUICK_VOICES = [
  "Хрипловатый бас, прищуривает левый глаз",
  "Говорит торопливо, нервно потирает ладони",
  "Растягивает гласные, говорит с ленцой и усмешкой",
  "Шепчет и постоянно оглядывается через плечо",
  "Громогласный, рубит фразы, постукивает пальцами",
  "Мягкий вежливый тон, но холодный взгляд",
  "Покашливает, вставляет присказки и пословицы",
  "Резкий командный голос, не терпит возражений",
  "Певучий говор с акцентом, много жестикулирует",
  "Молчалив, отвечает короткими рублеными словами",
  "Сиплый шёпот курильщика, усмехается в усы",
  "Слишком слащавый голос, прячет глаза"
];

const pickOne = arr => arr[Math.floor(Math.random() * arr.length)];

/** Подобрать ключ архетипа по произвольному слову («стража», «маг», «трактирщик»…). */
export function resolveQuickNpcRole(query = "") {
  const q = normName(query);
  if (!q) return null;
  if (QUICK_NPC_ROLES.some(r => r.key === q)) return QUICK_NPC_ROLES.find(r => r.key === q);
  if (/страж|солдат|гвард|воин|рыцар/.test(q)) return QUICK_NPC_ROLES[0];
  if (/купец|торгов|корчм|трактир|лавк|ростовщ/.test(q)) return QUICK_NPC_ROLES[1];
  if (/крестьян|селян|горожан|ремесл|кузнец|прохож|обыват/.test(q)) return QUICK_NPC_ROLES[2];
  if (/разбой|бандит|наем|наём|вор|головор/.test(q)) return QUICK_NPC_ROLES[3];
  if (/дворян|барон|граф|лорд|чинов|бургомистр|знат/.test(q)) return QUICK_NPC_ROLES[4];
  if (/жрец|свящ|огонь|монах|культ/.test(q)) return QUICK_NPC_ROLES[5];
  if (/маг|чарод|знахар|ведьм|алхим|травн/.test(q)) return QUICK_NPC_ROLES[6];
  if (/охот|развед|следоп|егер|лучн/.test(q)) return QUICK_NPC_ROLES[7];
  return QUICK_NPC_ROLES.find(r => normName(r.label).includes(q)) ?? null;
}

/** Сгенерировать прохожего НИП за 1 клик и отправить тайную карточку ведущему. */
export async function quickImprovNpc(roleOrQuery = "", { region = "", location = "" } = {}) {
  if (!game.user?.isGM) return refuse("Генератор НИП доступен только ведущему.");
  let role = typeof roleOrQuery === "string" ? resolveQuickNpcRole(roleOrQuery) : roleOrQuery;
  if (!role) {
    role = await openQuickNpcPicker();
    if (!role) return null;
  }
  const arch = FORGE_ARCHETYPES[role.archetype] ? role.archetype : "guard";
  const regKey = region && FORGE_REGIONS[region] ? region : "north";
  const bp = generateNpcBlueprint({ archetype: arch, threat: role.threat || "grunt", region: regKey });
  bp.voice = pickOne(QUICK_VOICES);
  bp.location = location || canvas?.scene?.name || "";

  const content = `<div class="vedmak-card vd-qnpc-card">
    <header class="card-head">
      <span class="card-glyph"><i class="fa-solid ${esc(role.icon || "fa-user")}"></i></span>
      <div class="card-ident">
        <span class="card-name">${esc(bp.name)}</span>
        <span class="card-sub">${esc(bp.raceLabel)} · ${esc(bp.archetypeLabel)} (${esc(bp.regionLabel)}) · ПЗ ${bp.hpEst} · ${bp.crowns} кр.</span>
      </div>
    </header>
    <div class="card-body">
      <div class="vd-qnpc-lines">
        <div><b>Внешность:</b> ${esc(bp.appearance)}</div>
        <div><b>Голос / манера:</b> ${esc(bp.voice)}</div>
        <div><b>Характер:</b> ${esc(bp.trait)}</div>
        <div><b>Мотивация:</b> ${esc(bp.motivation)}</div>
        <div><b>Секрет:</b> ${esc(bp.secret)}</div>
      </div>
      <div class="vd-chat-acts">
        <button type="button" class="vd-chat-btn vd-gm-only" data-vedmak="quickNpcSpawn" data-tooltip="Создать полноценного гуманоидного НИП со снаряжением и поставить токен на сцену">
          <i class="fa-solid fa-chess-pawn"></i> Токен на сцену
        </button>
        <button type="button" class="vd-chat-btn vd-gm-only" data-vedmak="quickNpcSave" data-tooltip="Создать актёра и сохранить в Реестр НИП (Штаб кампании)">
          <i class="fa-solid fa-address-book"></i> В Реестр НИП
        </button>
        <button type="button" class="vd-chat-btn vd-gm-only" data-vedmak="quickNpcReroll" data-role="${esc(role.key)}" data-tooltip="Сгенерировать другого прохожего этой же роли">
          <i class="fa-solid fa-dice"></i> Ещё
        </button>
      </div>
    </div>
  </div>`;

  const msg = await ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Прохожий на коленке" },
    flags: { [SYSTEM_ID]: { quickNpc: { bp, roleKey: role.key, createdUuid: "" } } }
  });
  playSound("parchment");
  return { bp, message: msg };
}

/** Компактный 1-клик выбор роли прохожего (клик по плитке сразу создаёт карточку). */
export function openQuickNpcPicker() {
  return new Promise(resolve => {
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const grid = QUICK_NPC_ROLES.map(r => `
      <button type="button" class="vd-qnpc-pick" data-qrole="${esc(r.key)}">
        <i class="fa-solid ${esc(r.icon)}"></i>
        <span>${esc(r.label)}</span>
      </button>`).join("");
    const dlg = new DialogV2({
      window: { title: "Прохожий на коленке", icon: "fa-solid fa-bolt" },
      classes: ["vedmak", "vedmak-dialog", "vd-quick-dlg"],
      position: { width: 460 },
      content: `<div class="vd-qnpc-wrap">
        <p class="hint" style="margin:0 0 8px">Один клик — готовый НИП (имя, голос, мотив и секрет) падает ведущему в чат.</p>
        <div class="vd-qnpc-grid">${grid}</div>
      </div>`,
      buttons: [{ action: "cancel", label: "Закрыть" }],
      render: (_ev, app) => {
        const root = app.element;
        if (!root || root.dataset.vdQnpcBound) return;
        root.dataset.vdQnpcBound = "1";
        root.addEventListener("click", ev => {
          const btn = ev.target.closest("[data-qrole]");
          if (!btn) return;
          const picked = QUICK_NPC_ROLES.find(r => r.key === btn.dataset.qrole) ?? null;
          finish(picked);
          app.close();
        });
      },
      close: () => finish(null)
    });
    dlg.render(true);
  });
}

async function realizeQuickNpc(message, { spawnOnScene = false, openSheet = false } = {}) {
  if (!game.user?.isGM) return;
  const data = message?.flags?.[SYSTEM_ID]?.quickNpc;
  if (!data?.bp) return;
  if (data.createdUuid) {
    const existing = await fromUuid(data.createdUuid).catch(() => null);
    if (existing) {
      if (spawnOnScene && canvas?.scene) {
        const { spawnPlacementFor } = await import("../core/levels.mjs");
        const place = spawnPlacementFor(null, canvas.scene);
        const gs = canvas.scene.grid?.size || 100;
        const cx = Math.round((canvas.stage?.pivot?.x ?? canvas.scene.width / 2) / gs) * gs;
        const cy = Math.round((canvas.stage?.pivot?.y ?? canvas.scene.height / 2) / gs) * gs;
        const td = await existing.getTokenDocument({ x: cx, y: cy, ...place });
        await canvas.scene.createEmbeddedDocuments("Token", [td.toObject()]);
        ui.notifications.info(`Токен «${existing.name}» выставлен на сцену.`);
      } else {
        existing.sheet?.render(true);
      }
      return existing;
    }
  }
  const actor = await createForgedNpc(data.bp, {
    spawnOnScene,
    openSheet,
    includeTechniques: true,
    includeSpells: true
  });
  if (actor) {
    await actor.setFlag(SYSTEM_ID, "npcMeta", {
      location: data.bp.location || canvas?.scene?.name || "",
      voice: data.bp.voice || "",
      role: data.bp.archetypeLabel || "",
      faction: data.bp.organization || "",
      debts: "",
      notes: `${data.bp.motivation || ""} ${data.bp.secret ? `Секрет: ${data.bp.secret}` : ""}`.trim(),
      attitude: "0",
      status: "alive"
    });
    await message.setFlag(SYSTEM_ID, "quickNpc", { ...data, createdUuid: actor.uuid }).catch(() => {});
    ui.notifications.info(spawnOnScene
      ? `НИП «${actor.name}» создан и выставлен на сцену.`
      : `НИП «${actor.name}» добавлен в Реестр НИП.`);
  }
  return actor;
}

/* -------------------------------------------------------------------------- */
/*  2. «Кинуть добычу на стол» (интерактивная карточка добычи в чате)         */
/* -------------------------------------------------------------------------- */

function renderTableLootHtml(state) {
  const curObj = currencies().find(c => c.key === state.currency) ?? worldCurrency();
  const curAbbr = curObj.abbr || "кр.";
  const claimed = state.claimedBy ?? {};
  const heroes = state.heroes ?? [];
  const totalShare = state.coins > 0 && heroes.length > 0 ? Math.floor(state.coins / heroes.length) : 0;
  const remainder = state.coins > 0 && heroes.length > 0 ? state.coins - totalShare * heroes.length : 0;

  const coinBlock = state.coins > 0 ? `
    <div class="vd-tloot-coins">
      <div class="vd-tloot-sum">
        <i class="fa-solid fa-coins"></i>
        <span><b>${state.coins} ${esc(curAbbr)}</b> · по <b>${totalShare} ${esc(curAbbr)}</b> на героя${remainder ? ` (+${remainder} ост.)` : ""}</span>
      </div>
      <div class="vd-tloot-roster">
        ${heroes.map(h => {
          const got = !!claimed[h.id];
          return `<span class="vd-tloot-chip${got ? " done" : ""}">${got ? '<i class="fa-solid fa-check" aria-hidden="true"></i>' : '<i class="fa-regular fa-circle" aria-hidden="true"></i>'} ${esc(h.name)}</span>`;
        }).join("")}
      </div>
      <div class="vd-chat-acts">
        ${heroes.some(h => !claimed[h.id]) ? `
          <button type="button" class="vd-chat-btn primary" data-vedmak="claimTableLootShare">
            <i class="fa-solid fa-hand-holding-dollar"></i> Забрать свою долю (${totalShare} ${esc(curAbbr)})
          </button>
          <button type="button" class="vd-chat-btn vd-gm-only" data-vedmak="distributeAllTableLoot">
            <i class="fa-solid fa-users"></i> Зачислить всем
          </button>` : `<span class="vd-tloot-done"><i class="fa-solid fa-check-double"></i> Все монеты розданы</span>`}
      </div>
    </div>` : "";

  const itemsBlock = (state.items ?? []).length ? `
    <div class="vd-tloot-items"${state.coins > 0 ? "" : ' style="margin-top:0;padding-top:0;border-top:0"'}>
      ${state.items.map((it, idx) => `
        <div class="vd-tloot-item${it.claimedByName ? " done" : ""}">
          <img src="${esc(it.img || "icons/svg/item-bag.svg")}" alt="" width="22" height="22">
          <span class="vd-tloot-iname">${esc(it.name)}${it.qty > 1 ? ` ×${it.qty}` : ""}</span>
          ${it.claimedByName
            ? `<span class="vd-tloot-who"><i class="fa-solid fa-check" aria-hidden="true"></i> ${esc(it.claimedByName)}</span>`
            : `<button type="button" class="vd-chat-btn sm" data-vedmak="claimTableLootItem" data-item-idx="${idx}"><i class="fa-solid fa-hand"></i> Забрать</button>`}
        </div>`).join("")}
    </div>` : "";

  const subParts = [];
  if (heroes.length) subParts.push(`Отряд (${heroes.length})`);
  if (state.coins) subParts.push(`${state.coins} ${curAbbr}`);
  if (state.items?.length) subParts.push(`предметов: ${state.items.length}`);

  return `<div class="vedmak-card vd-tloot-card">
    <header class="card-head">
      <span class="card-glyph"><i class="fa-solid fa-sack-dollar"></i></span>
      <div class="card-ident">
        <span class="card-name">${esc(state.title || "Добыча на столе")}</span>
        <span class="card-sub">${esc(subParts.join(" · "))}</span>
      </div>
    </header>
    <div class="card-body">${coinBlock}${itemsBlock}</div>
  </div>`;
}

const LOOTABLE_NPC_ITEM_TYPES = new Set(["weapon", "armor", "gear", "alchemical", "component", "enhancement", "recipe"]);

async function evalTableLootQty(rawQty) {
  const q = String(rawQty || "1").trim().replace(/[кk]/gi, "d").replace(/\s+/g, "");
  if (/^\d+$/.test(q)) return Math.max(0, Number(q));
  const m = q.match(/^(\d*d\d+(?:[+-]\d+)?)(?:\/(\d+))?$/i);
  if (!m) return 1;
  try {
    const r = await new Roll(m[1]).evaluate();
    return Math.max(0, Math.floor(r.total / (Number(m[2]) || 1)));
  } catch { return 1; }
}

/** Извлечь монеты и предметы с выделенного монстра/НИП или актёра-сундука (loot) для карточки «Добыча на стол». */
export async function extractActorTableLoot(actor, { currency = "" } = {}) {
  if (!actor) return null;
  const curObj = currencies().find(c => c.key === currency) ?? worldCurrency();
  const rate = Number(curObj.rate) > 0 ? Number(curObj.rate) : 1;
  const coinsByKey = {};
  const addCoins = (k, amt) => {
    const n = Math.max(0, Math.floor(Number(amt) || 0));
    if (n > 0) coinsByKey[k] = (coinsByKey[k] ?? 0) + n;
  };
  const items = [];

  if (actor.type === "loot") {
    for (const [k, v] of Object.entries(actor.system?.money ?? {})) addCoins(k, v);
    for (const it of actor.items ?? []) {
      const obj = it.toObject();
      const qty = Math.max(1, Math.floor(Number(it.system?.quantity ?? 1) || 1));
      items.push({ name: it.name, img: it.img || "icons/svg/item-bag.svg", qty, itemData: obj });
    }
  } else if (actor.type === "monster") {
    if (Number(actor.system?.bounty) > 0) addCoins("crowns", actor.system.bounty);
    for (const [k, v] of Object.entries(actor.system?.money ?? {})) addCoins(k, v);

    // 1) Таблица трофеев system.loot (неразобранные строки)
    for (const row of actor.system?.loot ?? []) {
      if (row.taken || !row.name) continue;
      const curKey = !row.uuid ? currencyForName(row.name) : null;
      const count = await evalTableLootQty(row.quantity);
      if (count <= 0) continue;
      if (curKey) {
        addCoins(curKey, count);
        continue;
      }
      let doc = row.uuid ? await fromUuid(row.uuid).catch(() => null) : null;
      if (doc?.documentName === "RollTable") {
        const draws = Math.min(count, 10);
        for (let d = 0; d < draws; d++) {
          const drawn = await doc.draw({ displayChat: false }).catch(() => null);
          for (const res of drawn?.results ?? []) {
            const itemDoc = res.documentUuid ? await fromUuid(res.documentUuid).catch(() => null) : null;
            if (itemDoc?.documentName === "Item") {
              items.push({ name: itemDoc.name, img: itemDoc.img || "icons/svg/item-bag.svg", qty: 1, itemData: itemDoc.toObject() });
            } else {
              const label = String(res.name || res.description || "").replace(/<[^>]+>/g, "").trim();
              if (!label) continue;
              items.push({
                name: label,
                img: res.img || "icons/containers/bags/pack-leather-brown.webp",
                qty: 1,
                itemData: {
                  name: label, type: "gear", img: res.img || "icons/containers/bags/pack-leather-brown.webp",
                  system: { category: "general", quantity: 1, weight: 0.2, cost: 5, description: `<p>Добыча: ${esc(displayActorName(actor, { forGM: false, token: actor.token }))}.</p>` }
                }
              });
            }
          }
        }
        continue;
      }
      if (!doc) {
        const pack = game.packs?.get?.("vedmak.components");
        if (pack) {
          const hit = (await pack.getIndex()).find(e => normName(e.name) === normName(row.name));
          if (hit) doc = await pack.getDocument(hit._id);
        }
      }
      const itemData = doc?.documentName === "Item"
        ? doc.toObject()
        : {
          name: row.name,
          type: "component",
          img: "icons/commodities/biological/organ-heart-red.webp",
          system: { group: "hides", quantity: count, weight: 0.5, cost: 20, description: `<p>Трофей: ${esc(displayActorName(actor, { forGM: false, token: actor.token }))}.</p>` }
        };
      if (itemData.system && "quantity" in itemData.system) itemData.system.quantity = count;
      items.push({
        name: itemData.name || row.name,
        img: itemData.img || "icons/commodities/biological/organ-heart-red.webp",
        qty: count,
        itemData
      });
    }

    // 2) Носимое не-естественное снаряжение монстра / гуманоидного НИП
    for (const it of actor.items ?? []) {
      if (!LOOTABLE_NPC_ITEM_TYPES.has(it.type)) continue;
      if (it.type === "weapon" && it.system?.category === "natural") continue;
      const obj = it.toObject();
      const qty = Math.max(1, Math.floor(Number(it.system?.quantity ?? 1) || 1));
      items.push({ name: it.name, img: it.img || "icons/svg/item-bag.svg", qty, itemData: obj });
    }
  } else {
    return null;
  }

  const nonZeroKeys = Object.keys(coinsByKey);
  const coins = nonZeroKeys.length === 1 && nonZeroKeys[0] === curObj.key
    ? coinsByKey[curObj.key]
    : (nonZeroKeys.length ? Math.round(toCrowns(coinsByKey) / rate) : 0);

  const pubName = displayActorName(actor, { forGM: false, token: actor.token });
  return {
    title: actor.type === "loot" ? actor.name : `Добыча: ${pubName}`,
    coins,
    currency: curObj.key,
    items
  };
}

function normalizeTableLootItem(it) {
  if (!it) return null;
  const rawObj = it.itemData
    ? foundry.utils.deepClone(it.itemData)
    : (typeof it.toObject === "function"
      ? it.toObject()
      : (it.type && it.system ? foundry.utils.deepClone(it) : null));
  const qty = Math.max(1, Math.floor(Number(it.qty ?? it.quantity ?? it.system?.quantity ?? rawObj?.system?.quantity ?? 1) || 1));
  if (rawObj?.system && "quantity" in rawObj.system) rawObj.system.quantity = qty;
  return {
    name: String(it.name || rawObj?.name || "Предмет"),
    img: it.img || rawObj?.img || "icons/svg/item-bag.svg",
    qty,
    itemData: rawObj,
    claimedById: "",
    claimedByName: ""
  };
}

/** Опубликовать интерактивную карточку «Добыча на столе» в общий чат (поддерживает монеты, предметы или только предметы). */
export async function postTableLootCard({ title = "Добыча на столе", coins = 0, currency = "", items = [], heroes = null } = {}) {
  if (!game.user?.isGM) return refuse("Выкладывать добычу на стол может только ведущий.");
  const party = (Array.isArray(heroes) && heroes.length ? heroes : partyActors()).filter(a => a?.type === "character");
  const curKey = currency || worldCurrency().key;
  const cleanCoins = Math.max(0, Math.floor(Number(coins) || 0));
  const cleanItems = (Array.isArray(items) ? items : []).map(normalizeTableLootItem).filter(Boolean);
  if (!cleanCoins && !cleanItems.length) return refuse("Укажите сумму монет или хотя бы один предмет.");
  if (cleanCoins > 0 && !party.length) return refuse("Нет героев отряда для дележа монет.");

  const state = {
    title: String(title || "Добыча на столе").trim(),
    coins: cleanCoins,
    currency: curKey,
    heroes: party.map(a => ({ id: a.id, name: a.name })),
    claimedBy: {},
    items: cleanItems
  };
  const msg = await ChatMessage.create({
    speaker: { alias: "Добыча отряда" },
    content: renderTableLootHtml(state),
    flags: { [SYSTEM_ID]: { tableLoot: state } }
  });
  playSound("ui-coin");
  return msg;
}

/** Диалог «Кинуть добычу на стол» (монеты + импорт с выделенного монстра/тела, из сундука мира, из предметов или перетаскиванием). */
export async function openShareLootDialog({ coins = 0, title = "", currency = "", items = [] } = {}) {
  if (!game.user?.isGM) return refuse("Только для ведущего.");
  const party = partyActors();
  const curList = currencies();
  const worldCur = currencies().find(c => c.key === currency) ?? worldCurrency();
  const curOpts = curList.map(c => `<option value="${esc(c.key)}"${c.key === worldCur.key ? " selected" : ""}>${esc(c.label)} (${esc(c.abbr)})</option>`).join("");
  const worldItems = (game.items?.contents ?? []).slice(0, 60).sort((a, b) => compareRu(a.name, b.name));
  const itemOpts = `<option value="">— добавить предмет из мира (опц.) —</option>`
    + worldItems.map(i => `<option value="${esc(i.uuid)}">${esc(i.name)}</option>`).join("");
  const worldLoots = (game.actors?.contents ?? [])
    .filter(a => a.type === "loot")
    .sort((a, b) => compareRu(a.name, b.name));
  const lootActorOpts = `<option value="">— выбрать сундук / мешок мира —</option>`
    + worldLoots.map(a => {
      const kLbl = STORAGE_KINDS[a.system?.kind]?.label ?? "Хранилище";
      const cnt = a.items?.size ?? 0;
      const cr = Math.round(toCrowns(a.system?.money ?? {}));
      const meta = [kLbl, cnt ? `${cnt} предм.` : "", cr ? `${cr} кр.` : ""].filter(Boolean).join(" · ");
      return `<option value="${esc(a.uuid)}">${esc(a.name)} (${esc(meta)})</option>`;
    }).join("");
  const selActor = canvas?.tokens?.controlled?.[0]?.actor ?? null;
  const selValid = selActor && (selActor.type === "monster" || selActor.type === "loot") ? selActor : null;

  const staged = (Array.isArray(items) ? items : []).map(normalizeTableLootItem).filter(Boolean);
  const res = await DialogV2.wait({
    window: { title: "Кинуть добычу на стол", icon: "fa-solid fa-sack-dollar" },
    classes: ["vedmak", "vedmak-dialog", "vd-quick-dlg"],
    position: { width: 490 },
    content: `<div class="vedmak-roll-dialog vd-tloot-dlg">
      <div class="form-group">
        <label>Быстрый импорт добычи (1 клик)</label>
        <div class="vd-tloot-pick-row" style="margin-bottom:5px">
          <button type="button" class="vd-tbtn sm" data-import-selected style="flex:1 1 auto"
            title="Загрузить трофеи (system.loot), снаряжение и награду/монеты с выделенного на сцене токена монстра, НИП или сундука">
            <i class="fa-solid fa-skull-crossbones"></i> С выделенного монстра / тела${selValid ? ` (${esc(selValid.name)})` : ""}
          </button>
        </div>
        <div class="vd-tloot-pick-row">
          <select name="pickLootActor" aria-label="Из сундука мира">${lootActorOpts}</select>
          <button type="button" class="vd-tbtn sm" data-import-loot-actor title="Импортировать все монеты и предметы из выбранного сундука мира">
            <i class="fa-solid fa-box-open"></i> Из сундука
          </button>
        </div>
      </div>
      <div class="form-group"><label>Заголовок</label><input type="text" name="title" value="${esc(title)}" placeholder="Тайник разбойников / Награда старосты"></div>
      <div class="vd-tloot-grid2">
        <div class="form-group"><label>Монеты (всего)</label><input type="number" name="coins" value="${Math.max(0, Number(coins) || 0)}" min="0" step="1" autofocus></div>
        <div class="form-group"><label>Валюта</label><select name="currency">${curOpts}</select></div>
      </div>
      <p class="hint vd-tloot-preview" style="margin:2px 0 8px">Отряд: ${party.length} гер. — по <b data-per>0</b> на каждого.</p>
      <div class="form-group">
        <label>Предметы на стол (выберите или перетащите предмет сюда)</label>
        <div class="vd-tloot-pick-row">
          <select name="pickItem">${itemOpts}</select>
          <button type="button" class="vd-tbtn sm" data-add-item><i class="fa-solid fa-plus"></i></button>
        </div>
        <div class="vd-tloot-drop" data-drop-zone>Перетащите сюда предмет из каталога или папки мира…</div>
        <div class="vd-tloot-staged" data-staged-list></div>
      </div>
    </div>`,
    render: (_ev, app) => {
      const root = app.element;
      if (!root || root.dataset.vdTlootBound) return;
      root.dataset.vdTlootBound = "1";
      const titleEl = root.querySelector('input[name="title"]');
      const coinsEl = root.querySelector('input[name="coins"]');
      const curEl = root.querySelector('select[name="currency"]');
      const perEl = root.querySelector("[data-per]");
      const stagedEl = root.querySelector("[data-staged-list]");
      const updatePer = () => {
        const c = Math.max(0, Math.floor(Number(coinsEl?.value) || 0));
        if (perEl) perEl.textContent = String(party.length ? Math.floor(c / party.length) : 0);
      };
      const renderStaged = () => {
        if (!stagedEl) return;
        stagedEl.innerHTML = staged.map((it, idx) => `
          <span class="vd-tloot-tag">${esc(it.name)}${it.qty > 1 ? ` ×${it.qty}` : ""} <button type="button" data-rm-idx="${idx}" aria-label="Убрать">×</button></span>`).join("");
      };
      const applyImportedActor = async actor => {
        if (!actor || (actor.type !== "monster" && actor.type !== "loot")) {
          ui.notifications.warn("Выделите на сцене токен монстра, НИП или сундука/мешка с добычей.");
          return;
        }
        const extracted = await extractActorTableLoot(actor, { currency: curEl?.value || worldCur.key });
        if (!extracted) return;
        if (!extracted.coins && !extracted.items.length) {
          ui.notifications.info(`У «${actor.name}» не найдено монет и предметов для импорта.`);
          return;
        }
        if (titleEl && !titleEl.value.trim()) titleEl.value = extracted.title;
        if (coinsEl && extracted.coins > 0) {
          coinsEl.value = String(Math.max(0, Math.floor(Number(coinsEl.value) || 0)) + extracted.coins);
          updatePer();
        }
        for (const it of extracted.items) staged.push(it);
        renderStaged();
        const curAbbr = (currencies().find(c => c.key === extracted.currency) ?? worldCur).abbr || "кр.";
        const bits = [
          extracted.coins ? `${extracted.coins} ${curAbbr}` : "",
          extracted.items.length ? `предметов: ${extracted.items.length}` : ""
        ].filter(Boolean);
        ui.notifications.info(`Импортировано из «${actor.name}»: ${bits.join(", ")}.`);
      };

      coinsEl?.addEventListener("input", updatePer);
      updatePer();
      renderStaged();

      root.querySelector("[data-import-selected]")?.addEventListener("click", async () => {
        const tokActor = canvas?.tokens?.controlled?.[0]?.actor ?? null;
        await applyImportedActor(tokActor);
      });

      root.querySelector("[data-import-loot-actor]")?.addEventListener("click", async () => {
        const uuid = root.querySelector('select[name="pickLootActor"]')?.value;
        if (!uuid) {
          ui.notifications.warn("Сначала выберите сундук или мешок мира из списка.");
          return;
        }
        const doc = await fromUuid(uuid).catch(() => null);
        await applyImportedActor(doc);
      });

      root.querySelector("[data-add-item]")?.addEventListener("click", async () => {
        const uuid = root.querySelector('select[name="pickItem"]')?.value;
        if (!uuid) return;
        const doc = await fromUuid(uuid).catch(() => null);
        if (doc?.documentName === "Item") {
          staged.push({ name: doc.name, img: doc.img, qty: Math.max(1, Number(doc.system?.quantity ?? 1) || 1), itemData: doc.toObject() });
          renderStaged();
        }
      });
      stagedEl?.addEventListener("click", ev => {
        const b = ev.target.closest("[data-rm-idx]");
        if (!b) return;
        staged.splice(Number(b.dataset.rmIdx), 1);
        renderStaged();
      });
      const drop = root.querySelector("[data-drop-zone]");
      drop?.addEventListener("dragover", ev => { ev.preventDefault(); drop.classList.add("over"); });
      drop?.addEventListener("dragleave", () => drop.classList.remove("over"));
      drop?.addEventListener("drop", async ev => {
        ev.preventDefault();
        drop.classList.remove("over");
        let raw = null;
        try { raw = JSON.parse(ev.dataTransfer.getData("text/plain")); } catch {}
        if (!raw?.uuid) return;
        const doc = await fromUuid(raw.uuid).catch(() => null);
        if (doc?.documentName === "Item") {
          staged.push({ name: doc.name, img: doc.img, qty: Math.max(1, Number(doc.system?.quantity ?? 1) || 1), itemData: doc.toObject() });
          renderStaged();
        } else if (doc?.documentName === "Actor" && (doc.type === "monster" || doc.type === "loot")) {
          await applyImportedActor(doc);
        }
      });
    },
    buttons: [
      {
        action: "post", label: "Выложить в чат", default: true,
        callback: (_ev, btn) => {
          const f = btn.form.elements;
          return {
            title: String(f.title?.value ?? "").trim() || "Добыча на столе",
            coins: Math.max(0, Math.floor(Number(f.coins?.value) || 0)),
            currency: f.currency?.value || worldCur.key,
            items: [...staged]
          };
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!res || res === "cancel") return null;
  return postTableLootCard(res);
}

async function grantActorCurrency(actor, amount, curKey) {
  if (!actor || amount <= 0) return;
  const curMoney = actor.system?.money ?? {};
  const field = curKey in curMoney ? curKey : "crowns";
  const add = field === curKey ? amount : Math.round(toCrowns({ [curKey]: amount }));
  const curVal = Number(curMoney[field] ?? 0);
  await actor.update({ [`system.money.${field}`]: curVal + add });
}

async function performTableLootClaim({ messageId, op, actorId, itemIdx }, userId) {
  const msg = game.messages?.get(messageId);
  const state = foundry.utils.deepClone(msg?.flags?.[SYSTEM_ID]?.tableLoot);
  if (!msg || !state || !msg.author?.isGM) return false;
  const user = game.users.get(userId);
  if (!user) return false;

  if (op === "distributeAll") {
    if (!user.isGM) return false;
    const share = state.heroes?.length ? Math.floor((state.coins || 0) / state.heroes.length) : 0;
    if (share <= 0) return false;
    state.claimedBy ??= {};
    for (const h of state.heroes) {
      if (state.claimedBy[h.id]) continue;
      const a = game.actors.get(h.id);
      if (a) await grantActorCurrency(a, share, state.currency);
      state.claimedBy[h.id] = true;
    }
    await msg.update({ content: renderTableLootHtml(state), [`flags.${SYSTEM_ID}.tableLoot`]: state });
    return true;
  }

  const actor = game.actors.get(actorId);
  if (!actor || actor.type !== "character") return false;
  if (!user.isGM && !actor.testUserPermission(user, "OWNER")) return false;

  if (op === "share") {
    state.claimedBy ??= {};
    if (!state.heroes?.some(h => h.id === actor.id)) return false;
    if (state.claimedBy[actor.id]) return false;
    const share = Math.floor((state.coins || 0) / state.heroes.length);
    if (share > 0) await grantActorCurrency(actor, share, state.currency);
    state.claimedBy[actor.id] = true;
    await msg.update({ content: renderTableLootHtml(state), [`flags.${SYSTEM_ID}.tableLoot`]: state });
    return true;
  }

  if (op === "item") {
    const it = state.items?.[Number(itemIdx)];
    if (!it || it.claimedById) return false;
    if (it.itemData) {
      const obj = foundry.utils.deepClone(it.itemData);
      delete obj._id;
      if (obj.system && typeof obj.system === "object") {
        if ("equipped" in obj.system) obj.system.equipped = false;
        if ("inside" in obj.system) obj.system.inside = "";
        if ("stored" in obj.system) obj.system.stored = false;
      }
      await actor.createEmbeddedDocuments("Item", [obj]);
    } else {
      await actor.createEmbeddedDocuments("Item", [{ name: it.name, type: "gear", img: it.img, system: { quantity: it.qty || 1 } }]);
    }
    it.claimedById = actor.id;
    it.claimedByName = actor.name;
    await msg.update({ content: renderTableLootHtml(state), [`flags.${SYSTEM_ID}.tableLoot`]: state });
    return true;
  }
  return false;
}

function resolveClaimingHero() {
  const sel = canvas?.tokens?.controlled?.find(t => t.actor?.type === "character" && t.actor.isOwner)?.actor;
  if (sel) return sel;
  if (game.user.character?.type === "character" && game.user.character.isOwner) return game.user.character;
  return game.actors.find(a => a.type === "character" && a.isOwner) ?? null;
}

/* -------------------------------------------------------------------------- */
/*  3. «Живой запрос проверки» (карточка с обновлением результатов в реальном времени) */
/* -------------------------------------------------------------------------- */

function checkLabelFor(key) {
  if (String(key).startsWith("stat:")) {
    const sk = String(key).slice(5);
    return STATS[sk]?.label ?? sk;
  }
  return SKILLS[key]?.label ?? key;
}

export function renderLivePromptCheckHtml(st) {
  const results = st.results ?? {};
  const heroes = st.heroes ?? [];
  const hasDc = st.dc !== null && st.dc !== undefined;
  const passed = Object.values(results).filter(r => r.success === true).length;
  const failed = Object.values(results).filter(r => r.success === false).length;
  const rolled = Object.keys(results).length;
  const extraRolled = Object.entries(results).filter(([id]) => !heroes.some(h => h.id === id));
  const totalTargets = heroes.length + extraRolled.length;

  const chipHtml = (name, r) => {
    if (!r) {
      return `<div class="vd-pcheck-chip wait" title="${esc(name)}">
        <i class="fa-regular fa-clock" aria-hidden="true"></i>
        <span class="nm">${esc(name)}</span>
        <span class="res">—</span>
      </div>`;
    }
    const cls = r.success === true ? "ok" : r.success === false ? "bad" : "neu";
    const ico = r.success === true ? "fa-solid fa-check" : r.success === false ? "fa-solid fa-xmark" : "fa-solid fa-dice-d10";
    return `<div class="vd-pcheck-chip ${cls}" title="${esc(name)}: ${r.total}">
      <i class="${ico}" aria-hidden="true"></i>
      <span class="nm">${esc(name)}</span>
      <b class="res">${r.total}</b>
    </div>`;
  };

  const rows = [
    ...heroes.map(h => chipHtml(h.name, results[h.id])),
    ...extraRolled.map(([, r]) => chipHtml(r.name, r))
  ];
  const rosterHtml = rows.length
    ? `<div class="vd-pcheck-live">${rows.join("")}</div>`
    : "";
  const subText = st.sub || (hasDc ? `Сложность ${st.dc}` : "Открытая проверка");

  const divLabel = totalTargets
    ? `Отряд · <b>${rolled}</b> / ${totalTargets}`
    : (rolled ? `Бросков · <b>${rolled}</b>` : "Отряд");
  const denom = Math.max(1, totalTargets || rolled);
  const pctOk = Math.round((passed / denom) * 100);
  const pctBad = Math.round((failed / denom) * 100);
  const pctNeu = hasDc ? 0 : Math.round(((rolled - passed - failed) / denom) * 100);
  const progressBar = (rows.length || rolled) ? `
    <div class="vd-pcheck-div"><span>${divLabel}</span></div>
    ${rolled ? `<div class="vd-pcheck-bar" aria-hidden="true">
      ${pctOk ? `<span class="seg-ok" style="width:${pctOk}%"></span>` : ""}
      ${pctBad ? `<span class="seg-bad" style="width:${pctBad}%"></span>` : ""}
      ${pctNeu ? `<span class="seg-neu" style="width:${pctNeu}%"></span>` : ""}
    </div>` : ""}` : "";

  const summary = rolled && hasDc
    ? `<div class="vd-pcheck-sum">
        <span>Откликнулись: <b>${rolled}</b>${heroes.length ? ` из ${heroes.length}` : ""}</span>
        <span class="vd-pcheck-badges">
          <span class="tag ok"><i class="fa-solid fa-check" aria-hidden="true"></i> Успех: ${passed}</span>
          ${failed ? `<span class="tag bad"><i class="fa-solid fa-xmark" aria-hidden="true"></i> Провал: ${failed}</span>` : ""}
        </span>
      </div>`
    : "";

  return `<div class="vedmak-card turn vd-prompt-card">
    <header class="card-head">
      <span class="card-glyph" aria-hidden="true"><i class="fa-solid fa-bullhorn"></i></span>
      <div class="card-ident">
        <span class="vd-pcheck-kicker">Запрос проверки</span>
        <span class="card-name">${esc(st.label)}</span>
        <span class="card-sub">${esc(subText)}</span>
      </div>
      ${hasDc ? `<div class="card-value">${ringHtml()}<b>${st.dc}</b><span class="cap">СЛ</span></div>` : ""}
    </header>
    <div class="card-body">
      ${progressBar}${rosterHtml}${summary}
      <div class="vd-chat-acts">
        <button type="button" class="vd-chat-btn primary vd-prompt-roll" data-vedmak="gmPromptCheck"
          data-check-key="${esc(st.checkKey)}" data-dc="${st.dc ?? ""}" data-mod="${st.mod ?? 0}"
          data-mod-label="${esc(st.modLabel ?? "")}" data-label="${esc(st.label)}">
          <i class="fa-solid fa-dice-d10" aria-hidden="true"></i> Бросить ${esc(st.label)}${hasDc ? ` (СЛ ${st.dc})` : ""}
        </button>
      </div>
    </div>
  </div>`;
}

/** Отправить интерактивную карточку «Запрос проверки» с живым отслеживанием результатов отряда. */
export async function postLiveCheckPrompt({ checkKey = "awareness", dc = null, mod = 0, modLabel = "", heroes = null } = {}) {
  if (!game.user?.isGM) return refuse("Запрашивать проверки у партии может только ведущий.");
  const label = checkLabelFor(checkKey);
  const dcNum = dc !== null && dc !== "" && Number.isFinite(Number(dc)) ? Number(dc) : null;
  const modNum = Number(mod) || 0;
  const effDc = dcNum !== null ? Math.max(1, dcNum + modNum) : null;
  const rollMod = dcNum === null && modNum ? -modNum : 0;
  const targetHeroes = (Array.isArray(heroes) && heroes.length ? heroes : partyActors()).filter(a => a?.type === "character");
  const subParts = [];
  if (effDc !== null) {
    subParts.push(modNum ? `СЛ ${effDc} (база ${dcNum} ${modNum > 0 ? `+${modNum}` : modNum}${modLabel ? ` · ${modLabel}` : ""})` : `СЛ ${effDc}`);
  } else if (modNum) {
    subParts.push(`Поправка к сложности ${modNum > 0 ? `+${modNum}` : modNum}${modLabel ? ` (${modLabel})` : ""}`);
  } else {
    subParts.push("Открытая проверка");
  }
  const st = {
    checkKey,
    dc: effDc,
    mod: rollMod,
    modLabel: String(modLabel || ""),
    label,
    sub: subParts.join(" · "),
    heroes: targetHeroes.map(a => ({ id: a.id, name: a.name })),
    results: {}
  };
  return ChatMessage.create({
    speaker: { alias: "Экран ведущего" },
    content: renderLivePromptCheckHtml(st),
    flags: { [SYSTEM_ID]: { gmPromptCheck: st } }
  });
}

/** Записать результат броска игрока в живую карточку запроса проверки (вызывается на клиенте ГМ). */
export async function recordPromptCheckResult({ messageId, actorId, total, success } = {}, userId = game.user?.id) {
  const msg = game.messages?.get(messageId);
  const st = foundry.utils.deepClone(msg?.flags?.[SYSTEM_ID]?.gmPromptCheck);
  if (!msg || !st || !actorId || !msg.author?.isGM) return false;
  const user = game.users.get(userId);
  const actor = game.actors.get(actorId);
  if (!user || !actor) return false;
  if (!user.isGM && !actor.testUserPermission?.(user, "OWNER")) return false;

  let finalTotal = Number(total) || 0;
  let finalSuccess = success ?? null;
  if (!user.isGM) {
    const expectedTitle = st.checkKey ? checkLabelFor(st.checkKey) : (st.label || "");
    const hasDc = st.dc !== null && st.dc !== undefined && Number.isFinite(Number(st.dc));
    const dcNum = hasDc ? Number(st.dc) : null;
    const rawBase = st.checkKey
      ? (String(st.checkKey).startsWith("stat:")
        ? actor.system?.stats?.[String(st.checkKey).slice(5)]?.effective
        : actor.system?.skills?.[st.checkKey]?.base)
      : undefined;
    const verifyOpts = {};
    if (hasDc) verifyOpts.expectedDc = dcNum;
    if (Number.isFinite(Number(rawBase))) {
      verifyOpts.expectedBase = Number(rawBase) + Math.max(0, Number(st.mod) || 0);
      verifyOpts.maxExtraMod = 15 + Math.max(0, Number(actor.system?.luck?.max) || 0);
    }
    const checkMsg = await findRecentMessage(m => {
      if ((m.author?.id ?? m.user?.id) !== user.id) return false;
      if (m.speaker?.actor !== actor.id) return false;
      const chk = m.flags?.[SYSTEM_ID]?.check;
      if (!chk) return false;
      if (expectedTitle && chk.title !== expectedTitle) return false;
      if (m.timestamp && msg.timestamp && m.timestamp < msg.timestamp - 5000) return false;
      return verifiedCheckTotal(m, chk, verifyOpts) !== null;
    });
    if (!checkMsg) return false;
    const chk = checkMsg.flags[SYSTEM_ID].check;
    const realTotal = verifiedCheckTotal(checkMsg, chk, verifyOpts);
    if (realTotal === null) return false;
    finalTotal = realTotal;
    finalSuccess = hasDc ? realTotal > dcNum : null;
  }

  st.results ??= {};
  st.results[actor.id] = { name: actor.name, total: finalTotal, success: finalSuccess };
  st.heroes ??= partyActors().map(a => ({ id: a.id, name: a.name }));
  st.sub ??= st.dc != null ? `СЛ ${st.dc}` : "Открытая проверка";
  await msg.update({ content: renderLivePromptCheckHtml(st), [`flags.${SYSTEM_ID}.gmPromptCheck`]: st });
  return true;
}

/** Быстрый диалог запроса проверки, доступный из любого места (Ctrl+K, Нексус, Экран ГМ). */
export async function openQuickCheckPrompt({ skill = "awareness", dc = 14 } = {}) {
  if (!game.user?.isGM) return refuse("Только для ведущего.");
  const skillOpts = Object.entries(SKILLS)
    .map(([k, v]) => ({ k, label: `${v.label} (${STATS[v.stat]?.abbr ?? ""})` }))
    .sort((a, b) => compareRu(a.label, b.label))
    .map(s => `<option value="${esc(s.k)}"${s.k === skill ? " selected" : ""}>${esc(s.label)}</option>`).join("");
  const statOpts = Object.entries(STATS)
    .map(([k, v]) => `<option value="stat:${esc(k)}"${`stat:${k}` === skill ? " selected" : ""}>Хар-ка: ${esc(v.label)}</option>`).join("");
  const res = await DialogV2.wait({
    window: { title: "Запросить проверку у партии", icon: "fa-solid fa-bullhorn" },
    classes: ["vedmak", "vedmak-dialog", "vd-quick-dlg"],
    position: { width: 440 },
    content: `<div class="vedmak-roll-dialog">
      <div class="form-group"><label>Навык или характеристика</label><select name="checkKey"><optgroup label="Навыки">${skillOpts}</optgroup><optgroup label="Характеристики">${statOpts}</optgroup></select></div>
      <div class="vd-tloot-grid2">
        <div class="form-group"><label>Сложность (СЛ, пусто — откр.)</label><input type="number" name="dc" value="${dc ?? ""}" min="1" step="1" autofocus></div>
        <div class="form-group"><label>Поправка к СЛ (±)</label><input type="number" name="mod" value="0" step="1"></div>
      </div>
    </div>`,
    buttons: [
      {
        action: "send", label: "Отправить отряду", default: true,
        callback: (_e, btn) => {
          const f = btn.form.elements;
          return {
            checkKey: f.checkKey?.value || "awareness",
            dc: f.dc?.value === "" ? null : Number(f.dc?.value),
            mod: Number(f.mod?.value) || 0
          };
        }
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!res || res === "cancel") return null;
  return postLiveCheckPrompt(res);
}

/* -------------------------------------------------------------------------- */
/*  Регистрация сокетов и кнопок чата                                         */
/* -------------------------------------------------------------------------- */

let handlersRegistered = false;
export function registerGmQuickActions() {
  if (handlersRegistered) return;
  handlersRegistered = true;

  registerGMHandler("tableLootClaim", (payload, userId) => performTableLootClaim(payload, userId ?? game.user?.id), {
    serialKey: ({ messageId } = {}) => messageId || null
  });
  registerGMHandler("recordPromptCheck", (payload, userId) => recordPromptCheckResult(payload, userId ?? game.user?.id), {
    serialKey: ({ messageId } = {}) => messageId || null
  });

  registerChatAction("quickNpcSpawn", msg => realizeQuickNpc(msg, { spawnOnScene: true, openSheet: false }));
  registerChatAction("quickNpcSave", msg => realizeQuickNpc(msg, { spawnOnScene: false, openSheet: true }));
  registerChatAction("quickNpcReroll", (_msg, btn) => quickImprovNpc(btn?.dataset?.role || "guard"));

  registerChatAction("claimTableLootShare", async msg => {
    const hero = resolveClaimingHero();
    if (!hero) return refuse("Выделите токен своего персонажа или назначьте его себе.");
    const ok = await asGM("tableLootClaim", { messageId: msg.id, op: "share", actorId: hero.id });
    if (ok) {
      playSound("ui-coin");
      ui.notifications.info(`${hero.name} забрал свою долю монет.`);
    } else {
      ui.notifications.info("Доля уже забрана или недоступна для этого персонажа.");
    }
  });

  registerChatAction("claimTableLootItem", async (msg, btn) => {
    const hero = resolveClaimingHero();
    if (!hero) return refuse("Выделите токен своего персонажа или назначьте его себе.");
    const idx = Number(btn?.dataset?.itemIdx);
    const ok = await asGM("tableLootClaim", { messageId: msg.id, op: "item", actorId: hero.id, itemIdx: idx });
    if (ok) {
      playSound("equip-weapon");
      ui.notifications.info(`${hero.name} забрал предмет со стола.`);
    }
  });

  registerChatAction("distributeAllTableLoot", async msg => {
    if (!game.user?.isGM) return;
    const ok = await asGM("tableLootClaim", { messageId: msg.id, op: "distributeAll" });
    if (ok) {
      playSound("ui-coin");
      ui.notifications.info("Монеты зачислены всем оставшимся героям.");
    }
  });
}

// Совместимость с ленивыми действиями чата: при прямом импорте модуля обработчики готовы сразу
registerGmQuickActions();
