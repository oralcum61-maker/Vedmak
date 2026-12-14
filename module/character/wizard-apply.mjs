// Мастер создания: перенос итога на персонажа — параметры, навыки, жизненный путь, раса, профессия, магия,
// снаряжение и покупки (вынесено из wizard.mjs). Окно мастера передаёт себя: applyCharacter(wizard, lp).

import { STATS } from "../config/stats.mjs";
import { SKILLS } from "../config/skills.mjs";
import { CURRENCY_KEYS } from "../config/money.mjs";
import { HOMELANDS, nativeLanguageName } from "../config/character.mjs";
import { writeLifepath } from "./lifepath.mjs";
import { chooseDetailSkills, removeRaceExtras } from "./race.mjs";
import { itemsForLabel } from "./item-lookup.mjs";
import { STACKABLE_TYPES } from "./wizard-shop.mjs";
import { ctEnabled } from "../config/combat-techniques.mjs";
import { loadSchoolTechniqueData } from "../combat/combat-techniques.mjs";
import { ALLOW_IP_UPDATE } from "../documents/actor.mjs";

const STAT_KEYS = Object.keys(STATS);

/** Есть ли у персонажа уже накопленные О.У, деньги, репутация, розыск, фракции, токсичность или адреналин. */
export function hasExistingProgress(actor) {
  const sys = actor?.system;
  if (!sys) return false;
  const ip = sys.improvementPoints ?? {};
  if ((Number(ip.value) || 0) > 0 || (Number(ip.total) || 0) > 0) return true;
  if (Object.values(sys.money ?? {}).some(v => (Number(v) || 0) > 0)) return true;
  if ((Number(sys.reputation?.value) || 0) !== 0 || String(sys.reputation?.fame ?? "").trim()) return true;
  if (Object.values(sys.wanted ?? {}).some(r => (Number(r?.heat) || 0) > 0 || (r?.evidence?.length ?? 0) > 0)) return true;
  if (Object.values(sys.factionStandings ?? {}).some(f => (Number(f?.standing) || 0) !== 0 || (Number(f?.standing100) || 0) !== 0)) return true;
  if ((Number(sys.toxicity?.value) || 0) > 0 || (Number(sys.adrenaline?.value) || 0) > 0) return true;
  return false;
}

/** Короткая сводка текущего прогресса персонажа для чекбокса «Сохранить текущие ОУ, деньги и репутацию». */
export function existingProgressSummary(actor) {
  const sys = actor?.system;
  if (!sys) return "";
  const bits = [];
  const ipVal = Number(sys.improvementPoints?.value) || 0;
  const ipTot = Number(sys.improvementPoints?.total) || 0;
  if (ipVal > 0 || ipTot > 0) bits.push(`О.У ${ipVal}/${ipTot}`);
  const crowns = Number(sys.money?.crowns) || 0;
  const otherCoins = Object.entries(sys.money ?? {}).some(([k, v]) => k !== "crowns" && (Number(v) || 0) > 0);
  if (crowns > 0 || otherCoins) bits.push(`${crowns} кр.${otherCoins ? " + др. валюты" : ""}`);
  const rep = Number(sys.reputation?.value) || 0;
  if (rep !== 0) bits.push(`репутация ${rep}`);
  if (Object.values(sys.wanted ?? {}).some(r => (Number(r?.heat) || 0) > 0)) bits.push("розыск");
  if (Object.values(sys.factionStandings ?? {}).some(f => (Number(f?.standing) || 0) !== 0 || (Number(f?.standing100) || 0) !== 0)) bits.push("фракции");
  return bits.join(" · ");
}

/**
 * Что мастер заменит у уже заполненного персонажа — словами и с нынешними значениями, чтобы повторный
 * мастер не обнулял кроны и О.У молча.
 */
export function replaceWarning(actor, { preserveProgress = false } = {}) {
  const sys = actor.system;
  const esc = foundry.utils.escapeHTML;
  const lines = [`параметры, навыки, раса и профессия${sys.lifepath ? ", жизненный путь в «Дневнике»" : ""}`];
  if (preserveProgress) {
    lines.push("О.У, кошелёк (все валюты), репутация, розыск, фракции, токсичность и адреналин — <b>сохранятся</b>");
  } else {
    lines.push(`кроны (сейчас ${sys.money?.crowns ?? 0}) — на стартовый капитал и кроны жизненного пути`);
    const ip = sys.improvementPoints ?? {};
    lines.push(`О.У обнулятся: сейчас ${ip.value ?? 0}, всего получено ${ip.total ?? 0}`);
    lines.push(`репутация (сейчас ${sys.reputation?.value ?? 0}) — на итог жизненного пути`);
    lines.push(`токсичность (сейчас ${sys.toxicity?.value ?? 0}) и адреналин обнулятся, зависимости — по жизненному пути`);
  }
  lines.push("постоянные бонусы ПЗ, Вын и Энергии, поправки эффекта «Жизненный путь»");
  const oldMagic = actor.itemTypes.spell?.filter(i => i.getFlag("vedmak", "wizardMagic")) ?? [];
  if (oldMagic.length) lines.push(`стартовая магия прежней профессии: ${oldMagic.map(i => esc(i.name)).join(", ")}`);
  // Магия без метки мастера (стартовая, добавленная до метки, или изученная позже) не удаляется: если среди неё есть
  // стартовая магия прежней профессии, её придётся убрать самим. Одноимённая магия новой профессии получит метку.
  if (actor.itemTypes.profession?.length) {
    const kept = actor.itemTypes.spell?.filter(i => !i.getFlag("vedmak", "wizardMagic")) ?? [];
    if (kept.length) {
      const names = kept.slice(0, 12).map(i => esc(i.name)).join(", ") + (kept.length > 12 ? ` и ещё ${kept.length - 12}` : "");
      lines.push(`магия без метки мастера останутся: ${names} (если это стартовая магия прежней профессии, уберите её сами; одноимённая магия новой профессии получит метку и уйдёт при следующем запуске мастера)`);
    }
  }
  return `<p>У персонажа «${esc(actor.name)}» мастер заменит:</p><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`
    + "<p>Остальные предметы останутся. Стартовое снаряжение, которое у персонажа уже есть (то же название и тип),"
    + " второй раз не добавится. Продолжить?</p>";
}

/** Биография, которую прежний мастер создания собирал из жизненного пути. */
export const GENERATED_BIO = /^<h3>(Семья|Школа и испытания)(<\/h3>| — )/;

export async function applyCharacter(wizard, lp, { clearBio = false, preserveProgress = null } = {}) {
  const { state: s, race, profession, kit, stats, skills, profKeys, magic, native } = wizard.applyData;
  const keepProgress = preserveProgress ?? !!s.preserveProgress;
  const actor = wizard.actor;
  const fx = lp.effects ?? { crowns: 0, reputation: 0, luck: 0, hpBonus: 0, staBonus: 0, vigorBonus: 0, feared: false,
    skills: {}, skillChoices: [], statMods: {}, skillMods: {}, definingBonus: 0, items: [], addictions: [], notes: [], school: "" };

  // Старые раса и профессия; клыки и эффекты черт прежней расы — вместе с ней
  const oldRace = actor.itemTypes.race[0];
  if (oldRace) await removeRaceExtras(actor, oldRace);
  // Стартовая магия прежнего мастера (помечена флагом) уходит вместе с профессией; изученное позже — остаётся
  const old = actor.items.filter(i => ["race", "profession"].includes(i.type)
    || (i.type === "spell" && i.getFlag("vedmak", "wizardMagic"))).map(i => i.id);
  if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
  const oldEffects = actor.effects.filter(e => e.getFlag("vedmak", "lifepath")).map(e => e.id);
  if (oldEffects.length) await actor.deleteEmbeddedDocuments("ActiveEffect", oldEffects);

  // Жизненный путь в биографию
  // У высшего вампира вместо стиля и ценностей — «Характер»: черта характера и что он ценит, ненавидит, как пьёт кровь
  const vampChar = lp.sections.find(x => x.title === "Характер")?.entries ?? [];
  const style = lp.sections.find(x => x.title === "Личный стиль")?.entries
    ?? (vampChar.length ? [{ text: "" }, vampChar[0]] : []);
  const values = lp.sections.find(x => x.title === "Ценности")?.entries
    ?? vampChar.slice(1).map(e => ({ text: `${e.label.toLowerCase()}: ${e.text}` }));
  const styleText = i => style[i]?.text ?? "";
  // Жизненный путь хранится бросками и показывается карточками в «Дневнике»; биография остаётся свободным текстом.
  const lifepath = s.lifepath && lp.sections.length
    ? writeLifepath({ rolls: s.rolls, witcher: race?.system.key === "witcher", age: s.age, region: s.lifepathRegion || s.origin || "north", race: race?.system.key ?? "",
      kind: s.lifepathKind || "", gender: s.gender, notes: s.notes })
    : "";

  const update = {
    name: s.name || actor.name,
    "system.details.age": String(s.age),
    "system.details.gender": s.gender,
    "system.details.homeland": HOMELANDS[s.homeland]?.label ?? "",
    "system.details.homelandKey": s.homeland,
    "system.details.origin": s.origin,
    "system.details.languageNative": nativeLanguageName(SKILLS[native]?.label),
    "system.details.personality": styleText(1),
    "system.details.appearance": [styleText(0), styleText(2), styleText(3)].filter(Boolean).join("; "),
    "system.details.values": values.map(v => v.text).filter(Boolean).join("; "),
    "system.details.school": fx.school || (race?.system.key === "witcher" ? (s.kitSchool || actor.system.details.school || "") : (s.schoolKit ? s.kitSchool : "")),
    "system.social.feared": !!fx.feared,
    "system.social.region": "",
    "system.bonus.hp": fx.hpBonus,
    "system.bonus.sta": fx.staBonus,
    "system.bonus.vigor": fx.vigorBonus
  };
  if (!keepProgress) {
    for (const ck of CURRENCY_KEYS) update[`system.money.${ck}`] = 0;
    update["system.money.crowns"] = (s.money?.total ?? 0) + fx.crowns - s.shop.reduce((sum, x) => sum + x.cost * x.qty, 0);
    update["system.reputation.value"] = fx.reputation;
    update["system.improvementPoints.value"] = 0;
    update["system.improvementPoints.total"] = 0;
    update["flags.vedmak.ipLog"] = _del;
    update["system.toxicity.value"] = 0;
    update["system.adrenaline.value"] = 0;
    update["system.addictions"] = fx.addictions.map(name => ({ name, days: 0 }));
  }
  update["system.lifepath"] = lifepath;
  if (clearBio) update["system.biography"] = "";
  for (const k of STAT_KEYS) {
    update[`system.stats.${k}.base`] = stats[k] + (k === "luck" ? fx.luck : 0);
  }
  for (const k of Object.keys(SKILLS)) {
    update[`system.skills.${k}.value`] = skills[k] ?? 0;
    update[`system.skills.${k}.profession`] = profKeys.includes(k);
  }
  await actor.update(update, !keepProgress ? { [ALLOW_IP_UPDATE]: true } : undefined);

  // Раса, профессия, магия, снаряжение
  const items = [];
  if (race) {
    const r = race.toObject();
    // Роль высшего вампира выпала в жизненном пути — сразу на расу (на листе её потом не сменить)
    if (fx.vampireRole && r.system.roles?.some(x => x.key === fx.vampireRole)) r.system.role = fx.vampireRole;
    items.push(r);
  }
  if (profession) {
    const p = profession.toObject();
    // Тайный агент: определяющий навык — навык Легенды как свой (тот же параметр и действие), Легенда — во флаге
    if (kit?.cover || kit?.variant) p.system.definingSkill = foundry.utils.deepClone(kit.definingSkill);
    if (kit?.cover) foundry.utils.setProperty(p, "flags.vedmak.cover", { name: kit.cover.name, key: kit.cover.system.key });
    // Выбор профессии по книге (PLAN 4.251): традиция ведьмы, предмет учёного
    if (kit?.variant) foundry.utils.setProperty(p, "flags.vedmak.variant", { key: kit.variant, name: kit.definingSkill.name });
    p.system.definingSkill.value = s.defining + fx.definingBonus;
    items.push(p);
  }
  const flagUpdates = [];
  for (const m of magic) {
    const doc = await fromUuid(m.uuid);
    if (!doc) continue;
    // Заклинание с таким именем уже есть (старая стартовая магия без флага мастера): не задваиваем, но метим, чтобы
    // следующий запуск мастера смог убрать его вместе со стартовой магией профессии
    const same = actor.items.find(i => i.type === "spell" && i.name === doc.name);
    if (same) {
      if (!same.getFlag("vedmak", "wizardMagic")) flagUpdates.push({ _id: same.id, "flags.vedmak.wizardMagic": true });
      continue;
    }
    // Флаг — чтобы повторный мастер мог убрать стартовую магию этой профессии
    const data = doc.toObject();
    foundry.utils.setProperty(data, "flags.vedmak.wizardMagic", true);
    items.push(data);
  }
  // Снаряжение, которое у персонажа уже есть (то же название и тип), повторный мастер не задваивает.
  // При preserveProgress стартовое снаряжение (расы, профессии, выбора и жизненного пути) не выдаётся повторно —
  // иначе можно было бы продавать экипировку и дюпать её пересборкой с сохранением кошелька.
  const topUps = new Map();
  if (!keepProgress) {
    const key = i => `${i.type}\u0000${i.name}`;
    const owned = new Map();
    for (const i of actor.items) owned.set(key(i), [...(owned.get(key(i)) ?? []), i]);
    const gearNames = [...(race?.system.grants ?? []), ...(kit?.gearFixed ?? []), ...s.gear, ...fx.items];
    for (const name of gearNames) {
      for (const data of await itemsForLabel(name)) {
        const have = owned.get(key(data));
        if (!have) { items.push(data); continue; }
        if (!STACKABLE_TYPES.includes(data.type)) continue;
        const want = Number(data.system.quantity) || 1;
        const had = have.reduce((sum, i) => sum + (Number(i.system.quantity) || 0), 0);
        // Новое число в первой из одноимённых стопок; повтор того же названия в списке не складывается, берётся большее
        const total = Math.max(topUps.get(have[0].id) ?? 0, want - had + (Number(have[0].system.quantity) || 0));
        if (want > had) topUps.set(have[0].id, total);
      }
    }
  }
  // Покупки в лавке мастера: исчисляемое — стопкой, оружие и броня — по штуке.
  // При preserveProgress кошелёк не списывается — бесплатной выдачи покупок из лавки нет.
  if (!keepProgress) {
    for (const buy of s.shop ?? []) {
      const doc = await fromUuid(buy.uuid);
      if (!doc) continue;
      const data = doc.toObject();
      if (STACKABLE_TYPES.includes(data.type)) {
        data.system.quantity = (Number(data.system.quantity) || 1) * buy.qty;
        items.push(data);
      } else {
        for (let n = 0; n < buy.qty; n++) items.push(foundry.utils.deepClone(data));
      }
    }
  }
  for (const data of items) delete data._id;
  // Хоумрул «Боевые приёмы»: ведьмак получает стартовый школьный приём эксперта своей школы
  const finalSchool = update["system.details.school"];
  if (ctEnabled() && finalSchool) {
    const schoolTech = await loadSchoolTechniqueData(finalSchool);
    if (schoolTech && !actor.items.some(i => i.type === "technique" && i.system.key === schoolTech.system.key)) {
      items.push(schoolTech);
    }
  }
  await actor.createEmbeddedDocuments("Item", items);
  const updates = [...flagUpdates, ...[...topUps].map(([_id, quantity]) => ({ _id, "system.quantity": quantity }))];
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);

  // Постоянные поправки жизненного пути — эффектом, чтобы их было видно
  const changes = [];
  for (const [k, v] of Object.entries(fx.statMods)) if (v) changes.push({ key: `system.stats.${k}.mod`, type: "add", value: v, phase: "initial" });
  for (const [k, v] of Object.entries(fx.skillMods)) if (v) changes.push({ key: `system.skills.${k}.mod`, type: "add", value: v, phase: "initial" });
  if (changes.length) {
    await actor.createEmbeddedDocuments("ActiveEffect", [{
      name: "Жизненный путь", img: "icons/sundries/scrolls/scroll-worn-tan.webp",
      system: { changes }, flags: { vedmak: { lifepath: true } }
    }]);
  }

  // Ресурсы — на максимум
  await actor.update({
    "system.hp.value": actor.system.hp.max,
    "system.sta.value": actor.system.sta.max,
    "system.luck.value": actor.system.luck.max,
    // Высший вампир (homebrew v3): на старте 10 ОК (не больше максимума) и стартовая Шкала Зверя жизненного пути
    ...(!keepProgress && actor.system.blood?.enabled ? { "system.blood.value": Math.min(10, actor.system.blood.max), "system.beast.value": Math.min(10, fx.beast ?? 0) } : {})
  });

  // «Внимание к деталям» гнома: три навыка Ремесла на выбор
  if (race?.system.key === "gnome") await chooseDetailSkills(actor, race);
}
