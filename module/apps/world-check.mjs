// Проверка мира перед игрой (PLAN 4.248 + расширение): порванные связи королевства, владений, лавок и мировых настроек —
// отряд, постройка, управляющий, командир, караван, осада, владение (владельцы / банковский счёт), лавка (фракция / заказы),
// заказы Доски (чудовище / расследование / фракция), владельцы счетов банка, слухи фракций и участники расследований.
// Починка ничего не удаляет из актёров: битые ссылки обнуляются, удалённые участники/владельцы убираются из списков,
// постройка без поселения уходит образцом в «Каталог построек», кривое число склада — 0.

import { realmConfirm } from "./realm-dialog.mjs";
import { RESOURCE_ICONS, WEALTH } from "../config/settlement-core.mjs";
import { resourceInfo } from "../config/resources.mjs";
import { setWorldSetting } from "../core/sockets.mjs";

const SYS = "vedmak";
const CATALOG_FOLDER = "Каталог построек";
const DEFAULT_FACTION_IDS = [
  "temeria", "redania", "nilfgaard", "novigrad", "skellige",
  "toussaint", "mahakam", "scoiatael", "lodge", "eternalFire"
];

const SETTING_ACTORS = {
  contracts: {
    id: "__setting:contracts",
    name: "Доска заказов",
    img: "icons/sundries/documents/document-sealed-brown-red.webp",
    isSetting: true
  },
  bankLedger: {
    id: "__setting:bankLedger",
    name: "Континентальный банк",
    img: "icons/sundries/documents/document-gold.webp",
    isSetting: true
  },
  diplomatRumors: {
    id: "__setting:diplomatRumors",
    name: "Слухи фракций",
    img: "icons/environment/people/group.webp",
    isSetting: true
  },
  mysteries: {
    id: "__setting:mysteries",
    name: "Расследования",
    img: "icons/skills/trades/academics-study-reading-book.webp",
    isSetting: true
  },
  relationMaps: {
    id: "__setting:relationMaps",
    name: "Карты отношений",
    img: "icons/environment/people/group.webp",
    isSetting: true
  },
  biomeSceneMap: {
    id: "__setting:biomeSceneMap",
    name: "Сцены засад по биомам",
    img: "icons/environment/wilderness/terrain-forest-gray.webp",
    isSetting: true
  },
  encounterPresets: {
    id: "__setting:encounterPresets",
    name: "Пресеты столкновений",
    img: "icons/skills/melee/weapons-crossed-swords-yellow.webp",
    isSetting: true
  },
  gmScreenPins: {
    id: "__setting:gmScreenPins",
    name: "Закрепы Экрана ГМ",
    img: "icons/sundries/books/book-embossed-bound-brown.webp",
    isSetting: true
  }
};

function safeSetting(key, fallback) {
  try {
    return game.settings.get(SYS, key) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Живой актёр по UUID или ID нужного типа, иначе null (битый UUID — тоже null). */
function alive(ref, type) {
  if (!ref) return null;
  const raw = String(ref).trim();
  if (!raw) return null;
  let doc = null;
  try {
    doc = raw.includes(".") ? fromUuidSync(raw) : (game.actors?.get(raw) ?? fromUuidSync(raw));
  } catch { return null; }
  if (!doc || doc.documentName !== "Actor") return null;
  const types = [type].flat().filter(Boolean);
  return !types.length || types.includes(doc.type) ? doc : null;
}

/** Существует ли закреплённый документ (документ мира или запись компендиума). */
function alivePinRef(uuid) {
  const raw = String(uuid ?? "").trim();
  if (!raw) return false;
  if (raw.startsWith("Compendium.")) {
    const parts = raw.split(".");
    if (parts.length < 4) return false;
    const pack = game.packs?.get(`${parts[1]}.${parts[2]}`);
    if (!pack) return false;
    const docId = parts.length >= 5 ? parts[4] : parts[3];
    if (pack.index?.size > 0) return pack.index.has(docId);
    return true;
  }
  try { return Boolean(fromUuidSync(raw)); } catch { return false; }
}

/** Существует ли ссылка на чудовище (актёр мира или запись компендиума). */
function aliveMonsterRef(uuid) {
  if (!uuid) return true;
  const raw = String(uuid).trim();
  if (!raw) return true;
  const m = raw.match(/^Compendium\.([^.]+\.[^.]+)\.(\w+)\.([^.]+)$/);
  if (m) {
    const pack = game.packs?.get(m[1]);
    if (!pack) return false;
    // Если индекс компендиума ещё не загружен, не даём ложных срабатываний на существующий пакет
    if (pack.index?.size > 0) return pack.index.has(m[3]);
    return true;
  }
  return !!alive(raw, ["monster", "character"]);
}

/** Активный набор ID фракций мира (синхронно, с учётом канонических фракций по умолчанию). */
function activeFactionIds() {
  const fromApi = game.vedmak?.contracts?.factions?.();
  if (Array.isArray(fromApi)) return new Set(fromApi.map(f => f?.id).filter(Boolean));
  const saved = safeSetting("factions", null);
  if (saved?.seeded || (Array.isArray(saved?.list) && saved.list.length)) {
    return new Set((saved.list ?? []).map(f => f?.id).filter(Boolean));
  }
  return new Set(DEFAULT_FACTION_IDS);
}

/**
 * Неполадки мира: { actor, text, fix?, settingKey?, catalog? }
 * - Для актёров `fix` — объект обновления `actor.update(fix)`.
 * - Для мировых настроек `settingKey` задан, `actor` — синтетический дескриптор для списка,
 *   а `fix(currentSettingValue)` возвращает очищенное значение настройки.
 * - Без `fix` — только показать.
 */
export function scanWorld() {
  const found = [];
  const add = (actor, text, fix = null, extra = {}) => found.push({ actor, text, fix, ...extra });
  const addSetting = (settingKey, text, fix) => found.push({
    actor: SETTING_ACTORS[settingKey] ?? { id: `__setting:${settingKey}`, name: settingKey, img: "icons/sundries/books/book-embossed-bound-brown.webp", isSetting: true },
    settingKey,
    text,
    fix
  });

  const factionIds = activeFactionIds();
  const bankRaw = safeSetting("bankLedger", { accounts: [], issuedChecks: {} });
  const bankAccounts = Array.isArray(bankRaw?.accounts) ? bankRaw.accounts : [];
  const bankAccountIds = new Set(bankAccounts.map(a => a?.id).filter(Boolean));
  const mysteriesRaw = safeSetting("mysteries", { list: [] });
  const mysteryList = Array.isArray(mysteriesRaw?.list) ? mysteriesRaw.list : [];
  const mysteryIds = new Set(mysteryList.map(m => m?.id).filter(Boolean));

  for (const a of game.actors) {
    const s = a.system;
    if (a.type === "unit") {
      if (s.settlement && !alive(s.settlement, "settlement")) add(a, "отряд приписан к удалённому поселению — станет без поселения", { "system.settlement": "" });
      if (s.besieging && !alive(s.besieging, "settlement")) add(a, "осаждает удалённое поселение — осада снимется", { "system.besieging": "" });
      if (s.commander && !alive(s.commander, "character")) add(a, "командир удалён — отряд без командира", { "system.commander": "" });
    }
    if (a.type === "building") {
      if (s.settlement && !alive(s.settlement, "settlement")) add(a, "постройка удалённого поселения — уйдёт образцом в «Каталог построек»", { "system.settlement": "" }, { catalog: true });
      if (s.manager && !alive(s.manager, ["character", "monster"])) add(a, "управляющий удалён — постройка без управляющего", { "system.manager": "" });
      // Пустые строки ступеней (PLAN 4.256): плюсики чертежа добавляли строку, а редактор её не показывал — накликанные
      // строки без ресурса правилами не считаются, только мешают в чертеже
      const levels = foundry.utils.deepClone(a._source.system.levels ?? []);
      let blank = 0;
      for (const lv of levels) for (const list of ["cost", "consume", "produce", "upkeep"]) {
        const rows = lv[list] ?? [];
        const kept = rows.filter(r => String(r.resource ?? "").trim());
        blank += rows.length - kept.length;
        lv[list] = kept;
      }
      if (blank) add(a, `пустых строк в ступенях: ${blank} (без ресурса) — уберутся`, { "system.levels": levels });
    }
    if (a.type === "settlement") {
      const routes = s.routes.filter(r => alive(r.to, "settlement") && r.to !== a.uuid);
      if (routes.length !== s.routes.length) add(a, `караванов в удалённое поселение: ${s.routes.length - routes.length} — отменятся`, { "system.routes": routes });
      const units = s.siege.units.filter(u => alive(u, "unit"));
      if (units.length !== s.siege.units.length) add(a, `в осаде удалённых отрядов: ${s.siege.units.length - units.length} — уберутся`,
        { "system.siege": { units, weeks: units.length ? s.siege.weeks : 0 } });
      const stock = s.toObject().stock ?? {};
      const bad = Object.entries(stock).filter(([k, v]) => !k.trim() || !Number.isFinite(Number(v)) || Number(v) < 0);
      if (bad.length) {
        const fixed = Object.fromEntries(Object.entries(stock).filter(([k]) => k.trim()).map(([k, v]) => [k, Math.max(0, Number(v) || 0)]));
        add(a, `на складе кривые числа: ${bad.map(([k, v]) => `${k || "без названия"} ${v}`).join(", ")} — станут 0`, { "system.==stock": fixed });
      }
      const plain = Object.keys(stock).filter(k => k.trim() && k !== WEALTH && !resourceInfo(k)?.img && !RESOURCE_ICONS[k]);
      if (plain.length) add(a, `ресурсы без значка: ${plain.join(", ")} — значок ставится в библиотеке ресурсов`);
    }
    if (a.type === "estate") {
      const owners = Array.isArray(s.owners) ? s.owners : [];
      const keptOwners = owners.filter(ref => alive(ref, "character"));
      if (keptOwners.length !== owners.length) {
        add(a, `удалённых владельцев владения: ${owners.length - keptOwners.length} — уберутся из списка`, { "system.owners": keptOwners });
      }
      const bankAccId = String(s.upkeep?.bankAccountId ?? "").trim();
      if (bankAccId && !bankAccountIds.has(bankAccId)) {
        add(a, "привязан удалённый банковский счёт содержания — привязка снимется", { "system.upkeep.bankAccountId": "" });
      }
    }
    if (a.type === "loot") {
      const facId = String(s.factionId ?? "").trim();
      if (facId && !factionIds.has(facId)) {
        add(a, `лавка привязана к отсутствующей фракции «${facId}» — привязка снимется`, { "system.factionId": "" });
      }
      const settId = String(s.settlementId ?? "").trim();
      if (settId && !alive(settId, "settlement")) {
        add(a, "лавка привязана к удалённому поселению — привязка снимется", { "system.settlementId": "" });
      }
      const rawOrders = foundry.utils.deepClone(a._source?.system?.orders ?? s.orders ?? []);
      if (rawOrders.length) {
        const keptOrders = rawOrders.filter(o => {
          const ref = o?.heroUuid || o?.customerUuid || o?.actorId;
          return !ref || !!alive(ref);
        });
        if (keptOrders.length !== rawOrders.length) {
          add(a, `зависших заказов с удалённым заказчиком: ${rawOrders.length - keptOrders.length} — уберутся`, { "system.orders": keptOrders });
        }
      }
    }
    // Проверка битых контейнеров инвентаря (`system.inside` ссылается на удалённый контейнер)
    if (a.type === "character" || a.type === "monster") {
      const itemIds = new Set(a.items.map(i => i.id));
      const orphans = a.items.filter(i => i.system?.inside && !itemIds.has(i.system.inside));
      if (orphans.length) {
        add(a, `вещей с битой ссылкой на удалённый контейнер: ${orphans.length} — выйдут в общий инвентарь`, {
          _orphanItems: orphans.map(i => ({ _id: i.id, "system.inside": "" }))
        });
      }
    }
  }

  // Настройки мира: Доска заказов (`contracts`)
  const contractsRaw = safeSetting("contracts", { list: [] });
  for (const c of Array.isArray(contractsRaw?.list) ? contractsRaw.list : []) {
    if (!c) continue;
    const badMonster = Boolean(c.monsterUuid && !aliveMonsterRef(c.monsterUuid));
    const badMystery = Boolean(c.mysteryId && !mysteryIds.has(c.mysteryId));
    const badFaction = Boolean(c.factionId && !factionIds.has(c.factionId));
    if (!badMonster && !badMystery && !badFaction) continue;
    const parts = [
      badMonster ? "удалённое чудовище" : "",
      badMystery ? "удалённое расследование" : "",
      badFaction ? `отсутствующая фракция «${c.factionId}»` : ""
    ].filter(Boolean);
    const cid = c.id;
    addSetting("contracts", `заказ «${c.title || cid}»: ${parts.join(", ")} — ссылки обнулятся`, cur => {
      const list = Array.isArray(cur?.list) ? cur.list : [];
      const row = list.find(x => x?.id === cid);
      if (!row) return undefined;
      if (badMonster) row.monsterUuid = "";
      if (badMystery) row.mysteryId = "";
      if (badFaction) row.factionId = "";
      return { ...cur, list };
    });
  }

  // Настройки мира: Континентальный банк (`bankLedger`)
  for (const acc of bankAccounts) {
    if (!acc) continue;
    const rawOwners = Array.isArray(acc.owners) ? acc.owners : (Array.isArray(acc.ownerIds) ? acc.ownerIds : []);
    const kept = rawOwners.filter(id => alive(id));
    if (kept.length === rawOwners.length) continue;
    const accId = acc.id;
    addSetting("bankLedger", `счёт «${acc.number || accId}»: удалённых владельцев ${rawOwners.length - kept.length} — уберутся`, cur => {
      const accounts = Array.isArray(cur?.accounts) ? cur.accounts : [];
      const row = accounts.find(x => x?.id === accId);
      if (!row) return undefined;
      const curOwners = Array.isArray(row.owners) ? row.owners : (Array.isArray(row.ownerIds) ? row.ownerIds : []);
      row.owners = curOwners.filter(id => alive(id));
      if ("ownerIds" in row) delete row.ownerIds;
      return { accounts, issuedChecks: cur?.issuedChecks ?? {} };
    });
  }

  // Настройки мира: Очередь слухов фракций (`diplomatRumors`)
  const rumorsRaw = safeSetting("diplomatRumors", { list: [] });
  const rumorList = Array.isArray(rumorsRaw?.list) ? rumorsRaw.list : [];
  const deadRumors = rumorList.filter(r => r?.actorUuid && !alive(r.actorUuid));
  if (deadRumors.length) {
    addSetting("diplomatRumors", `записей в очереди слухов с удалённым персонажем: ${deadRumors.length} — уберутся`, cur => {
      const list = Array.isArray(cur?.list) ? cur.list : [];
      return { list: list.filter(r => !r?.actorUuid || !!alive(r.actorUuid)) };
    });
  }

  // Настройки мира: Расследования (`mysteries`) — участники, битый contractId и удалённые актёры подозреваемых
  const contractIds = new Set((Array.isArray(contractsRaw?.list) ? contractsRaw.list : []).map(c => c?.id).filter(Boolean));
  for (const m of mysteryList) {
    if (!m) continue;
    const parts = Array.isArray(m.participants) ? m.participants : [];
    const kept = parts.filter(u => alive(u));
    const badContract = Boolean(m.contractId && !contractIds.has(m.contractId));
    const badSuspects = (Array.isArray(m.suspects) ? m.suspects : []).filter(s => s?.actorUuid && !alive(s.actorUuid)).length;
    if (kept.length === parts.length && !badContract && !badSuspects) continue;
    const mid = m.id;
    const reasons = [
      kept.length !== parts.length ? `удалённых участников ${parts.length - kept.length}` : "",
      badContract ? "удалённый заказ" : "",
      badSuspects ? `битых подозреваемых ${badSuspects}` : ""
    ].filter(Boolean).join(", ");
    addSetting("mysteries", `тайна «${m.goal || mid}»: ${reasons} — очистятся`, cur => {
      const list = Array.isArray(cur?.list) ? cur.list : [];
      const row = list.find(x => x?.id === mid);
      if (!row) return undefined;
      row.participants = (Array.isArray(row.participants) ? row.participants : []).filter(u => alive(u));
      if (badContract) row.contractId = "";
      if (badSuspects && Array.isArray(row.suspects)) {
        for (const s of row.suspects) if (s?.actorUuid && !alive(s.actorUuid)) s.actorUuid = "";
      }
      return { list };
    });
  }

  // Настройки мира: Карты отношений (`relationMaps`) — битые uuid на узлах
  const relRaw = safeSetting("relationMaps", null);
  const relMaps = Array.isArray(relRaw?.maps) ? relRaw.maps : [];
  for (const rm of relMaps) {
    const deadNodes = (rm?.nodes ?? []).filter(n => n?.uuid && !alive(n.uuid));
    if (!deadNodes.length) continue;
    const rmId = rm.id;
    addSetting("relationMaps", `карта связей «${rm.name || rmId}»: удалённых актёров на узлах (${deadNodes.length}) — ссылки обнулятся`, cur => {
      const maps = Array.isArray(cur?.maps) ? cur.maps : [];
      const row = maps.find(x => x?.id === rmId);
      if (!row) return undefined;
      for (const n of row.nodes ?? []) if (n?.uuid && !alive(n.uuid)) n.uuid = "";
      return { ...cur, maps };
    });
  }

  // Настройки мира: Карта сцен засад по биомам (`biomeSceneMap`) — удалённые сцены
  const biomeMap = safeSetting("biomeSceneMap", {});
  const deadBiomes = Object.entries(biomeMap ?? {}).filter(([, sid]) => sid && !game.scenes?.get(sid));
  if (deadBiomes.length) {
    addSetting("biomeSceneMap", `привязок биомов к удалённым сценам: ${deadBiomes.length} — очистятся`, cur => {
      const next = { ...(cur ?? {}) };
      for (const [k, sid] of Object.entries(next)) if (sid && !game.scenes?.get(sid)) delete next[k];
      return next;
    });
  }

  // Настройки мира: Пресеты столкновений (`encounterPresets`) — удалённые мировые актёры
  const encRaw = safeSetting("encounterPresets", { list: [] });
  for (const pre of Array.isArray(encRaw?.list) ? encRaw.list : []) {
    const items = Array.isArray(pre?.items) ? pre.items : [];
    const deadCnt = items.filter(it => it?.uuid && !aliveMonsterRef(it.uuid)).length;
    if (!deadCnt) continue;
    const pid = pre.id;
    addSetting("encounterPresets", `пресет «${pre.name || pid}»: отсутствующих существ ${deadCnt} — уберутся`, cur => {
      const list = Array.isArray(cur?.list) ? cur.list : [];
      const row = list.find(x => x?.id === pid);
      if (!row) return undefined;
      row.items = (row.items ?? []).filter(it => !it?.uuid || aliveMonsterRef(it.uuid));
      return { list };
    });
  }

  // Настройки мира: Закрепы Экрана ГМ (`gmScreenPins`) — удалённые документы
  const pinsRaw = safeSetting("gmScreenPins", { list: [] });
  const deadPins = (pinsRaw?.list ?? []).filter(p => !alivePinRef(p?.uuid));
  if (deadPins.length) {
    addSetting("gmScreenPins", `удалённых закрепов на Экране ГМ: ${deadPins.length} — уберутся`, cur => ({
      list: (cur?.list ?? []).filter(p => alivePinRef(p?.uuid))
    }));
  }

  // Сцены: волны подкреплений с удалёнными токенами или пресетами столкновений
  const encPresetIds = new Set(
    (Array.isArray(encRaw?.list) ? encRaw.list : (Array.isArray(encRaw) ? encRaw : []))
      .map(p => p?.id).filter(Boolean)
  );
  for (const sc of game.scenes ?? []) {
    const waves = sc.getFlag(SYS, "waves");
    if (!Array.isArray(waves) || !waves.length) continue;
    let missingTokens = 0;
    let missingPresets = 0;
    for (const w of waves) {
      if (!w) continue;
      if (w.mode === "tokens") {
        for (const tid of Array.isArray(w.tokenIds) ? w.tokenIds : []) {
          if (tid && !sc.tokens?.has(tid)) missingTokens++;
        }
      } else if (w.mode === "preset") {
        if (!w.presetId || !encPresetIds.has(w.presetId)) missingPresets++;
      }
    }
    if (missingTokens || missingPresets) {
      const reasons = [
        missingTokens ? `удалённых токенов: ${missingTokens}` : "",
        missingPresets ? `отсутствующих пресетов: ${missingPresets}` : ""
      ].filter(Boolean).join(", ");
      add({ id: sc.id, name: `Сцена: ${sc.name}`, img: sc.thumb || "icons/environment/wilderness/terrain-forest-gray.webp" }, `волны подкреплений ссылаются на несуществующие цели (${reasons}) — проверьте Мастерскую сцен`);
    }
  }

  return found;
}

/** Починить найденное (ведущий). */
export async function repairWorld(found = scanWorld()) {
  if (!game.user.isGM) return 0;
  let n = 0;
  let catalog = null;
  for (const p of found.filter(p => p.fix)) {
    if (p.settingKey && typeof p.fix === "function") {
      const cur = foundry.utils.deepClone(safeSetting(p.settingKey, {}));
      const next = p.fix(cur);
      if (next !== undefined) {
        await setWorldSetting(p.settingKey, next);
        n++;
      }
      continue;
    }
    if (Array.isArray(p.fix._orphanItems)) {
      await p.actor.updateEmbeddedDocuments("Item", p.fix._orphanItems);
      n++;
      continue;
    }
    const update = { ...p.fix };
    if (p.catalog) {
      catalog ??= game.folders.find(f => f.type === "Actor" && f.name === CATALOG_FOLDER)
        ?? await Folder.create({ name: CATALOG_FOLDER, type: "Actor", color: "#5c4a32" });
      update.folder = catalog.id;
    }
    await p.actor.update(update);
    n++;
  }
  return n;
}

/** Совет правителя → «Проверить мир»: список и «Починить». */
export async function askWorldCheck() {
  if (!game.user.isGM) return null;
  const found = scanWorld();
  if (!found.length) { ui.notifications.info("Проверка мира: всё в порядке — связи королевства целы."); return 0; }
  const fixable = found.filter(p => p.fix).length;
  const rows = found.map(p => ({ name: p.actor.name, img: p.actor.img, text: p.text, fix: !!p.fix }));
  const ok = await realmConfirm("world-check", {
    title: "Проверка мира", template: "world-check", data: { rows, fixable },
    head: { icon: "fa-solid fa-stethoscope", name: "Проверка мира", sub: [`неполадок ${found.length}`, fixable ? `починить можно ${fixable}` : "только показать"] },
    yesLabel: fixable ? `Починить (${fixable})` : "Понятно", noLabel: "Закрыть"
  });
  if (!ok || !fixable) return 0;
  const n = await repairWorld(found);
  ui.notifications.info(`Проверка мира: починено ${n}.`);
  return n;
}

/** При загрузке — ведущему предупреждение, если есть что чинить (настройка «Проверять мир при загрузке»). */
export function registerWorldCheck() {
  game.settings.register(SYS, "worldCheckOnLoad", {
    name: "Королевство: проверять мир при загрузке",
    hint: "Ведущему — предупреждение, если отряды, постройки, караваны или осада ссылаются на удалённых актёров. Починка — Совет правителя → «Проверить мир».",
    scope: "client", config: true, type: Boolean, default: true
  });
  Hooks.once("ready", () => {
    if (!game.user.isGM || game.users.activeGM !== game.user || !game.settings.get(SYS, "worldCheckOnLoad")) return;
    // После переноса построек и прочих задач загрузки
    setTimeout(() => {
      const n = scanWorld().filter(p => p.fix).length;
      if (n) ui.notifications.warn(`Проверка мира: неполадок в королевстве — ${n}. Совет правителя → «Проверить мир».`);
    }, 3000);
  });
}
