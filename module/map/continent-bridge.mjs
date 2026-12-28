// Глубокая связка системы «Ведьмак: НРИ» с интерактивной картой Континента (модуль vedmak-map):
//  1. Автоматическая смена «Текущей территории» социального статуса при переходе отряда между державами;
//  2. Региональное собирательство трав и минералов по реальному биому точки на карте (с учётом «Руководства собирателя»);
//  3. Автоподбор темпа похода по скакунам и повозкам партии;
//  4. Связка ведьмачьих заказов карты с окном «Расследования», конструктором столкновений и встречным торгом за награду.

import { SYSTEM_ID, compareRu, esc, normName, plural, refuse, worldSetting, partyActors } from "../util.mjs";
import { REGIONS } from "../config/character.mjs";
import { SUBSTANCES } from "../config/crafting.mjs";
import { giveItems } from "../crafting/craft.mjs";
import { resolveActor, asGM, registerGMHandler, userOwnsAny, findRecentMessage, setWorldSetting, verifiedCheckTotal } from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { townAlerts } from "../settlement/alerts.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { ensureRareCss } from "../apps/lazy-ui.mjs";
import {
  REALM_TO_SOCIAL_REGION, CONTINENT_BIOMES, EXOTIC_REALM_LABELS,
  WANTED_REGIONS, REALM_TO_WANTED_REGION, MAP_BIOME_TO_HUNT_TERRAIN,
  socialRegionForRealm, detectContinentBiome, detectCurrentPartyBiome,
  wantedRegionForRealm, wantedRegionLabel, mapBiomeToHuntTerrain, openMapHuntDialog
} from "./continent-geo.mjs";

export {
  REALM_TO_SOCIAL_REGION, CONTINENT_BIOMES, EXOTIC_REALM_LABELS,
  WANTED_REGIONS, REALM_TO_WANTED_REGION, MAP_BIOME_TO_HUNT_TERRAIN,
  socialRegionForRealm, detectContinentBiome, detectCurrentPartyBiome,
  wantedRegionForRealm, wantedRegionLabel, mapBiomeToHuntTerrain, openMapHuntDialog
};

const { DialogV2 } = foundry.applications.api;

let lastWantedRealmKey = "";

/**
 * Проверить личную Дурную славу героев партии при входе в новую державу на карте Континента:
 * если `wantedHeat` включён и у кого-то из героев `heat >= 1`, отправить ГМу лаконичный шёпот
 * с 1-клик кнопкой «Розыск» (без повторов при сдвигах внутри той же державы).
 */
export async function notifyWantedOnRealmEntry(realmOrId, { realmLabel = "" } = {}) {
  if (!game.user?.isGM || !ccEnabled("wantedHeat") || !realmOrId) return null;
  const rawRealmId = String(
    typeof realmOrId === "string" ? realmOrId : (realmOrId.id ?? realmOrId.realmId ?? "")
  ).trim().toLowerCase();
  const wantedKey = wantedRegionForRealm(realmOrId);
  if (!wantedKey) return null;

  const dedupKey = rawRealmId || wantedKey;
  if (dedupKey === lastWantedRealmKey) return null;
  lastWantedRealmKey = dedupKey;

  const wantedHeroes = [];
  for (const hero of partyActors()) {
    const rawHeat = Number(hero.system?.wanted?.[wantedKey]?.heat ?? 0);
    const heat = Math.max(0, Math.min(5, Math.round((rawHeat || 0) * 2) / 2));
    if (heat >= 1) {
      wantedHeroes.push({ id: hero.id, uuid: hero.uuid, name: hero.name, heat, level: Math.floor(heat) });
    }
  }
  if (!wantedHeroes.length) return null;
  wantedHeroes.sort((a, b) => b.heat - a.heat || compareRu(a.name, b.name));

  const rawDisplay = String(
    realmLabel
    || (typeof realmOrId === "object" ? realmOrId.ru : "")
    || EXOTIC_REALM_LABELS[rawRealmId]
    || wantedRegionLabel(wantedKey)
  ).trim();
  const displayRealm = rawDisplay.replace(/\s*\([^)]*\)\s*/g, "").trim() || rawDisplay || wantedRegionLabel(wantedKey);
  const regionName = wantedRegionLabel(wantedKey);
  const jurisdictionNote = normName(displayRealm) !== normName(regionName)
    ? `<p class="hint">Юрисдикция розыска: ${esc(regionName)}.</p>`
    : "";
  const listHtml = wantedHeroes.map(h => `<b>${esc(h.name)}</b> (уровень ${h.level})`).join(", ");

  const content = `<div class="vedmak-card">
    <header class="card-head">
      <span class="card-glyph"><i class="fa-solid fa-fire"></i></span>
      <div class="card-ident">
        <span class="card-name">Розыск на границе</span>
        <span class="card-sub">${esc(displayRealm)}</span>
      </div>
    </header>
    <div class="card-body">
      <p><b>Внимание:</b> при входе в <b>${esc(displayRealm)}</b> в розыске: ${listHtml}.</p>
      ${jurisdictionNote}
      <div class="vd-chat-acts">
        <button type="button" class="vd-chat-btn vd-gm-only" data-vedmak="openMapWanted" data-region="${esc(wantedKey)}" data-actor-id="${esc(wantedHeroes[0].id)}">
          <i class="fa-solid fa-fire"></i> Открыть «Розыск»
        </button>
      </div>
    </div>
  </div>`;

  return ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Розыск" },
    flags: {
      [SYSTEM_ID]: {
        wantedBorderAlert: {
          realmId: rawRealmId,
          region: wantedKey,
          heroes: wantedHeroes.map(h => ({ id: h.id, name: h.name, heat: h.heat, level: h.level }))
        }
      }
    }
  });
}

/**
 * Синхронизировать мировую настройку «Текущая территория» с державой, куда перешёл отряд на vedmak-map.
 */
export async function syncRegionFromRealm(realmOrId, { notify = true } = {}) {
  const realmRu = typeof realmOrId === "object" && realmOrId?.ru ? realmOrId.ru : "";
  if (game.user?.isGM) {
    await notifyWantedOnRealmEntry(realmOrId, { realmLabel: realmRu });
  }
  if (!worldSetting("mapAutoRegion", true)) return null;
  const next = socialRegionForRealm(realmOrId);
  if (!next || !REGIONS[next]) return null;
  const prev = worldSetting("region", "north");
  if (prev === next) return next;
  if (!game.user.isGM) return next;
  await setWorldSetting("region", next);
  if (notify) {
    const realmLabel = realmRu ? ` (${realmRu})` : "";
    ui.notifications?.info?.(`Территория отряда обновлена: ${REGIONS[next].label}${realmLabel}.`);
  }
  return next;
}

/** Автоматически подобрать лучший темп перехода отряда по транспорту и скакунам живых героев партии. */
export function detectPartyTravelPace() {
  const party = partyActors();
  if (!party.length) return { paceKey: "ride", reason: "по умолчанию верхом" };
  let hasShip = false;
  let hasRiver = false;
  let hasWagon = false;
  let riders = 0;
  for (const a of party) {
    const gear = a.itemTypes?.gear ?? [];
    for (const g of gear) {
      if ((g.system?.quantity ?? 1) <= 0) continue;
      const nm = normName(g.name);
      if (/корабл|драккар|куттер|галер|фрегат|шхун/i.test(nm)) hasShip = true;
      else if (/лодк|барк|плот|челн|байдар/i.test(nm)) hasRiver = true;
      if (/телег|повозк|дилижанс|карет|фургон/.test(nm)) hasWagon = true;
    }
    const hasMount = gear.some(g => (g.system?.quantity ?? 1) > 0 && (g.system?.category === "mount" || /лошад|боевой конь|мул|скакун|верблюд/.test(normName(g.name))));
    if (hasMount) riders++;
  }
  if (hasWagon) return { paceKey: "cart", reason: "у отряда есть повозка / телега" };
  if (riders === party.length) return { paceKey: "ride", reason: "все герои со скакунами" };
  if (hasShip) return { paceKey: "ship", reason: "у отряда есть морское судно (120 км/д)" };
  if (hasRiver) return { paceKey: "river", reason: "у отряда есть речное судно (45 км/д)" };
  return { paceKey: "foot", reason: riders > 0 ? `скакуны только у ${riders} из ${party.length}` : "пеший переход" };
}

function hasForagerGuide(actor) {
  return (actor?.itemTypes?.gear ?? []).some(g => normName(g.name) === "руководство собирателя" && !g.system?.stored && (g.system?.quantity ?? 1) > 0);
}

let cachedForageables = null;
async function loadForageableComponents() {
  if (cachedForageables) return cachedForageables;
  const pack = game.packs.get("vedmak.components");
  if (!pack) return [];
  const idx = await pack.getIndex({ fields: ["type", "name", "system.substance", "system.forage"] });
  cachedForageables = idx
    .filter(d => d.type === "component" && ((d.system?.forage?.dc ?? 0) > 0 || d.system?.forage?.quantity))
    .sort((a, b) => compareRu(a.name, b.name));
  return cachedForageables;
}

/**
 * Открыть окно собирательства по реальному биому точки на карте Континента:
 * подбирает травы и минералы этой местности, учитывает «Руководство собирателя» (−2 СЛ, +2 ед.)
 * и складывает найденное прямо в сумку персонажа.
 */
export async function openMapForageDialog({ lng = 0, lat = 0, realmId = "", realmName = "", biomeKey = "", actor = null } = {}) {
  const bKey = biomeKey && CONTINENT_BIOMES[biomeKey] ? biomeKey : detectContinentBiome(lng, lat, realmId);
  const biome = CONTINENT_BIOMES[bKey] ?? CONTINENT_BIOMES.forest;
  const all = await loadForageableComponents();
  const matching = all.filter(d => biome.match.test(String(d.system?.forage?.where ?? "")));
  const pool = matching.length ? matching : all;

  const candidates = actor ? [actor] : [
    ...(game.user.character?.type === "character" ? [game.user.character] : []),
    ...game.actors.filter(a => a.type === "character" && a.isOwner && a !== game.user.character)
  ];
  if (!candidates.length) return refuse("Нет доступного персонажа для собирательства.");

  const actorOpts = candidates.map(a => `<option value="${esc(a.uuid)}">${esc(a.name)} (Выживание ${a.system.skills?.wilderness?.base ?? 0})</option>`).join("");
  const itemOpts = `<option value="__random__">Обыскать окрестности (случайная находка биома — ${pool.length} вар.)</option>`
    + pool.map(d => {
      const sub = d.system.substance ? ` · ${SUBSTANCES[d.system.substance]?.label ?? d.system.substance}` : "";
      return `<option value="${esc(d._id ?? d.id)}">${esc(d.name)} — СЛ ${d.system.forage.dc || 12}, ${esc(d.system.forage.quantity || "1")}${esc(sub)}</option>`;
    }).join("");

  const locTitle = [biome.label, realmName].filter(Boolean).join(" · ");
  const content = `
    <div class="vedmak-roll-dialog">
      <p style="margin:0 0 8px;font-size:12px;color:#cfc6b4"><b>Местность:</b> ${esc(locTitle)}</p>
      <div class="form-group">
        <label>Кто ищет</label>
        <select name="actorUuid">${actorOpts}</select>
      </div>
      <div class="form-group">
        <label>Что искать</label>
        <select name="itemId">${itemOpts}</select>
      </div>
    </div>
  `;

  const picked = await DialogV2.wait({
    window: { title: "Собирательство на Континенте", icon: "fa-solid fa-leaf" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 460 },
    content,
    buttons: [
      {
        action: "forage",
        label: "Искать",
        default: true,
        callback: (e, btn) => ({
          actorUuid: btn.form.elements.actorUuid.value,
          itemId: btn.form.elements.itemId.value
        })
      },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!picked || picked === "cancel") return null;

  const who = resolveActor(picked.actorUuid);
  if (!who) return null;
  const targetEntry = picked.itemId === "__random__"
    ? pool[Math.floor(Math.random() * pool.length)]
    : pool.find(d => (d._id ?? d.id) === picked.itemId) ?? all.find(d => (d._id ?? d.id) === picked.itemId);
  if (!targetEntry) return null;
  const compPack = game.packs.get("vedmak.components");
  const targetDoc = (targetEntry.toObject ? targetEntry : await compPack?.getDocument(targetEntry._id ?? targetEntry.id)) ?? null;
  if (!targetDoc) return null;

  const guide = hasForagerGuide(who);
  const rawDc = Number(targetDoc.system.forage?.dc) || 12;
  const dc = Math.max(5, rawDc - (guide ? 2 : 0));
  const subtitle = `Собирательство (${biome.label}): ${targetDoc.name}${guide ? " · Руководство собирателя (−2 СЛ, +2 ед.)" : ""}`;
  const res = await who.rollSkill("wilderness", { dc, subtitle });
  if (!res || !res.success) return res;

  const qRaw = String(targetDoc.system.forage?.quantity || "1").replace(/[кk]/gi, "d").replace(/\s+/g, "");
  let amount = 1;
  const rolls = [];
  const m = qRaw.match(/^(\d*d\d+(?:[+-]\d+)?)(?:\/(\d+))?$/i);
  if (/^\d+$/.test(qRaw)) {
    amount = Number(qRaw);
  } else if (m) {
    const r = await new Roll(m[1]).evaluate();
    rolls.push(r);
    amount = Math.max(1, Math.floor(r.total / (Number(m[2]) || 1)));
  }
  if (guide) amount += 2;

  await giveItems(who, [{ data: targetDoc.toObject(), quantity: amount }]);
  return postCard({
    template: "systems/vedmak/templates/chat/alchemy.hbs",
    data: {
      title: `Найдено: ${targetDoc.name} ×${amount}`,
      subtitle: `${who.name} · ${biome.label}`,
      lines: [
        `Местность: ${locTitle}.`,
        targetDoc.system.substance ? `Субстанция: ${SUBSTANCES[targetDoc.system.substance]?.label ?? targetDoc.system.substance}.` : "",
        guide ? "Сработало «Руководство собирателя»: СЛ −2 и +2 единицы к находке." : ""
      ].filter(Boolean),
      buttons: []
    },
    actor: who,
    rolls
  });
}

/* --------------------- Ведьмачьи заказы: расследование, столкновение, торг --------------------- */

/** Создать тайну в «Расследованиях» из очага угрозы / ведьмачьего заказа на карте Континента. */
export async function createMysteryFromContract(hazard) {
  if (!game.user.isGM) return refuse("Создавать тайны расследований может только ведущий.");
  if (!hazard) return null;
  const [{ mysteries, saveMysteries, newMystery, newClue }, { MYSTERY_DIFFICULTY }] = await Promise.all([
    import("../investigation/investigation.mjs"),
    import("../config/investigation.mjs")
  ]);
  const skulls = Math.max(1, Math.min(5, Number(hazard.skulls) || 3));
  const diffKey = skulls <= 1 ? "easy" : skulls === 2 ? "average" : skulls === 3 ? "challenging" : skulls === 4 ? "difficult" : "impossible";

  const list = mysteries();
  const m = newMystery();
  m.goal = hazard.name || "Ведьмачий заказ";
  m.difficulty = diffKey;
  const cMax = MYSTERY_DIFFICULTY[diffKey]?.complexity ?? 50;
  m.complexity = { value: cMax, max: cMax };
  m.visible = !hazard.gmOnly;
  m.participants = partyActors().map(a => a.uuid);

  const c1 = newClue();
  c1.name = `Опрос заказчика и свидетелей (${hazard.client || "местные жители"})`;
  c1.type = "interrogation";
  c1.revealed = true;
  c1.description = hazard.desc || "Расспросить очевидцев о времени нападений, приметах и повадках твари.";

  const c2 = newClue();
  c2.name = "Осмотр места нападения и следов";
  c2.type = "scene";
  c2.revealed = true;
  c2.description = "Изучить отпечатки лап, когтей, запах и характер ран на месте происшествия.";

  const c3 = newClue();
  c3.name = "Сопоставление примет с бестиарием";
  c3.type = "research";
  c3.revealed = false;
  c3.description = hazard.gmNotes || "Определить истинный вид чудовища, его логово и уязвимости.";

  m.clues = [c1, c2, c3];
  list.push(m);
  await saveMysteries(list);
  const [, { InvestigationApp }] = await Promise.all([ensureRareCss(), import("../apps/investigation-app.mjs")]);
  InvestigationApp.open(m.id);
  ui.notifications?.info?.(`Расследование «${m.goal}» создано по заказу с карты.`);
  return m;
}

/** Выставить чудовищ ведьмачьего заказа на активную сцену через Конструктор столкновений (на этаж партии/стартовый). */
export async function spawnContractEncounter(hazard, { startCombat = false } = {}) {
  if (!game.user.isGM) return refuse("Выставлять чудовищ на сцену может только ведущий.");
  if (!hazard?.monsterUuid) {
    ui.notifications?.info?.("К этому очагу ещё не привязано чудовище — открываю Конструктор столкновений.");
    game.vedmak?.encounter?.open?.();
    return [];
  }
  const count = Math.max(1, Number(hazard.monsterCount) || 1);
  game.vedmakMap?.close?.();
  const scene = game.scenes.active ?? canvas?.scene;
  const partyTok = scene?.tokens?.find(t => !t.hidden && t.actor?.hasPlayerOwner);
  const levelId = partyTok?._source?.level ?? partyTok?.level ?? scene?.initialLevel?.id ?? canvas?.level?.id ?? null;
  const { spawnEncounter } = await import("../apps/encounter-builder.mjs");
  return spawnEncounter([{ uuid: hazard.monsterUuid, count }], {
    scene,
    levelId,
    startCombat,
    sameLevelOnly: true,
    hidden: !!hazard.gmOnly
  });
}

/** Перенести токены партии с активной сцены на целевую сцену и выбранный этаж (для Карты Континента). */
export async function travelPartyToScene(targetScene, { levelId = null } = {}) {
  if (!game.user.isGM || !targetScene) return false;
  const srcScene = game.scenes.active ?? canvas?.scene;
  const resolvedLevel = (levelId && targetScene.levels?.has(levelId))
    ? levelId
    : (targetScene.initialLevel?.id ?? targetScene.levels?.sorted?.[0]?.id ?? null);
  const party = srcScene && srcScene.id !== targetScene.id
    ? srcScene.tokens.filter(t => t.actor && !t.hidden && t.actor.hasPlayerOwner)
    : [];
  if (party.length) {
    const entry = targetScene.regions.find(r => /^(вход|прибытие|нексус)/i.test(r.name)
      && (!resolvedLevel || !r.levels?.size || r.levels.has(resolvedLevel)));
    let region = entry;
    if (!region) {
      const d = targetScene.dimensions;
      const sz = (d?.size || 100) * 3;
      const rect = d?.sceneRect ?? { x: 0, y: 0, width: targetScene.width || 2000, height: targetScene.height || 2000 };
      const lvl = resolvedLevel ? targetScene.levels?.get(resolvedLevel) : null;
      region = new CONFIG.Region.documentClass({
        name: "Вход",
        levels: resolvedLevel ? [resolvedLevel] : [],
        elevation: lvl ? { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top } : { bottom: null, top: null },
        shapes: [{ type: "rectangle", x: rect.x + (rect.width - sz) / 2, y: rect.y + (rect.height - sz) / 2, width: sz, height: sz }]
      }, { parent: targetScene });
    }
    const opts = { placement: "random", snap: true, pan: false };
    if (resolvedLevel) opts.level = resolvedLevel;
    await region.teleportTokens(party, opts);
  }
  await targetScene.activate();
  if (resolvedLevel) {
    targetScene.pullUsers(game.users.filter(u => u.active && !u.isGM), { level: resolvedLevel });
    await targetScene.view({ level: resolvedLevel });
  }
  return true;
}

/** Сводка поселения для плашек на карте Континента (единый источник правды с realm-map.mjs). */
export function getSettlementMapSummary(actor) {
  if (!actor || actor.type !== "settlement") return null;
  if (!game.user.isGM && !actor.testUserPermission(game.user, "OBSERVER")) return null;
  const sys = actor.system;
  const alerts = townAlerts(actor);
  const routes = (sys.routes ?? [])
    .filter(r => r.to && r.to !== actor.uuid && Number(r.qty) > 0)
    .map(r => ({ to: r.to, resource: r.resource, qty: Number(r.qty) }));
  return {
    uuid: actor.uuid,
    name: actor.name,
    families: sys.families ?? 0,
    approval: sys.approval ?? 0,
    wealth: Math.round((Number(sys.wealth) || 0) * 10) / 10,
    control: sys.control ?? 0,
    militia: sys.militia ?? 0,
    siegeCount: sys.siege?.units?.length ?? 0,
    alerts,
    routes
  };
}

/** Приоритет предмета снаряжения как походного провианта (0 — пайки, 1 — еда, 2 — прочая снедь, −1 — не еда). */
const RATION_EXACT_RE = /сухой\s+паек|паек|провиз|рацион|сухар|дорожн\w*\s+припас/i;
const DRINK_ONLY_RE = /вино|пиво|спирт|водк|коньяк|настойк|медовух|лагер|стаут|шардоне|каберне|шираз|сок|молок|перцовк|эликсир|бокал|кувшин|бутыл|фляг|чай|отвар|сидр|(?:^|[^а-яё])эль(?=$|[^а-яё])/i;
const FOOD_FALLBACK_RE = /хлеб|мяс|сыр|рыб|яблок|картош|картофел|куриц|ветчин|колбас|пирог|орех|сухофрукт|еда|пищ|ягод|гриб|круп|овощ|окорок|солонин/i;

function rationPriority(item) {
  if (!item || item.type !== "gear") return -1;
  if ((Number(item.system?.quantity) || 0) <= 0) return -1;
  const nm = normName(item.name);
  if (RATION_EXACT_RE.test(nm)) return 0;
  if (DRINK_ONLY_RE.test(nm)) return -1;
  if (item.system?.category === "food") return 1;
  if (FOOD_FALLBACK_RE.test(nm)) return 2;
  return -1;
}

/**
 * Списать походный провиант за N дней пути у героев отряда (1 порция еды/пайка на героя в день).
 * Ведущему и карте Континента: не блокирует переход, но честно отчитывается в чат, кому не хватило еды.
 */
export async function consumeTravelRations(days = 1, { actors = null, toChat = true, placeName = "" } = {}) {
  if (!game.user.isGM) return refuse("Списание походного провианта — только для ведущего.");
  const nDays = Math.max(1, Math.round(Number(days) || 1));
  const heroes = Array.isArray(actors) && actors.length ? actors : partyActors();
  if (!heroes.length) {
    ui.notifications?.info?.("В партии нет персонажей игроков для списания провианта.");
    return { days: nDays, results: [], hungry: [], ok: true };
  }

  const results = [];
  for (const hero of heroes) {
    const candidates = (hero.itemTypes?.gear ?? [])
      .map(item => ({ item, prio: rationPriority(item) }))
      .filter(entry => entry.prio >= 0)
      .sort((a, b) =>
        (a.prio - b.prio)
        || (Number(!!a.item.system?.stored) - Number(!!b.item.system?.stored))
        || compareRu(a.item.name, b.item.name)
      );

    let need = nDays;
    const spent = [];
    const updates = [];
    const deletes = [];

    for (const { item } of candidates) {
      if (need <= 0) break;
      const qty = Math.max(0, Number(item.system?.quantity) || 0);
      if (!qty) continue;
      const take = Math.min(qty, need);
      need -= take;
      spent.push({ name: item.name, count: take });
      if (qty - take <= 0) deletes.push(item.id);
      else updates.push({ _id: item.id, "system.quantity": qty - take });
    }

    if (updates.length) await hero.updateEmbeddedDocuments("Item", updates);
    if (deletes.length) await hero.deleteEmbeddedDocuments("Item", deletes);
    results.push({ actorUuid: hero.uuid, name: hero.name, spent, missing: need, ok: need === 0 });
  }

  const hungry = results.filter(r => r.missing > 0);
  if (toChat) {
    const lines = results.map(r => {
      const spentStr = r.spent.map(s => `${s.name} ×${s.count}`).join(", ");
      if (r.ok) return `${r.name}: списано ${spentStr}.`;
      const missStr = `${r.missing} ${plural(r.missing, "день", "дня", "дней")}`;
      if (spentStr) return `${r.name}: списано ${spentStr}, не хватило на ${missStr} (голод!).`;
      return `${r.name}: нет провианта (не хватило на ${missStr} — голод!).`;
    });
    if (hungry.length) {
      lines.push(`Без полного пайка: ${hungry.map(r => r.name).join(", ")}. Ведущий может применить истощение или голод.`);
    }
    const subtitle = `${nDays} ${plural(nDays, "день", "дня", "дней")} пути${placeName ? ` · ${placeName}` : ""}`;
    await postCard({
      template: "systems/vedmak/templates/chat/alchemy.hbs",
      data: {
        title: "Походный провиант",
        subtitle,
        lines,
        buttons: []
      }
    });
  }
  return { days: nDays, results, hungry, ok: hungry.length === 0 };
}

/** Распарсить базовую сумму крон из строки награды («300 крон» → 300). */
function parseRewardCrowns(rewardStr) {
  const m = String(rewardStr ?? "").replace(/\s+/g, "").match(/(\d+)/);
  return m ? Number(m[1]) : 0;
}

function userOwnsAnyPC(user) {
  if (!user?.active) return false;
  if (user.isGM) return true;
  if (user.character?.type === "character" && user.character.testUserPermission?.(user, "OWNER")) return true;
  return game.actors.some(a => a.type === "character" && a.testUserPermission?.(user, "OWNER"));
}

const HAGGLE_TITLE_RE = /торговл|убежден/i;

export async function handleSyncMapRegion({ region, realmId = "", realmLabel = "" } = {}, userId = null) {
  if (userId && !game.users.get(userId)?.isGM) {
    return console.warn(`vedmak | отклонён syncMapRegion от не-ГМ: ${game.users.get(userId)?.name ?? userId}`);
  }
  const realmInput = realmId || realmLabel || (region && region !== "north" ? region : "");
  if (realmInput) {
    await notifyWantedOnRealmEntry(realmInput, { realmLabel });
  }
  if (!worldSetting("mapAutoRegion", true) || !REGIONS[region]) return;
  if (worldSetting("region", "north") === region) return;
  await setWorldSetting("region", region);
  ui.notifications?.info?.(`Территория отряда обновлена: ${REGIONS[region].label}${realmLabel ? ` (${realmLabel})` : ""}.`);
}

export async function handleFinishContractHaggle({ messageId, newReward } = {}, userId = null) {
  const user = userId ? game.users.get(userId) : game.user;
  if (!user?.active) return;
  const msg = game.messages.get(messageId);
  if (!msg) return;
  if (!user.isGM && !msg.author?.isGM && msg.author?.id !== user.id) {
    return console.warn(`vedmak | отклонён finishContractHaggle: недопустимый автор карточки (${user.name ?? userId})`);
  }
  const inVedmak = msg.flags?.vedmak?.contract;
  const inMap = msg.flags?.["vedmak-map"]?.contract;
  const c = inVedmak ?? inMap;
  if (!c || inVedmak?.haggled || inMap?.haggled) return;

  // Авторитетная базовая награда из мировой настройки contracts (если заказ привязан), иначе из флага карточки
  let authReward = c.reward;
  if (c.contractId || c.hazardId) {
    try {
      const cList = game.settings.get(SYSTEM_ID, "contracts")?.list ?? [];
      const authC = cList.find(x => (c.contractId && x.id === c.contractId) || (c.hazardId && x.hazardId === c.hazardId));
      if (authC) {
        if (authC.haggled) return;
        if (authC.reward !== undefined && authC.reward !== "") authReward = authC.reward;
      }
    } catch { /* fallback to card flag */ }
  }

  const baseCrowns = parseRewardCrowns(authReward);
  const origReward = String(authReward ?? "").slice(0, 80);
  let safeReward = origReward;

  if (!user.isGM) {
    if (!userOwnsAnyPC(user)) return;
    const cutoff = Date.now() - 120_000;
    const buildVerifyOpts = (m, chk) => {
      const opts = { expectedDc: 11 };
      const speakerActor = m.speaker?.actor ? game.actors.get(m.speaker.actor) : null;
      const skillKey = m.flags?.vedmak?.contractHaggle?.skill;
      if (speakerActor && (skillKey === "business" || skillKey === "persuasion")) {
        const rawBase = Number(speakerActor.system?.skills?.[skillKey]?.base);
        if (Number.isFinite(rawBase)) {
          opts.expectedBase = rawBase;
          opts.maxExtraMod = 15 + Math.max(0, Number(speakerActor.system?.luck?.max) || 0);
        }
      }
      return opts;
    };
    const proof = await findRecentMessage(m => {
      if ((m.author?.id ?? m.user?.id) !== user.id || (m.timestamp ?? 0) < cutoff) return false;
      if (!m.rolls?.length) return false;
      const f = m.flags?.vedmak;
      if (f?.haggleApplied) return false;
      const chk = f?.check;
      if (!chk || !HAGGLE_TITLE_RE.test(String(chk.title ?? ""))) return false;
      if (f.contractHaggle?.messageId !== messageId) return false;
      const dcNum = Number(chk.dc);
      if (!Number.isFinite(dcNum) || dcNum < 11 || dcNum > 20) return false;
      const speakerActor = m.speaker?.actor ? game.actors.get(m.speaker.actor) : null;
      if (speakerActor && !userOwnsAny(user.id, speakerActor)) return false;
      return verifiedCheckTotal(m, chk, buildVerifyOpts(m, chk)) !== null;
    });
    if (!proof) {
      return console.warn(`vedmak | отклонён finishContractHaggle без свежего броска торга от ${user.name ?? userId}`);
    }

    const chk = proof.flags?.vedmak?.check;
    const dc = Number(chk?.dc);
    const realTotal = verifiedCheckTotal(proof, chk, buildVerifyOpts(proof, chk));
    if (!Number.isFinite(dc) || dc < 11 || dc > 20 || !Number.isFinite(realTotal)) {
      return console.warn(`vedmak | отклонён finishContractHaggle: бросок не прошёл серверную проверку (${user.name ?? userId})`);
    }
    await proof.setFlag("vedmak", "haggleApplied", true);

    // Итог торга для игрока считается ИСКЛЮЧИТЕЛЬНО на сервере из realTotal - dc (клиентский newReward игнорируется)
    if (realTotal > dc && baseCrowns > 0) {
      const margin = Math.max(1, realTotal - dc);
      const pctBonus = Math.min(50, Math.max(10, Math.floor((margin + 1) / 2) * 10));
      const finalCrowns = Math.round(baseCrowns * (1 + pctBonus / 100));
      safeReward = `${finalCrowns} крон (+${pctBonus}%)`;
    }
  } else {
    safeReward = String(newReward ?? authReward ?? "").slice(0, 80);
    if (baseCrowns > 0) {
      const nextCrowns = parseRewardCrowns(safeReward);
      if (nextCrowns > Math.round(baseCrowns * 1.5) || nextCrowns < Math.round(baseCrowns * 0.5)) {
        safeReward = origReward;
      }
    }
  }

  await msg.setFlag("vedmak", "contract", { ...c, reward: safeReward, haggled: true });
  if (inMap) {
    await msg.setFlag("vedmak-map", "contract", { ...inMap, reward: safeReward, haggled: true });
  }
  if (c.hazardId && game.vedmakMap?.updateHazardReward) {
    await game.vedmakMap.updateHazardReward(c.hazardId, safeReward, c.mapId);
  }
  if (game.vedmak?.contracts?.updateContractReward) {
    await game.vedmak.contracts.updateContractReward(c.contractId, c.hazardId, safeReward);
  }
}

export async function handleHaggleContract(message) {
  const c = message.flags?.vedmak?.contract ?? message.flags?.["vedmak-map"]?.contract;
  if (!c) return;
  if (c.haggled) return ui.notifications.info("Торг по этому заказу уже состоялся.");

  const actor = game.user.character?.type === "character" && game.user.character.isOwner
    ? game.user.character
    : canvas?.tokens?.controlled?.find(t => t.actor?.type === "character" && t.actor.isOwner)?.actor
      ?? game.actors.find(a => a.type === "character" && a.isOwner);
  if (!actor) return ui.notifications.warn("Выберите своего персонажа для торга с заказчиком.");

  const clientRoll = await new Roll("10 + 1d10").evaluate();
  const dc = clientRoll.total;
  const busBase = actor.system.skills?.business?.base ?? 0;
  const perBase = actor.system.skills?.persuasion?.base ?? 0;
  const skillKey = busBase >= perBase ? "business" : "persuasion";

  const res = await actor.rollSkill(skillKey, {
    dc,
    subtitle: `Торг за заказ «${c.name}» (${c.client || "наниматель"}: ${dc})`,
    flags: { contractHaggle: { messageId: message.id, skill: skillKey, dc, actorUuid: actor.uuid } }
  });
  if (!res) return;

  const baseCrowns = parseRewardCrowns(c.reward);
  let finalLine = "";
  let newReward = c.reward || "По уговору";
  if (res.success && baseCrowns > 0) {
    const margin = Math.max(1, res.total - dc);
    const pctBonus = Math.min(50, Math.max(10, Math.floor((margin + 1) / 2) * 10));
    const finalCrowns = Math.round(baseCrowns * (1 + pctBonus / 100));
    newReward = `${finalCrowns} крон (+${pctBonus}%)`;
    finalLine = `${actor.name} сбивает спесь с нанимателя: награда выросла с ${baseCrowns} до ${finalCrowns} крон (+${pctBonus}%).`;
  } else if (res.success) {
    finalLine = `${actor.name} выторговывает надбавку (+15% сверху либо припасы в дорогу).`;
  } else {
    finalLine = `Наниматель (${c.client || "староста"}) упёрся (${dc}): цена остаётся прежней — ${newReward}.`;
  }

  if (game.user.isGM) {
    await message.setFlag("vedmak", "contract", { ...c, reward: newReward, haggled: true });
    if (message.flags?.["vedmak-map"]?.contract) {
      await message.setFlag("vedmak-map", "contract", { ...message.flags["vedmak-map"].contract, reward: newReward, haggled: true });
    }
    if (c.hazardId && game.vedmakMap?.updateHazardReward) {
      await game.vedmakMap.updateHazardReward(c.hazardId, newReward, c.mapId);
    }
    if (game.vedmak?.contracts?.updateContractReward) {
      await game.vedmak.contracts.updateContractReward(c.contractId, c.hazardId, newReward);
    }
  } else if (game.users.activeGM) {
    await asGM("finishContractHaggle", { messageId: message.id, newReward });
  }

  return postCard({
    template: "systems/vedmak/templates/chat/alchemy.hbs",
    data: {
      title: `Торг: ${c.name}`,
      subtitle: `${actor.name} против нанимателя (СЛ ${dc})`,
      lines: [finalLine],
      buttons: []
    },
    actor,
    rolls: [clientRoll]
  });
}

let bridgeRegistered = false;
export function registerContinentBridge() {
  if (bridgeRegistered) return;
  bridgeRegistered = true;

  registerGMHandler("syncMapRegion", handleSyncMapRegion, {
    gmOnly: true
  });

  registerGMHandler("finishContractHaggle", handleFinishContractHaggle, {
    auth: (_data, user) => userOwnsAnyPC(user),
    lockKey: data => (data?.messageId ? String(data.messageId) : null)
  });

  registerChatAction("mapEncounterBuilder", async (message, button) => {
    if (!game.user.isGM) return refuse("Конструктор столкновений — только для ведущего.");
    const biome = button?.dataset?.biome
      || message?.flags?.["vedmak-map"]?.biome
      || message?.flags?.vedmak?.biome
      || "";
    return (game.vedmak?.encounters ?? game.vedmak?.encounter)?.open?.({ biome });
  });

  registerChatAction("mapBiomeAmbush", async (message, button) => {
    if (!game.user.isGM) return refuse("Сцены засад доступны только ведущему.");
    const biomeKey = button?.dataset?.biome
      || message?.flags?.["vedmak-map"]?.biome
      || message?.flags?.vedmak?.biome
      || "forest";
    const realmName = button?.dataset?.realm || "";
    const { openBiomeAmbushScene } = await import("./biome-scenes.mjs");
    return openBiomeAmbushScene({ biomeKey, realmName, pullParty: true, openBuilder: true });
  });

  registerChatAction("haggleContract", handleHaggleContract);

  if (game.vedmak?.continent) {
    if (!game.vedmak.continent.openMapHuntDialog) game.vedmak.continent.openMapHuntDialog = openMapHuntDialog;
    game.vedmak.continent.travelPartyToScene = travelPartyToScene;
  }
}
