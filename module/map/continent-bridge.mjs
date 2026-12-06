// Глубокая связка системы «Ведьмак: НРИ» с интерактивной картой Континента (модуль vedmak-map):
//  1. Автоматическая смена «Текущей территории» социального статуса при переходе отряда между державами;
//  2. Региональное собирательство трав и минералов по реальному биому точки на карте (с учётом «Руководства собирателя»);
//  3. Автоподбор темпа похода по скакунам и повозкам партии;
//  4. Связка ведьмачьих заказов карты с окном «Расследования», конструктором столкновений и встречным торгом за награду.

import { SYSTEM_ID, compareRu, esc, normName, plural, refuse, worldSetting, partyActors } from "../util.mjs";
import { REGIONS } from "../config/character.mjs";
import { SUBSTANCES } from "../config/crafting.mjs";
import { giveItems } from "../crafting/craft.mjs";
import { resolveActor, asGM, registerGMHandler } from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { spawnEncounter } from "../apps/encounter-builder.mjs";
import { mysteries, saveMysteries, newMystery, newClue } from "../investigation/investigation.mjs";
import { townAlerts } from "../apps/ruler-council.mjs";

const { DialogV2 } = foundry.applications.api;

/** Соответствие id держав и провинций карты Континента пяти территориям социального статуса корника (стр. 21). */
export const REALM_TO_SOCIAL_REGION = {
  // Земли Старших Народов и Островов
  skellige:      "skellige",
  dol_blathanna: "dolBlathanna",
  mahakam:       "mahakam",
  // Империя Нильфгаард и её провинции / вассалы
  nilfgaard:     "nilfgaard",
  vicovaro:      "nilfgaard",
  nazair:        "nilfgaard",
  metinna:       "nilfgaard",
  ebbing:        "nilfgaard",
  gemmera:       "nilfgaard",
  etolia:        "nilfgaard",
  geso:          "nilfgaard",
  maecht:        "nilfgaard",
  mag_turga:     "nilfgaard",
  salm:          "nilfgaard",
  attre:         "nilfgaard",
  toussaint:     "nilfgaard",
  angren:        "nilfgaard",
  rowan:         "nilfgaard",
  yurga:         "nilfgaard",
  // Королевства Севера и вольные земли
  temeria:       "north",
  velen:         "north",
  redania:       "north",
  kaedwen:       "north",
  aedirn:        "north",
  lyria:         "north",
  kovir:         "north",
  cintra:        "north",
  verden:        "north",
  cidaris:       "north",
  novigrad:      "north",
  hengfors:      "north",
  sodden:        "north",
  brugge:        "north",
  kerack:        "north",
  redania_east:  "north",
  brokilon:      "north"
};

/**
 * Биомы Континента (синхронизированы с vedmak-map 1.7.1):
 *  - `match` — фильтр по полю `system.forage.where` компонентов при собирательстве;
 *  - `monsterHints` — ключевые слова и классы чудовищ для подбора случайных встреч по местности.
 */
export const CONTINENT_BIOMES = {
  brokilon: {
    label: "Древняя пуща (Брокилон)",
    match: /лес|пущ|рощ|дер|мх|куст|трав|повсюду/i,
    monsterClasses: ["relict", "beast", "hybrid", "insectoid"],
    monsterHints: /леш|древ|волк|медве|эндриаг|арахноморф|спригган|археспор|сильван|бес|чорт|вепрь/i
  },
  mountains: {
    label: "Горы, перевалы и пещеры",
    match: /гор|пещер|подзем|скал|руд|шахт|склон|повсюду/i,
    monsterClasses: ["draconid", "ogroid", "hybrid", "elementa", "beast"],
    monsterHints: /тролл|гарпи|виверн|грифон|василиск|циклоп|велик|голем|гаргул|дракон|медве|некер|мантикор|эрини/i
  },
  swamp: {
    label: "Болота, топи и речные заводи",
    match: /болот|топ|рек|берег|вод|влажн|пещер|повсюду/i,
    monsterClasses: ["necrophage", "insectoid", "relict", "specter"],
    monsterHints: /утоп|водн|болот|туман|баб|кикимор|гнилец|гул|альгул|призрак|полуноч|бес|яга|пиявк/i
  },
  coast: {
    label: "Морское побережье и острова",
    match: /мор|океан|побереж|берег|пляж|остров|рек|повсюду/i,
    monsterClasses: ["hybrid", "necrophage", "specter", "beast"],
    monsterHints: /сирен|эхидн|утоп|водн|кракен|призрак|моряк|пират|медве|берсерк|гарпи|эрини/i
  },
  desert: {
    label: "Пустыня Корат и выжженные пустоши",
    match: /пустын|сух|равнин|степ|скал|повсюду/i,
    monsterClasses: ["draconid", "insectoid", "elementa", "hybrid", "specter"],
    monsterHints: /мантикор|скорпион|виверн|василиск|ифрит|джинн|песчан|арахн|сколопендр|баргест|призрак/i
  },
  toussaint: {
    label: "Холмы, виноградники и рощи (Туссент)",
    match: /сад|луг|холм|лес|пол|дорог|равнин|повсюду/i,
    monsterClasses: ["vampire", "insectoid", "relict", "cursed", "hybrid"],
    monsterHints: /вампир|брукс|альп|гаркаин|фледер|катакан|экимм|сколопендр|археспор|шарлей|вихт|баргест|грифон/i
  },
  jungle: {
    label: "Зерриканские каньоны, саванны и джунгли",
    match: /лес|пущ|пустын|сух|скал|трав|куст|повсюду/i,
    monsterClasses: ["draconid", "insectoid", "hybrid", "beast"],
    monsterHints: /дракон|виверн|мантикор|василиск|кокатрикс|сколопендр|арахноморф|пантер|ящер|ослизг/i
  },
  steppe: {
    label: "Степи и предгорья Хакланда",
    match: /степ|равнин|пол|холм|сух|дорог|скал|повсюду/i,
    monsterClasses: ["beast", "hybrid", "necrophage", "draconid"],
    monsterHints: /волк|варг|грифон|мантикор|гул|альгул|полуден|баргест|разбой|налёт|виверн/i
  },
  taiga: {
    label: "Северная тайга и заснеженные кряжи",
    match: /лес|гор|скал|мх|пещер|склон|повсюду/i,
    monsterClasses: ["beast", "ogroid", "relict", "cursed", "specter"],
    monsterHints: /волк|медве|леш|вендиг|оборотен|тролл|велик|ледян|бес|чорт|призрак|некер/i
  },
  forest: {
    label: "Леса, луга и перелески",
    match: /лес|пол|луг|холм|равнин|дорог|сад|повсюду/i,
    monsterClasses: ["necrophage", "beast", "relict", "cursed", "insectoid"],
    monsterHints: /волк|некер|гул|альгул|эндриаг|полуден|призрак|леш|оборотен|грифон|разбой|бандит|баргест/i
  }
};

/** Человекочитаемые названия экзотических/пограничных регионов за пределами таблицы соцстатуса. */
export const EXOTIC_REALM_LABELS = {
  korath:     "Пустыня Корат",
  zerrikania: "Зеррикания",
  haakland:   "Предгорья Хакланда",
  ofir:       "Королевства Офира",
  hannu:      "Острова Ханну"
};

/** Определить территорию социального статуса по объекту или id державы карты Континента. */
export function socialRegionForRealm(realmOrId) {
  if (!realmOrId) return null;
  const id = String(typeof realmOrId === "string" ? realmOrId : (realmOrId.id || "")).toLowerCase();
  if (REALM_TO_SOCIAL_REGION[id]) return REALM_TO_SOCIAL_REGION[id];
  const bloc = String(typeof realmOrId === "object" ? (realmOrId.bloc || "") : "").toLowerCase();
  if (bloc === "nilfgaard") return "nilfgaard";
  if (bloc === "skellige") return "skellige";
  if (bloc === "north") return "north";
  const ru = String(typeof realmOrId === "object" ? (realmOrId.ru || "") : realmOrId).toLowerCase();
  if (/скеллиг/.test(ru)) return "skellige";
  if (/доль?\s+блатан/.test(ru)) return "dolBlathanna";
  if (/махакам/.test(ru)) return "mahakam";
  if (/нильфгаард|назаир|виковар|метинн|эббинг|геммер|этоли|гесо|мехт|маэхт|сальм|аттре|рован|туссент/.test(ru)) return "nilfgaard";
  if (/темери|велен|редани|каэдвен|аэдирн|лири|риви|ковир|повисс|цинтр|верден|цидарис|новиград|хенгфорс|содден|бругге|керак|брокилон|ангрен/.test(ru)) return "north";
  return null;
}

/**
 * Синхронизировать мировую настройку «Текущая территория» с державой, куда перешёл отряд на vedmak-map.
 */
export async function syncRegionFromRealm(realmOrId, { notify = true } = {}) {
  if (!worldSetting("mapAutoRegion", true)) return null;
  const next = socialRegionForRealm(realmOrId);
  if (!next || !REGIONS[next]) return null;
  const prev = worldSetting("region", "north");
  if (prev === next) return next;
  if (!game.user.isGM) {
    if (game.users.activeGM) await asGM("syncMapRegion", { region: next, realmLabel: realmOrId?.ru || "" });
    return next;
  }
  await game.settings.set(SYSTEM_ID, "region", next);
  if (notify) {
    const realmLabel = typeof realmOrId === "object" && realmOrId?.ru ? ` (${realmOrId.ru})` : "";
    ui.notifications?.info?.(`Территория отряда обновлена: ${REGIONS[next].label}${realmLabel}.`);
  }
  return next;
}

/**
 * Определить природный биом по координатам и державе карты Континента (синхронизировано с vedmak-map 1.7.1).
 * При загруженном Rust-WASM DEM (`game.vedmakMap.elevation`) дополнительно учитывает реальную высоту и море.
 */
export function detectContinentBiome(lng = 0, lat = 0, realmId = "") {
  const id = String(realmId || "").toLowerCase().trim();
  const x = Number(lng) || 0;
  const y = Number(lat) || 0;

  // 1. Явные державы со строго выраженным биомом (приоритет над грубой сеткой)
  if (id === "brokilon") return "brokilon";
  if (id === "skellige" || id === "hannu") return "coast";
  if (id === "mahakam") return "mountains";
  if (id === "korath") return "desert";
  if (id === "zerrikania") return "jungle";
  if (id === "haakland") return "steppe";
  if (id === "toussaint") return "toussaint";
  if (id === "velen" || id === "angren") return "swamp";

  // 2. Живая проба рельефа Rust-WASM DEM из vedmak-map (если модуль загружен и DEM готов)
  let elev = null;
  try {
    const api = game.vedmakMap?.elevation;
    if (api?.isReady?.()) elev = api.sample(x, y);
  } catch { /* ignore */ }

  if (id === "ofir") {
    if (elev && elev.classCode >= 5) return "mountains";
    return (y <= -17.5 || x <= -3.5 || (elev && elev.classCode <= 1)) ? "coast" : "desert";
  }
  if (id === "kovir" || id === "hengfors") {
    if (elev && elev.classCode <= 1) return "coast";
    if (elev && elev.classCode >= 5) return "mountains";
    return x <= -8.2 ? "coast" : "taiga";
  }

  // Вода и высокогорные хребты по DEM (архипелаг Скеллиге — морской/островной биом)
  const inSkellige = x <= -6.8 && y >= 1.4 && y <= 4.4;
  if (inSkellige) return "coast";
  if (elev) {
    if (elev.classCode <= 1) return "coast";
    if (elev.classCode >= 5 && !(x >= 5.2 && x <= 14.5 && y >= -14.4 && y <= 1.2)) return "mountains";
  }

  // 3. Географические зоны по точным координатам realms_1272.geojson (vedmak-map 1.7.1)
  // Брокилон: x[-5.2..-3.3], y[4.9..6.9]
  if (x >= -5.2 && x <= -3.3 && y >= 4.9 && y <= 6.9) return "brokilon";
  // Скеллиге и западные острова: x[-9.8..-6.8], y[1.4..4.4]
  if (x <= -6.8 && y >= 1.4 && y <= 4.4) return "coast";
  // Офир и острова Ханну: y <= -14.4
  if (y <= -14.4) return (x <= -2.0 || y <= -18.0) ? "coast" : "desert";
  // Зеррикания (к востоку от Огненных гор и северо-восточнее Кората): x >= 11.0, y[-6.5..6.8] или x >= 13.8
  if ((x >= 11.0 && y >= -6.5 && y <= 6.8) || (x >= 13.8 && y >= -14.4 && y <= 6.8)) return "jungle";
  // Пустыня Корат («Сковородка»): x[5.0..13.8], y[-14.4..1.4]
  if (x >= 5.0 && x <= 13.8 && y >= -14.4 && y <= 1.4) return "desert";
  // Хакланд (восточные степи и предгорья): x >= 7.2, y >= 2.4
  if (x >= 7.2 && y >= 2.4) return "steppe";
  // Княжество Туссент (долина Сансретура): x[1.6..5.0], y[0.2..3.1]
  if (x >= 1.6 && x <= 5.0 && y >= 0.2 && y <= 3.1) return "toussaint";
  // Велен (Кривоуховы топи) и Ангрен (болотистые чащи):
  if ((x >= -5.6 && x <= -3.2 && y >= 7.8 && y <= 9.7) || (x >= 0.8 && x <= 4.8 && y >= 2.8 && y <= 5.8)) return "swamp";
  // Махакам, Синие горы, Драконовы и Пустельговы горы:
  if ((x >= -0.3 && x <= 1.3 && y >= 6.5 && y <= 9.7) || y >= 15.6 || (x >= 5.2 && x <= 7.6 && y >= 1.5 && y <= 14.2)) return "mountains";
  // Северная тайга (Ковир, Хенгфорс, верхний Каэдвен):
  if (y >= 12.2) return x <= -8.2 ? "coast" : "taiga";
  // Западное побережье:
  if (x <= -6.8) return "coast";
  return "forest";
}

/**
 * Определить текущий биом и регион отряда: сперва по фишке отряда на `vedmak-map`,
 * иначе по текущей территории социального статуса (`settings.region`).
 */
export function detectCurrentPartyBiome() {
  const pos = game.vedmakMap?.getPartyPosition?.() ?? null;
  if (pos && Number.isFinite(pos.lng) && Number.isFinite(pos.lat)) {
    const realmId = pos.realm?.id ?? pos.realmId ?? "";
    const realmName = pos.realm?.ru ?? EXOTIC_REALM_LABELS[realmId] ?? "";
    const biomeKey = detectContinentBiome(pos.lng, pos.lat, realmId);
    let elevation = null;
    try {
      const api = game.vedmakMap?.elevation;
      if (api?.isReady?.()) elevation = api.sample(pos.lng, pos.lat);
    } catch { /* ignore */ }
    return {
      biomeKey,
      biome: CONTINENT_BIOMES[biomeKey] ?? CONTINENT_BIOMES.forest,
      realmId,
      realmName,
      lng: pos.lng,
      lat: pos.lat,
      elevation,
      source: "map"
    };
  }
  const region = worldSetting("region", "north");
  const fallbackBiome = {
    skellige: "coast",
    mahakam: "mountains",
    dolBlathanna: "forest",
    nilfgaard: "toussaint",
    north: "forest"
  }[region] ?? "forest";
  return {
    biomeKey: fallbackBiome,
    biome: CONTINENT_BIOMES[fallbackBiome] ?? CONTINENT_BIOMES.forest,
    realmId: region,
    realmName: REGIONS[region]?.label ?? "Континент",
    lng: null,
    lat: null,
    elevation: null,
    source: "region"
  };
}

/** Автоматически подобрать лучший темп перехода отряда по транспорту и скакунам живых героев партии. */
export function detectPartyTravelPace() {
  const party = partyActors();
  if (!party.length) return { paceKey: "ride", reason: "по умолчанию верхом" };
  let hasShip = false;
  let hasWagon = false;
  let riders = 0;
  for (const a of party) {
    const gear = a.itemTypes?.gear ?? [];
    for (const g of gear) {
      if ((g.system?.quantity ?? 1) <= 0) continue;
      const nm = normName(g.name);
      if (/лодк|куттер|драккар|корабл/.test(nm)) hasShip = true;
      if (/телег|повозк|дилижанс|карет|фургон/.test(nm)) hasWagon = true;
    }
    const hasMount = gear.some(g => (g.system?.quantity ?? 1) > 0 && (g.system?.category === "mount" || /лошад|боевой конь|мул|скакун|верблюд/.test(normName(g.name))));
    if (hasMount) riders++;
  }
  if (hasWagon) return { paceKey: "cart", reason: "у отряда есть повозка / телега" };
  if (riders === party.length) return { paceKey: "ride", reason: "все герои со скакунами" };
  if (hasShip) return { paceKey: "ship", reason: "у отряда есть судно" };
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
  const docs = await pack.getDocuments();
  cachedForageables = docs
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
  const itemOpts = `<option value="__random__">🎲 Обыскать окрестности (случайная находка биома — ${pool.length} вар.)</option>`
    + pool.map(d => {
      const sub = d.system.substance ? ` · ${SUBSTANCES[d.system.substance]?.label ?? d.system.substance}` : "";
      return `<option value="${esc(d.id)}">${esc(d.name)} — СЛ ${d.system.forage.dc || 12}, ${esc(d.system.forage.quantity || "1")}${esc(sub)}</option>`;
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
  const targetDoc = picked.itemId === "__random__"
    ? pool[Math.floor(Math.random() * pool.length)]
    : pool.find(d => d.id === picked.itemId) ?? all.find(d => d.id === picked.itemId);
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
  const skulls = Math.max(1, Math.min(5, Number(hazard.skulls) || 3));
  const diffKey = skulls <= 1 ? "simple" : skulls === 2 ? "moderate" : skulls <= 4 ? "difficult" : "complex";

  const list = mysteries();
  const m = newMystery();
  m.goal = hazard.name || "Ведьмачий заказ";
  m.difficulty = diffKey;
  const cMax = { simple: 25, moderate: 50, difficult: 75, complex: 100 }[diffKey] ?? 50;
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
  c2.type = "examine";
  c2.revealed = true;
  c2.description = "Изучить отпечатки лап, когтей, запах и характер ран на месте происшествия.";

  const c3 = newClue();
  c3.name = "Сопоставление примет с бестиарием";
  c3.type = "study";
  c3.revealed = false;
  c3.description = hazard.gmNotes || "Определить истинный вид чудовища, его логово и уязвимости.";

  m.clues = [c1, c2, c3];
  list.push(m);
  await saveMysteries(list);
  const { InvestigationApp } = await import("../apps/investigation-app.mjs");
  const app = InvestigationApp.open();
  app.selected = m.id;
  app.render();
  ui.notifications?.info?.(`Расследование «${m.goal}» создано по заказу с карты.`);
  return m;
}

/** Выставить чудовищ ведьмачьего заказа на активную сцену через Конструктор столкновений. */
export async function spawnContractEncounter(hazard, { startCombat = false } = {}) {
  if (!game.user.isGM) return refuse("Выставлять чудовищ на сцену может только ведущий.");
  if (!hazard?.monsterUuid) {
    ui.notifications?.info?.("К этому очагу ещё не привязано чудовище — открываю Конструктор столкновений.");
    game.vedmak?.encounter?.open?.();
    return [];
  }
  const count = Math.max(1, Number(hazard.monsterCount) || 1);
  game.vedmakMap?.close?.();
  return spawnEncounter([{ uuid: hazard.monsterUuid, count }], {
    startCombat,
    hidden: !!hazard.gmOnly
  });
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

let bridgeRegistered = false;
export function registerContinentBridge() {
  if (bridgeRegistered) return;
  bridgeRegistered = true;

  registerGMHandler("syncMapRegion", async ({ region, realmLabel }) => {
    if (!worldSetting("mapAutoRegion", true) || !REGIONS[region]) return;
    if (worldSetting("region", "north") === region) return;
    await game.settings.set(SYSTEM_ID, "region", region);
    ui.notifications?.info?.(`Территория отряда обновлена: ${REGIONS[region].label}${realmLabel ? ` (${realmLabel})` : ""}.`);
  }, {
    auth: (_data, user) => userOwnsAnyPC(user)
  });

  registerGMHandler("finishContractHaggle", async ({ messageId, newReward }) => {
    const msg = game.messages.get(messageId);
    const inVedmak = msg?.flags?.vedmak?.contract;
    const inMap = msg?.flags?.["vedmak-map"]?.contract;
    const c = inVedmak ?? inMap;
    if (!c || inVedmak?.haggled || inMap?.haggled) return;
    const baseCrowns = parseRewardCrowns(c.reward);
    let safeReward = String(newReward ?? c.reward ?? "").slice(0, 80);
    if (baseCrowns > 0) {
      const nextCrowns = parseRewardCrowns(safeReward);
      if (nextCrowns > Math.round(baseCrowns * 1.5) || nextCrowns < baseCrowns) {
        safeReward = String(c.reward ?? "").slice(0, 80);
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
  }, {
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

  registerChatAction("haggleContract", async message => {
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
      subtitle: `Торг за заказ «${c.name}» (${c.client || "наниматель"}: ${dc})`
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
  });
}
