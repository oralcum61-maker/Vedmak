// Разовые правки данных мира (PLAN 4.67). Запускаются у ведущего при загрузке; каждая — один раз на мир
// (отметка в скрытой настройке мира), повторный запуск ничего не меняет.

import { SYSTEM_ID } from "./util.mjs";
import { canModifyWorldSettings, setWorldSetting } from "./core/sockets.mjs";
import { convertMigratedLoot } from "./character/storage.mjs";
import { syncNaturalWeapons } from "./character/true-form.mjs";
import { nativeLanguageName } from "./config/character.mjs";
import { containerPreset, containerUntouched } from "./config/containers.mjs";

/**
 * Энергия НИП из бестиария. Генератор брал её не из того поля, и маги с ведьмаками пришли с Энергией 0.
 * Компендиум исправлен; уже вынесенные в мир берут Энергию из своего источника в компендиуме — только если
 * у них самих 0, то есть ведущий её не задавал.
 */
async function bestiaryVigor() {
  const updates = [];
  for (const actor of game.actors) {
    if (actor.type !== "monster" || (actor._source.system?.vigor ?? 0) !== 0) continue;
    const source = actor._stats?.compendiumSource ?? actor.flags?.core?.sourceId;
    if (!source?.startsWith("Compendium.vedmak.bestiary.")) continue;
    const original = await fromUuid(source).catch(() => null);
    const vigor = original?._source?.system?.vigor ?? 0;
    if (vigor > 0) updates.push({ _id: actor.id, "system.vigor": vigor });
  }
  if (updates.length) {
    await Actor.updateDocuments(updates);
    ui.notifications.info(`Ведьмак: Энергия возвращена НИП из бестиария (${updates.length}).`);
  }
}

/**
 * Токены существ из бестиария можно вращать: генератор запрещал вращение. Снимается у прототипов НИП из
 * бестиария в мире и у их токенов на всех сценах; токены, где запрет ставил ведущий у своих актёров, не трогаются.
 */
async function bestiaryRotation() {
  const fromBestiary = a => (a?._stats?.compendiumSource ?? a?.flags?.core?.sourceId ?? "").startsWith("Compendium.vedmak.bestiary.");
  const actors = game.actors.filter(a => fromBestiary(a) && a.prototypeToken?.lockRotation)
    .map(a => ({ _id: a.id, "prototypeToken.lockRotation": false }));
  if (actors.length) await Actor.updateDocuments(actors);
  let tokens = 0;
  for (const scene of game.scenes) {
    const updates = scene.tokens.filter(t => t.lockRotation && fromBestiary(t.actor ?? game.actors.get(t.actorId)))
      .map(t => ({ _id: t.id, lockRotation: false }));
    if (updates.length) { await scene.updateEmbeddedDocuments("Token", updates); tokens += updates.length; }
  }
  if (actors.length || tokens) ui.notifications.info(`Ведьмак: токены существ из бестиария можно вращать (${actors.length} НИП, ${tokens} токенов на сценах).`);
}

/**
 * «Добыча» из TheWitcherTRPG (сундуки, повозки, лавки) была перенесена персонажами — своего хранилища не было
 * (PLAN 4.108). Теперь это хранилища: вещи на листе одним списком, игроки берут и покупают (PLAN 4.115).
 */
async function storagesFromMigratedLoot() {
  const n = await convertMigratedLoot();
  if (n) ui.notifications.info(`Ведьмак: перенесённая «добыча» стала хранилищами — сундуки, повозки, лавки (${n}).`);
}

/**
 * Высший вампир — третья редакция (PLAN 4.132): у вампиров мира раса лежит копией со старыми навыками (бросок без Воли,
 * СЛ второй редакции, прежние названия). Навыки и черты берутся из компендиума, уровни, роли и ОК — свои; когти — 4d6+3.
 */
async function vampireThirdEdition() {
  // Данные расы высшего вампира обновляются миграциями vampireHomebrewV3/V4 без разрушения ступеней critHealing;
  // здесь идемпотентно исправляем только старый урон когтей (5d6+3 → 4d6+3).
  let n = 0;
  for (const actor of game.actors) {
    const race = actor.items.find(i => i.type === "race" && i.system.key === "highVampire");
    if (!race) continue;
    const claws = actor.items.filter(i => i.type === "weapon" && i.name === "Когти высшего вампира" && i.system.damage === "5d6+3");
    if (claws.length) {
      await actor.updateEmbeddedDocuments("Item", claws.map(i => ({ _id: i.id, "system.damage": "4d6+3" })));
      n++;
    }
  }
  if (n) ui.notifications.info(`Ведьмак: когти высших вампиров переведены на третью редакцию (${n}).`);
}

/**
 * «Вампирская регенерация» стала одной на все степени критических ранений (правка автора 12.10, PLAN 4.218): у рас
 * на персонажах и в мире — вид «открывается раз» за 30 ОК; у кого была открыта хоть одна стадия — регенерация открыта.
 */
/** Текст «Вампирской регенерации» (PLAN 4.221) — тот же, что в компендиуме рас (tools/pack-overrides.mjs). */
const CRIT_HEALING_TEXT = "Залечивает критические ранения любой степени. Открывается один раз за 30 ОК — больше ничего докупать не нужно. В начале каждого хода заживает одно ранение, начиная с самого лёгкого: оно сразу стабилизируется и затягивается за 1 раунд (лёгкое), 2 (среднее), 3 (тяжёлое) или 4 (смертельное). Вне боя ранения заживают сразу. Ранения, полученные в Истинной форме, остаются и после выхода из неё и продолжают заживать; полученные до превращения в форму не переходят.";

async function vampireCritHealingOnce() {
  const fix = race => {
    const powers = race.system.toObject().powers ?? [];
    const p = powers.find(x => x.key === "critHealing");
    // Уже в формате «одна покупка» или более новом ступенчатом формате v3/v4 — не трогаем
    if (!p || p.kind === "once" || p.kind === "stages") return null;
    Object.assign(p, { kind: "once", max: 1, unlockCost: 30, levelCost: 0, stageCosts: [], value: p.value > 0 ? 1 : 0,
      description: CRIT_HEALING_TEXT });
    return { _id: race.id, "system.powers": powers };
  };
  let n = 0;
  for (const actor of game.actors) {
    const updates = actor.items.filter(i => i.type === "race").map(fix).filter(Boolean);
    if (updates.length) { await actor.updateEmbeddedDocuments("Item", updates); n += updates.length; }
  }
  const world = game.items.filter(i => i.type === "race").map(fix).filter(Boolean);
  if (world.length) { await Item.updateDocuments(world); n += world.length; }
  if (n) ui.notifications.info(`Ведьмак: «Вампирская регенерация» — одна на все ранения, 30 ОК (${n}).`);
}

/** Новый текст «Вампирской регенерации» у рас, уже переведённых на одну покупку (PLAN 4.221). */
async function vampireCritHealingText() {
  const fix = race => {
    const powers = race.system.toObject().powers ?? [];
    const p = powers.find(x => x.key === "critHealing");
    if (!p || p.kind !== "once" || p.description === CRIT_HEALING_TEXT) return null;
    p.description = CRIT_HEALING_TEXT;
    return { _id: race.id, "system.powers": powers };
  };
  for (const actor of game.actors) {
    const updates = actor.items.filter(i => i.type === "race").map(fix).filter(Boolean);
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  }
  const world = game.items.filter(i => i.type === "race").map(fix).filter(Boolean);
  if (world.length) await Item.updateDocuments(world);
}

/**
 * Высший вампир, homebrew v3 (PLAN 4.269): навыки, черты, описание и роли расы — из компендиума, свои уровни навыков
 * сохраняются; открытая «Вампирская регенерация» (одна покупка) — ступенями, сколько позволяет Превращение;
 * вампирские инвокации на персонажах — новые цены и тексты по названию; естественное оружие — по Превращению.
 */
async function vampireHomebrewV3() {
  const races = game.packs.get("vedmak.races");
  const entry = (await races?.getIndex({ fields: ["system.key"] }))?.find(e => e.system?.key === "highVampire");
  const source = entry ? (await races.getDocument(entry._id)).toObject() : null;
  if (!source) return;
  const byKey = new Map(source.system.powers.map(p => [p.key, p]));
  const magic = game.packs.get("vedmak.magic");
  const spells = new Map();
  for (const doc of (await magic?.getDocuments()) ?? []) if (doc.system.kind === "vampire") spells.set(doc.name, doc.toObject());
  const RENAMED = { "Довление": "Давление" };
  let n = 0;
  for (const actor of game.actors) {
    const race = actor.items.find(i => i.type === "race" && i.system.key === "highVampire");
    if (!race) continue;
    const oldSys = race.system.toObject();
    const old = oldSys.powers ?? [];
    const oldByKey = new Map(old.map(p => [p.key, p]));
    const form = oldByKey.get("trueForm")?.value ?? 0;
    const powers = source.system.powers.map(p => {
      const prev = oldByKey.get(p.key);
      const v = prev?.value;
      if (p.key !== "critHealing") return { ...p, value: v ?? p.value };
      // Идемпотентность: если регенерация уже ступенчатая (v3/v4), сохраняем её текущий уровень
      if (prev?.kind === "stages") return { ...p, value: v ?? p.value };
      // Была одна покупка на все ранения — ступени, доступные по Превращению (0, 3, 5, 7)
      const open = (v ?? 0) > 0 ? (p.stageNeeds ?? []).filter(need => form >= need).length : 0;
      return { ...p, value: open };
    });
    // Свои навыки, которых нет в новой редакции, не теряем
    for (const p of old) if (!byKey.has(p.key)) powers.push(p);
    const racePatch = {
      "system.powers": powers,
      "system.traits": source.system.traits,
      "system.description": source.system.description,
      "system.roles": source.system.roles,
      "system.mods": source.system.mods,
      "system.source": source.system.source
    };
    const raceChanged = JSON.stringify(oldSys.powers) !== JSON.stringify(powers)
      || JSON.stringify(oldSys.traits) !== JSON.stringify(source.system.traits)
      || oldSys.description !== source.system.description
      || JSON.stringify(oldSys.roles) !== JSON.stringify(source.system.roles)
      || JSON.stringify(oldSys.mods) !== JSON.stringify(source.system.mods)
      || oldSys.source !== source.system.source;
    if (raceChanged) await race.update(racePatch);
    const updates = [];
    for (const item of actor.items) {
      if (item.type !== "spell" || item.system.kind !== "vampire") continue;
      const fresh = spells.get(RENAMED[item.name] ?? item.name);
      if (!fresh) continue;
      if (item.name !== fresh.name || item.img !== fresh.img || JSON.stringify(item.system.toObject()) !== JSON.stringify(fresh.system)) {
        updates.push({ _id: item.id, name: fresh.name, img: fresh.img, system: fresh.system });
      }
    }
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
    await syncNaturalWeapons(actor);
    if (raceChanged || updates.length) n++;
  }
  if (n) ui.notifications.info(`Ведьмак: высшие вампиры мира переведены на новую редакцию (${n}) — свои уровни навыков сохранены.`);
}

/**
 * Высший вампир, homebrew v4 (PLAN 4.300): черты (сопротивление обычному огню, «Лунная пыль»), роли, описание и тексты
 * навыков расы — из компендиума, уровни навыков и ступени регенерации — свои; вампирские инвокации на персонажах (Ночь
 * шипов 5d6, Раб крови 1d6 раундов, Кипящая кровь…) — по названию. Число событий жизни по возрасту не меняется.
 */
async function vampireHomebrewV4() {
  // «Кипящая кровь» вампиров в компендиуме — «… (вампирская)», на старых листах — без пометки
  const vampKey = name => String(name ?? "").replace(/ \(вампирская\)$/, "");
  const races = game.packs.get("vedmak.races");
  const entry = (await races?.getIndex({ fields: ["system.key"] }))?.find(e => e.system?.key === "highVampire");
  const source = entry ? (await races.getDocument(entry._id)).toObject() : null;
  if (!source) return;
  const byKey = new Map(source.system.powers.map(p => [p.key, p]));
  const magic = game.packs.get("vedmak.magic");
  const spells = new Map();
  for (const doc of (await magic?.getDocuments()) ?? []) if (doc.system.kind === "vampire") spells.set(vampKey(doc.name), doc.toObject());
  let n = 0;
  for (const actor of game.actors) {
    const race = actor.items.find(i => i.type === "race" && i.system.key === "highVampire");
    if (!race) continue;
    const oldSys = race.system.toObject();
    const old = oldSys.powers ?? [];
    const oldVal = new Map(old.map(p => [p.key, p.value]));
    const powers = source.system.powers.map(p => ({ ...p, value: oldVal.get(p.key) ?? p.value }));
    for (const p of old) if (!byKey.has(p.key)) powers.push(p);
    const raceChanged = JSON.stringify(oldSys.powers) !== JSON.stringify(powers)
      || JSON.stringify(oldSys.traits) !== JSON.stringify(source.system.traits)
      || oldSys.description !== source.system.description
      || JSON.stringify(oldSys.roles) !== JSON.stringify(source.system.roles);
    if (raceChanged) {
      await race.update({ "system.powers": powers, "system.traits": source.system.traits, "system.description": source.system.description,
        "system.roles": source.system.roles });
    }
    const updates = [];
    for (const item of actor.items) {
      if (item.type !== "spell" || item.system.kind !== "vampire") continue;
      const fresh = spells.get(vampKey(item.name));
      if (fresh && JSON.stringify(item.system.toObject()) !== JSON.stringify(fresh.system)) {
        updates.push({ _id: item.id, system: fresh.system });
      }
    }
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
    if (raceChanged || updates.length) n++;
  }
  if (n) ui.notifications.info(`Ведьмак: высшие вампиры мира переведены на хоумрул v4 (${n}) — уровни навыков сохранены.`);
}

/**
 * Ошибки данных, найденные при проходе по текстам (PLAN 4.270): «Эльфский зефар» был посохом, а не луком; опечатки в
 * названиях компонентов; «Блод берберки» — дубль «Плода берберки». Чинит предметы мира и персонажей/существ.
 */
async function itemDataFixes() {
  const RENAME = { "Хвостовые перья васислиска": "Хвостовые перья василиска", "Крылья песчанного червя": "Крылья песчаного червя",
    "Блод берберки": "Плод берберки" };
  const fix = item => {
    const upd = {};
    if (item.type === "weapon" && item.name === "Эльфский зефар" && item.system.category === "staff") {
      upd["system.category"] = "bow";
      upd["system.skill"] = "archery";
    }
    if (RENAME[item.name]) upd.name = RENAME[item.name];
    if (item.name === "Блод берберки") upd.img = "systems/vedmak/assets/fan/components/c-berbercane.webp";
    return Object.keys(upd).length ? { _id: item.id, ...upd } : null;
  };
  let n = 0;
  const world = game.items.map(fix).filter(Boolean);
  if (world.length) { await Item.updateDocuments(world); n += world.length; }
  for (const actor of game.actors) {
    const upd = actor.items.map(fix).filter(Boolean);
    if (upd.length) { await actor.updateEmbeddedDocuments("Item", upd); n += upd.length; }
  }
  if (n) console.log(`vedmak | исправлены данные предметов: ${n}`);
}

/**
 * «Родной язык» с большой буквы (PLAN 4.311): мастер создания писал туда подпись навыка без «Язык: » — «всеобщий»,
 * «краснолюдский». Поднимает первую букву у персонажей мира; остальной текст поля не трогает.
 */
async function nativeLanguageCase() {
  const upd = game.actors.filter(a => a.type === "character").map(a => {
    const v = String(a.system.details?.languageNative ?? "");
    const fixed = nativeLanguageName(v);
    return v && fixed !== v ? { _id: a.id, "system.details.languageNative": fixed } : null;
  }).filter(Boolean);
  if (upd.length) {
    await Actor.updateDocuments(upd);
    console.log(`vedmak | родной язык с большой буквы: ${upd.length}`);
  }
}

/**
 * Ёмкости по описаниям (PLAN 4.332): «Мешок», «Наплечная сумка», «Деревянный сундук»… в мире и у персонажей получают
 * вместимость и предел размера из config/containers.mjs — только если раздел «Контейнер» у вещи не трогали руками.
 */
async function containerPresets() {
  const fix = item => {
    if (item.type !== "gear" || !containerUntouched(item.system?.container)) return null;
    const p = containerPreset(item);
    return p ? { _id: item.id, "system.container.mode": "on", "system.container.capacity": p.capacity, "system.container.maxSize": p.maxSize } : null;
  };
  let n = 0;
  const world = game.items.map(fix).filter(Boolean);
  if (world.length) { await Item.updateDocuments(world); n += world.length; }
  for (const actor of game.actors) {
    const upd = actor.items.map(fix).filter(Boolean);
    if (upd.length) { await actor.updateEmbeddedDocuments("Item", upd); n += upd.length; }
  }
  if (n) console.log(`vedmak | ёмкости по описаниям: ${n}`);
}

const MIGRATIONS = [{ key: "bestiaryVigor", run: bestiaryVigor }, { key: "bestiaryRotation", run: bestiaryRotation },
  { key: "storagesFromMigratedLoot", run: storagesFromMigratedLoot }, { key: "vampireThirdEdition", run: vampireThirdEdition },
  { key: "vampireCritHealingOnce", run: vampireCritHealingOnce },
  { key: "vampireCritHealingText", run: vampireCritHealingText },
  { key: "vampireHomebrewV3", run: vampireHomebrewV3 }, { key: "itemDataFixes", run: itemDataFixes },
  { key: "vampireHomebrewV4", run: vampireHomebrewV4 }, { key: "nativeLanguageCase", run: nativeLanguageCase },
  { key: "containerPresets", run: containerPresets }];

export async function runMigrations() {
  if (!canModifyWorldSettings() || game.users.activeGM?.id !== game.user.id) return;
  const done = new Set(game.settings.get(SYSTEM_ID, "migrationsDone") ?? []);
  for (const m of MIGRATIONS) {
    if (done.has(m.key)) continue;
    try {
      await m.run();
      done.add(m.key);
      await setWorldSetting("migrationsDone", [...done]);
    } catch (err) {
      console.error(`vedmak | правка данных «${m.key}»`, err);
    }
  }
  await applyTextEditsToWorld().catch(err => console.error("vedmak | правки текстов", err));
}

/**
 * Правки текстов (PLAN 4.270) в мире: у предметов персонажей, существ и мира поле, равное старому тексту целиком,
 * получает новый. Совпадение — по полю целиком, поэтому собственные правки игроков не задеваются. Идёт, когда
 * меняется набор правок (отпечаток — число и длина правок).
 */
async function applyTextEditsToWorld() {
  const buildSig = typeof globalThis.__VEDMAK_TEXT_EDITS_SIG__ === "string"
    ? globalThis.__VEDMAK_TEXT_EDITS_SIG__
    : "";
  if (buildSig && game.settings.get(SYSTEM_ID, "textEditsSignature") === buildSig) return;
  const base = `systems/${SYSTEM_ID}/data/text-edits/`;
  const route = p => (globalThis.foundry?.utils?.getRoute ? foundry.utils.getRoute(p) : p);
  const index = await fetch(route(`${base}index.json`)).then(r => (r.ok ? r.json() : null)).catch(() => null);
  if (!index?.files?.length) return;
  const map = new Map();
  let fetchFailed = false;
  for (const f of index.files) {
    const data = await fetch(route(base + f)).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (!data || !Array.isArray(data.edits)) {
      fetchFailed = true;
      console.warn(`vedmak | не удалось загрузить правки текстов «${f}» — повтор при следующей загрузке`);
      continue;
    }
    for (const e of data.edits) if (e?.from && e?.to) map.set(e.from.trim(), e.to);
  }
  if (fetchFailed) return;
  let hash = 2166136261;
  for (const [from, to] of map) {
    const s = `${from}\0${to}\n`;
    for (let i = 0; i < s.length; i++) {
      hash ^= s.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  const signature = `${map.size}:${(hash >>> 0).toString(36)}`;
  if (game.settings.get(SYSTEM_ID, "textEditsSignature") === signature) return;
  // Пройти данные предмета: вернуть {путь: новый текст} для совпавших полей
  const diff = (obj, prefix, out) => {
    for (const [k, v] of Object.entries(obj ?? {})) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (typeof v === "string") { const to = map.get(v.trim()); if (to !== undefined && to !== v) out[key] = to; }
      else if (Array.isArray(v)) { if (v.some(x => x && typeof x === "object") || v.some(x => typeof x === "string" && map.has(x.trim()))) out.__arrays.push(key); }
      else if (v && typeof v === "object") diff(v, key, out);
    }
    return out;
  };
  // Массивы (ветви способностей, черты) — целиком: в Foundry по индексу в массив не пишут
  const replaceDeep = v => {
    if (typeof v === "string") { const to = map.get(v.trim()); return to ?? v; }
    if (Array.isArray(v)) return v.map(replaceDeep);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replaceDeep(x)]));
    return v;
  };
  const updatesFor = item => {
    const src = item.toObject();
    const out = diff({ system: src.system }, "", { __arrays: [] });
    const update = {};
    for (const [k, v] of Object.entries(out)) if (k !== "__arrays") update[k] = v;
    for (const k of out.__arrays) {
      const before = foundry.utils.getProperty(src, k);
      const after = replaceDeep(before);
      if (JSON.stringify(after) !== JSON.stringify(before)) update[k] = after;
    }
    return Object.keys(update).length ? { _id: item.id, ...update } : null;
  };
  let n = 0;
  for (const actor of game.actors) {
    const updates = actor.items.map(updatesFor).filter(Boolean);
    if (updates.length) { await actor.updateEmbeddedDocuments("Item", updates); n += updates.length; }
  }
  const world = game.items.map(updatesFor).filter(Boolean);
  if (world.length) { await Item.updateDocuments(world); n += world.length; }
  await setWorldSetting("textEditsSignature", signature);
  if (n) ui.notifications.info(`Ведьмак: обновлены тексты у ${n} предметов мира (профессии, расы, магия).`);
}
