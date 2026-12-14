// Модуль #1 «Журнал медика» (Medic's Ledger: 21 болезнь, проклятие и недуг).
// Хранение: стандартный ActiveEffect на актёре (flags.vedmak.disease) — автоматические модификаторы статов/навыков,
// мгновенная очистка при излечении, видимость на токене, листе героя и в GmScreen.

import { SYSTEM_ID, esc, refuse, compareRu, partyActors } from "../util.mjs";
import { asGM, resolveActor, userOwnsAny, notifyUser, doneKey, findRecentMessage, verifiedCheckTotal } from "../core/sockets.mjs";
import { SKILLS } from "../config/skills.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import {
  DISEASES, DISEASE_LIST, DISEASE_CATEGORIES, DISEASE_VECTORS, diseaseDef, aggregateDiseaseFlags
} from "../config/diseases.mjs";

export { DISEASES, DISEASE_LIST, DISEASE_CATEGORIES, DISEASE_VECTORS, diseaseDef, aggregateDiseaseFlags };

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const CONSUMED_DISEASE_CHECKS = new Set();

function isDoctorHealingDefining(medic) {
  const ds = medic?.system?.profession?.system?.definingSkill;
  if (!ds) return false;
  return medic.system?.professionKey === "doctor" || /целительн|лечащ/i.test(ds.name ?? "");
}

function medicSkillBase(medic, skillKey) {
  if (skillKey === "healingHands") {
    if (isDoctorHealingDefining(medic)) {
      const ds = medic.system.profession.system.definingSkill;
      const statEff = medic.system?.stats?.[ds.stat]?.effective ?? 0;
      const actionMod = medic.system?.derived?.actionMod ?? 0;
      return Math.max(0, statEff + (Number(ds.value) || 0) + actionMod);
    }
    return medic?.system?.skills?.firstAid?.base ?? 0;
  }
  return medic?.system?.skills?.[skillKey]?.base ?? 0;
}

function medicSkillLabel(medic, skillKey) {
  if (skillKey === "healingHands") {
    if (isDoctorHealingDefining(medic)) {
      return medic.system.profession.system.definingSkill.name || "Целительные руки";
    }
    return `${SKILLS.firstAid?.label ?? "Первая помощь"} (Целительные руки)`;
  }
  return SKILLS[skillKey]?.label ?? skillKey;
}

function expectedMedicSkillTitles(medic, skillKey) {
  if (skillKey === "healingHands") {
    if (isDoctorHealingDefining(medic)) {
      const name = String(medic?.system?.profession?.system?.definingSkill?.name ?? "").trim();
      return name ? [name] : ["Целительные руки"];
    }
    return [SKILLS.firstAid?.label ?? "Первая помощь"];
  }
  const lbl = SKILLS[skillKey]?.label;
  return lbl ? [lbl] : [String(skillKey ?? "")];
}

function catalogSkillLabel(skillKey) {
  if (skillKey === "healingHands") return "Целительные руки";
  return SKILLS[skillKey]?.label ?? skillKey;
}

/**
 * Выполнить проверку медицинского навыка: для виртуального ключа `"healingHands"`
 * использует определяющий навык Медика (`rollDefining`) или фоллбэк на `"firstAid"`.
 */
export async function rollMedicSkill(medic, skillKey, opts = {}) {
  if (!medic) return null;
  if (skillKey === "healingHands") {
    if (isDoctorHealingDefining(medic) && typeof medic.rollDefining === "function") {
      return medic.rollDefining(opts);
    }
    return medic.rollSkill("firstAid", opts);
  }
  return medic.rollSkill(skillKey, opts);
}

/** Активные эффекты болезней на актёре (массив обогащённых записей). */
export function actorDiseases(actor) {
  if (!ccEnabled("medicsLedger") || !actor?.effects) return [];
  const hide = ccEnabled("medicsHideUndiagnosed") && !game.user?.isGM;
  const out = [];
  for (const ef of actor.effects) {
    const d = ef.flags?.vedmak?.disease;
    if (!d?.key) continue;
    const def = DISEASES[d.key];
    if (!def) continue;
    const diagnosed = Boolean(d.diagnosed) || !hide;
    out.push({
      effectId: ef.id,
      effect: ef,
      key: d.key,
      def,
      state: d,
      diagnosed: Boolean(d.diagnosed),
      hiddenFromPlayer: hide && !d.diagnosed,
      displayName: diagnosed ? def.name : "Неизвестный недуг",
      categoryLabel: DISEASE_CATEGORIES[def.category]?.label ?? def.category,
      vectorLabel: DISEASE_VECTORS[def.vector] ?? def.vector,
      progress: `${d.treatSuccesses ?? 0}/${def.cureTarget ?? 1}`,
      disabled: !!ef.disabled
    });
  }
  return out;
}

/** Проверить наличие у партии владения с «Хирургической медика» (+2 к Целительным рукам, Волна 3). */
export function partyHasInfirmary() {
  if (!ccEnabled("propertyHoldings")) return false;
  return (game.actors ?? []).some(a => a.type === "estate" && !!a.system?.derived?.hasInfirmary);
}

/**
 * Наложить болезнь на актёра (опционально с предварительным броском сопротивления Стойкость/Воля!).
 */
export async function infectActor(actor, diseaseKey, { rollSave = false, diagnosed = false, customNote = "" } = {}) {
  if (!game.user.isGM) return refuse("Накладывать болезни может только ведущий.");
  const def = diseaseDef(diseaseKey);
  if (!actor || !def) return null;

  const hideUndiagnosed = !diagnosed && ccEnabled("medicsHideUndiagnosed");
  if (rollSave) {
    const res = await actor.rollSkill(def.resistSkill, {
      dc: def.resistDc,
      subtitle: hideUndiagnosed
        ? `Сопротивление неизвестному недугу (СЛ ${def.resistDc})`
        : `Сопротивление заражению: ${def.name} (СЛ ${def.resistDc})`
    });
    if (!res) return null;
    if (res.success) {
      ui.notifications.info(`${actor.name} устоял против «${def.name}» (${res.total} > ${def.resistDc}).`);
      return { resisted: true, total: res.total, dc: def.resistDc };
    }
  }

  // Не дублируем одну и ту же болезнь
  const existing = actor.effects.find(e => e.flags?.vedmak?.disease?.key === def.key);
  if (existing) {
    ui.notifications.info(`У «${actor.name}» уже есть «${def.name}».`);
    return { effect: existing, duplicate: true };
  }

  const now = game.time?.worldTime ?? 0;
  const effectData = {
    name: hideUndiagnosed ? "Неизвестный недуг" : def.name,
    img: def.img,
    system: { changes: foundry.utils.deepClone(def.changes ?? []) },
    statuses: [...(def.statuses ?? [])],
    flags: {
      [SYSTEM_ID]: {
        disease: {
          key: def.key,
          diagnosed: Boolean(diagnosed),
          contractedAt: now,
          lastTickAt: now,
          treatSuccesses: 0,
          streak: 0,
          customNote: String(customNote ?? "").trim()
        }
      }
    }
  };
  const [created] = await actor.createEmbeddedDocuments("ActiveEffect", [effectData]);

  // Потливая горячка: мгновенно Вын → 0 (с флагом vedmakDiseaseTick, чтобы не сработала Чахотка)!
  if (def.key === "sweatingSickness" && (actor.system?.sta?.value ?? 0) > 0) {
    await actor.update({ "system.sta.value": 0 }, { vedmakDiseaseTick: true });
  }

  await ChatMessage.create({
    content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-virus"></i></span><div class="card-ident"><span class="card-name">Заражение: ${esc(actor.name)}</span><span class="card-sub">${esc(def.name)} (${esc(DISEASE_CATEGORIES[def.category]?.label ?? "")})</span></div></header><div class="card-body"><p><b>Симптомы:</b> ${esc(def.symptoms)}</p><p><small>${esc(def.tickText)}</small></p></div></div>`,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Журнал медика" }
  });
  return { effect: created, resisted: false };
}

/** Раскрыть диагноз (напрямую ГМом или проверкой Диагностики / Целительных рук СЛ 14 игрока). */
export async function diagnoseDisease(actor, effectId, optsOrHealer = {}, healerActor = null) {
  const isActorArg = optsOrHealer?.documentName === "Actor";
  const opts = isActorArg ? {} : (optsOrHealer ?? {});
  const explicitHealer = healerActor ?? (isActorArg ? optsOrHealer : null) ?? opts.healer ?? opts.healerActor ?? null;
  const autoReveal = Boolean(opts.autoReveal);

  const ef = actor?.effects?.get(effectId);
  const d = ef?.flags?.vedmak?.disease;
  const def = diseaseDef(d?.key);
  if (!ef || !def) return null;

  if (autoReveal && !game.user.isGM) {
    return refuse("Раскрывать диагноз без проверки может только ведущий.");
  }

  const medic = explicitHealer ?? (actor.isOwner || game.user.isGM ? actor : (game.user.character ?? actor));
  let nonce = "";

  if (!autoReveal) {
    if (!game.user.isGM && !medic?.isOwner && !actor?.isOwner) {
      return refuse("Провести диагностику может владелец лекаря или пациента.");
    }
    const sk = medicSkillBase(medic, "healingHands") >= medicSkillBase(medic, "deduction")
      ? "healingHands" : "deduction";
    nonce = foundry.utils.randomID();
    const res = await rollMedicSkill(medic, sk, {
      dc: 14,
      subtitle: `Диагностика недуга (${actor.name}, СЛ 14)`,
      flags: { diseaseCheck: { kind: "diagnose", skill: sk, medicUuid: medic?.uuid ?? "", actorUuid: actor.uuid, effectId: ef.id, nonce } }
    });
    if (!res) return null;
    if (!res.success) {
      ui.notifications.warn(`Диагноз не поставлен (${res.total} ≤ 14).`);
      return { success: false, total: res.total };
    }
  }

  if (game.user.isGM) {
    await ef.update({ name: def.name, "flags.vedmak.disease.diagnosed": true });
    ui.notifications.info(`Диагноз установлен: «${def.name}». Лечение: ${def.cureText}`);
    return { success: true, def };
  }

  if (!game.users.activeGM) {
    ui.notifications.warn("Диагностика успешна, но для подтверждения и раскрытия диагноза нужен ведущий в игре.");
    return { success: true, pending: true };
  }
  const ack = await asGM("diseaseReveal", { actorUuid: actor.uuid, medicUuid: medic?.uuid ?? "", effectId: ef.id, nonce });
  if (!ack?.ok) return { success: false };
  return { success: true, def };
}

async function commitDiseaseTreatment({ actor, medic, ef, def, total, success, skillLabel, bonus = 0 }) {
  const d = ef.flags?.vedmak?.disease ?? {};
  const wasDiagnosed = Boolean(d.diagnosed);
  const hideName = !wasDiagnosed && ccEnabled("medicsHideUndiagnosed");
  const prevCount = Number(d.treatSuccesses) || 0;
  const target = Math.max(1, Number(def.cureTarget) || 1);
  let nextCount = prevCount;
  let cured = false;
  let extraLine = "";

  if (success) {
    nextCount = prevCount + 1;
    if (nextCount >= target) cured = true;
  } else {
    if (def.cureConsecutive) {
      nextCount = 0;
      extraLine = "Серия последовательных дней лечения прервана (счётчик сброшен в 0)!";
    }
    if (def.key === "blackDeath") {
      const shock = await new Roll("1d6").evaluate();
      const hp = actor.system?.hp?.value ?? 0;
      await actor.update({ "system.hp.value": hp - shock.total }, { vedmakDiseaseTick: true });
      extraLine = hideName
        ? `Провал лечения: пациент получил ${shock.total} (1d6) урона шоком!`
        : `Провал операции: пациент получил ${shock.total} (1d6) урона шоком!`;
    } else if (def.key === "diphtheria") {
      extraLine = hideName
        ? "Провал лечения: состояние пациента резко ухудшилось (кровотечение)!"
        : "Провал операции: открылось сильное внутреннее кровотечение!";
    }
  }

  // Сифилис: препараты ртути наносят 3d6 урона ядом пациенту независимо от исхода
  if (def.key === "syphilis") {
    const merc = await new Roll("3d6").evaluate();
    await actor.update({ "system.hp.value": (actor.system?.hp?.value ?? 0) - merc.total }, { vedmakDiseaseTick: true });
    const mercText = hideName
      ? `Побочный эффект лечения нанёс ${actor.name} ${merc.total} (3d6) урона.`
      : `Препараты ртути нанесли ${actor.name} ${merc.total} (3d6) урона ядом.`;
    extraLine = `${extraLine ? `${extraLine} ` : ""}${mercText}`;
  }

  if (cured) {
    await ef.delete();
    if (def.key === "smallpox") {
      const scarText = hideName
        ? "После болезни остались заметные рубцы (проверьте штраф −2 Эмп по усмотрению ведущего)."
        : "После оспы остаются рубцы (проверьте штраф −2 Эмп по усмотрению ведущего).";
      extraLine = `${extraLine ? `${extraLine} ` : ""}${scarText}`;
    }
  } else {
    await ef.update({
      name: hideName ? "Неизвестный недуг" : def.name,
      "flags.vedmak.disease.diagnosed": wasDiagnosed,
      "flags.vedmak.disease.treatSuccesses": nextCount,
      "flags.vedmak.disease.streak": success ? (Number(d.streak) || 0) + 1 : 0
    });
  }

  const cardDiseaseName = hideName ? "Неизвестный недуг" : def.name;
  await ChatMessage.create({
    content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-kit-medical"></i></span><div class="card-ident"><span class="card-name">Лечение: ${esc(cardDiseaseName)}</span><span class="card-sub">${esc(actor.name)} · лекарь: ${esc(medic?.name ?? actor.name)}</span></div></header><div class="card-body"><p>${esc(skillLabel)}: <b>${total}</b> против СЛ <b>${def.cureDc}</b>${bonus ? " (+2 Хирургическая)" : ""} → <b>${cured ? "ИЗЛЕЧЕНО!" : (success ? `Успех (${nextCount}/${target})` : "Провал")}</b></p>${extraLine ? `<p class="hint">${esc(extraLine)}</p>` : ""}</div></div>`,
    speaker: ChatMessage.getSpeaker({ actor: medic ?? actor })
  });
  return { success, cured, nextCount, target };
}

/** Провести попытку лечения болезни (учитывает навык/СЛ, прогресс N дней, подряд для Катрионы и +2 Хирургической медика!). */
export async function treatDisease(actor, effectId, optsOrHealer = {}, healerActor = null) {
  const isActorArg = optsOrHealer?.documentName === "Actor";
  const opts = isActorArg ? {} : (optsOrHealer ?? {});
  const explicitHealer = healerActor ?? (isActorArg ? optsOrHealer : null) ?? opts.healer ?? opts.healerActor ?? null;
  const skipDialog = Boolean(opts.skipDialog);

  const ef = actor?.effects?.get(effectId);
  const d = ef?.flags?.vedmak?.disease;
  const def = diseaseDef(d?.key);
  if (!ef || !def) return null;

  const medic = explicitHealer ?? (actor.isOwner || game.user.isGM ? actor : (game.user.character ?? actor));
  if (!game.user.isGM && !medic?.isOwner && !actor?.isOwner) {
    return refuse("Лечить может владелец лекаря или пациента.");
  }

  const hasInfirmary = partyHasInfirmary();
  const bonus = (hasInfirmary && def.cureSkill === "healingHands") ? 2 : 0;
  const skillLabel = medicSkillLabel(medic, def.cureSkill);
  const nonce = foundry.utils.randomID();
  const hideName = !d?.diagnosed && ccEnabled("medicsHideUndiagnosed");
  const rollDiseaseName = hideName ? "Неизвестный недуг" : def.name;

  const res = await rollMedicSkill(medic, def.cureSkill, {
    dc: def.cureDc,
    mod: bonus,
    skipDialog,
    subtitle: `Лечение «${rollDiseaseName}» (${skillLabel} СЛ ${def.cureDc}${bonus ? ", +2 Хирургическая" : ""})`,
    flags: { diseaseCheck: { kind: "treat", skill: def.cureSkill, medicUuid: medic?.uuid ?? "", actorUuid: actor.uuid, effectId: ef.id, nonce } }
  });
  if (!res) return null;

  if (game.user.isGM) {
    return commitDiseaseTreatment({
      actor, medic, ef, def, total: res.total, success: Boolean(res.success), skillLabel, bonus
    });
  }

  if (!game.users.activeGM) {
    ui.notifications.warn("Проверка лечения выполнена, но для применения результата нужен ведущий в игре.");
    return null;
  }
  const ack = await asGM("diseaseTreatCommit", {
    actorUuid: actor.uuid,
    medicUuid: medic?.uuid ?? "",
    effectId: ef.id,
    nonce,
    skillLabel,
    bonus
  });
  if (!ack || typeof ack !== "object") return null;
  return ack;
}

/** Применить тик болезни (бросок урона, Полнолуние Ликанавируса, месячные штрафы Проказы/Сифилиса). */
export async function applyDiseaseTick(actor, effectId, { mode = "auto" } = {}) {
  if (!game.user.isGM) return refuse("Применять тики болезней может только ведущий.");
  const ef = actor?.effects?.get(effectId);
  const d = ef?.flags?.vedmak?.disease;
  const def = diseaseDef(d?.key);
  if (!ef || !def) return null;

  const hideName = !d?.diagnosed && ccEnabled("medicsHideUndiagnosed");
  const lines = [];
  const playerLines = [];
  const update = {};
  const now = game.time?.worldTime ?? 0;

  if (def.key === "lycanavirus" || mode === "fullMoon") {
    const res = await actor.rollSkill("resistCoercion", {
      dc: 18,
      skipDialog: true,
      subtitle: hideName ? "Неизвестный недуг: проверка Воли (СЛ 18)" : "Ликанавирус: Полнолуние (СЛ 18)"
    });
    const failed = !res?.success;
    lines.push(`Полнолуние! Проверка Воли: <b>${res?.total ?? "—"}</b> против СЛ 18 → <b>${failed ? "НЕИСТОВСТВО! Герой теряет контроль!" : "Герой сдержал зверя."}</b>`);
    playerLines.push(`Проверка Воли: <b>${res?.total ?? "—"}</b> против СЛ 18 → <b>${failed ? "Приступ! Герой теряет контроль!" : "Герой совладал с приступом."}</b>`);
  } else if (def.key === "leprosy") {
    const r = await new Roll("1d4").evaluate();
    const curBonus = Number(actor.system?.bonus?.hp ?? 0);
    update["system.bonus.hp"] = curBonus - r.total;
    lines.push(`Проказа (месячный тик): максимальные ПЗ навсегда уменьшены на <b>−${r.total}</b> (1d4).`);
    playerLines.push(`Обострение недуга: максимальные ПЗ уменьшены на <b>−${r.total}</b> (1d4).`);
  } else if (def.key === "syphilis") {
    update["system.stats.emp.base"] = Math.max(1, (actor.system?.stats?.emp?.base ?? 1) - 1);
    update["system.stats.cra.base"] = Math.max(1, (actor.system?.stats?.cra?.base ?? 1) - 1);
    lines.push("Сифилис (месячный тик): <b>−1 к Эмп</b> и <b>−1 к Рем</b> навсегда.");
    playerLines.push("Обострение недуга: <b>−1 к Эмп</b> и <b>−1 к Рем</b>.");
  } else {
    if (def.tickDamage) {
      const r = await new Roll(def.tickDamage).evaluate();
      const hpBefore = actor.system?.hp?.value ?? 0;
      update["system.hp.value"] = hpBefore - r.total;
      const line = `Урон ПЗ (${def.tickDamage}): <b>−${r.total} ПЗ</b> (${hpBefore} → ${hpBefore - r.total}).`;
      lines.push(line);
      playerLines.push(line);
    }
    if (def.tickStaDamage) {
      const r = await new Roll(def.tickStaDamage).evaluate();
      const staBefore = actor.system?.sta?.value ?? 0;
      const staAfter = Math.max(0, staBefore - r.total);
      update["system.sta.value"] = staAfter;
      const line = `Урон Вын (${def.tickStaDamage}): <b>−${r.total} Вын</b> (${staBefore} → ${staAfter})${staAfter === 0 && def.key === "blueDeath" ? " — <b>КОМА!</b>" : ""}.`;
      lines.push(line);
      playerLines.push(line);
    }
    if (!lines.length) {
      lines.push(esc(def.tickText));
      playerLines.push("Неизвестный недуг обострился — симптомы усиливаются.");
    }
  }

  if (Object.keys(update).length) await actor.update(update, { vedmakDiseaseTick: true });
  await ef.update({ "flags.vedmak.disease.lastTickAt": now });

  if (hideName) {
    await ChatMessage.create({
      content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-virus"></i></span><div class="card-ident"><span class="card-name">Тик болезни: ${esc(def.name)}</span><span class="card-sub">${esc(actor.name)} · скрыто от игроков</span></div></header><div class="card-body">${lines.map(l => `<p>${l}</p>`).join("")}</div></div>`,
      whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
      speaker: ChatMessage.getSpeaker({ actor })
    });
    await ChatMessage.create({
      content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-virus"></i></span><div class="card-ident"><span class="card-name">Неизвестный недуг</span><span class="card-sub">${esc(actor.name)}</span></div></header><div class="card-body">${playerLines.map(l => `<p>${l}</p>`).join("")}</div></div>`,
      speaker: ChatMessage.getSpeaker({ actor })
    });
  } else {
    await ChatMessage.create({
      content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-virus"></i></span><div class="card-ident"><span class="card-name">Тик болезни: ${esc(def.name)}</span><span class="card-sub">${esc(actor.name)}</span></div></header><div class="card-body">${lines.map(l => `<p>${l}</p>`).join("")}</div></div>`,
      speaker: ChatMessage.getSpeaker({ actor })
    });
  }
  return { lines, update };
}

export async function removeDisease(actor, effectId) {
  if (!game.user.isGM) return refuse("Снимать недуги напрямую может только ведущий.");
  const ef = actor?.effects?.get(effectId);
  if (!ef) return false;
  await ef.delete();
  return true;
}

/* --------------------- Окно «Журнал медика» --------------------- */

function medicPatientPool(explicitActor = null) {
  const gm = !!game.user?.isGM;
  let list;
  if (gm) {
    const party = partyActors();
    const partyIds = new Set(party.map(a => a.id));
    const rest = (game.actors?.contents ?? [])
      .filter(a => a.type === "character" && !partyIds.has(a.id))
      .sort((a, b) => compareRu(a.name, b.name));
    list = [...party, ...rest];
  } else {
    list = (game.actors?.contents ?? [])
      .filter(a => a.type === "character" && (a.isOwner || a.testUserPermission?.(game.user, "OBSERVER")))
      .sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || compareRu(a.name, b.name));
  }
  if (explicitActor && !list.some(a => a.uuid === explicitActor.uuid)
      && (gm || explicitActor.testUserPermission?.(game.user, "OBSERVER"))) {
    list = [explicitActor, ...list];
  }
  return list;
}

function medicHealerPool() {
  const gm = !!game.user?.isGM;
  if (gm) {
    const party = partyActors();
    const partyIds = new Set(party.map(a => a.id));
    const rest = (game.actors?.contents ?? [])
      .filter(a => a.type === "character" && !partyIds.has(a.id))
      .sort((a, b) => compareRu(a.name, b.name));
    return [...party, ...rest];
  }
  const owned = (game.actors?.contents ?? [])
    .filter(a => a.type === "character" && a.isOwner)
    .sort((a, b) => compareRu(a.name, b.name));
  if (!owned.length && game.user?.character?.type === "character") return [game.user.character];
  return owned;
}

function pickDefaultHealer(healers, patient = null) {
  if (!healers.length) return null;
  const ranked = [...healers].sort((a, b) => {
    const docDiff = Number(isDoctorHealingDefining(b)) - Number(isDoctorHealingDefining(a));
    if (docDiff) return docDiff;
    const baseDiff = medicSkillBase(b, "healingHands") - medicSkillBase(a, "healingHands");
    if (baseDiff) return baseDiff;
    const selfDiff = Number(a.uuid === patient?.uuid) - Number(b.uuid === patient?.uuid);
    if (selfDiff) return selfDiff;
    return compareRu(a.name, b.name);
  });
  return ranked[0] ?? null;
}

export class MedicsLedgerApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-medics-ledger",
    classes: ["vedmak", "vedmak-dialog", "vd-med-app"],
    window: { title: "Журнал медика", icon: "fa-solid fa-virus", resizable: true },
    position: { width: 720, height: 640 },
    actions: {
      switchTab: MedicsLedgerApp.#onSwitchTab,
      reveal: MedicsLedgerApp.#onReveal,
      diagnose: MedicsLedgerApp.#onDiagnose,
      treat: MedicsLedgerApp.#onTreat,
      tick: MedicsLedgerApp.#onTick,
      remove: MedicsLedgerApp.#onRemove,
      infectSave: MedicsLedgerApp.#onInfectSave,
      infectDirect: MedicsLedgerApp.#onInfectDirect
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/medics-ledger.hbs", scrollable: [".vd-med-body"] }
  };

  // ВАЖНО (Foundry v14): никогда не называть поле `this.state`!
  medState = { actorUuid: "", healerUuid: "", tab: "active", category: "", search: "" };

  static open(actor = null, { tab = "active", healer = null } = {}) {
    if (!ccEnabled("medicsLedger")) return refuse("Модуль «Журнал медика» выключен в настройках мира.");
    const app = foundry.applications.instances.get("vedmak-medics-ledger") ?? new MedicsLedgerApp();
    if (actor) app.medState.actorUuid = actor.uuid;
    else if (!app.medState.actorUuid || !resolveActor(app.medState.actorUuid)) {
      const patients = medicPatientPool();
      app.medState.actorUuid = patients[0]?.uuid ?? "";
    }
    if (healer) app.medState.healerUuid = healer.uuid;
    else if (!app.medState.healerUuid || !resolveActor(app.medState.healerUuid)) {
      const healers = medicHealerPool();
      app.medState.healerUuid = pickDefaultHealer(healers, resolveActor(app.medState.actorUuid))?.uuid ?? "";
    }
    app.medState.tab = tab;
    app.render({ force: true });
    return app;
  }

  get targetActor() {
    return resolveActor(this.medState.actorUuid) ?? null;
  }

  get healerActor() {
    const h = resolveActor(this.medState.healerUuid);
    if (h && (game.user?.isGM || h.isOwner)) return h;
    return null;
  }

  async _prepareContext() {
    const gm = game.user.isGM;
    const patientPool = medicPatientPool(this.targetActor);
    if (!this.medState.actorUuid || !patientPool.some(a => a.uuid === this.medState.actorUuid)) {
      this.medState.actorUuid = patientPool[0]?.uuid ?? "";
    }
    const actor = this.targetActor;
    const healerPool = medicHealerPool();
    if (!this.medState.healerUuid || !healerPool.some(a => a.uuid === this.medState.healerUuid)) {
      this.medState.healerUuid = pickDefaultHealer(healerPool, actor)?.uuid ?? "";
    }

    const patients = patientPool.map(a => {
      const cnt = actorDiseases(a).length;
      return {
        uuid: a.uuid,
        label: cnt ? `${a.name} (${cnt})` : a.name,
        selected: a.uuid === this.medState.actorUuid
      };
    });
    const healers = healerPool.map(a => {
      const base = medicSkillBase(a, "healingHands");
      const skShort = isDoctorHealingDefining(a) ? "Цел. руки" : "1-я пом.";
      return {
        uuid: a.uuid,
        label: `${a.name} (${skShort} ${base})`,
        selected: a.uuid === this.medState.healerUuid
      };
    });

    const active = actor ? actorDiseases(actor) : [];
    const catalog = [...DISEASE_LIST]
      .sort((a, b) => compareRu(a.name, b.name))
      .map(d => ({
        ...d,
        categoryLabel: DISEASE_CATEGORIES[d.category]?.label ?? d.category,
        vectorLabel: DISEASE_VECTORS[d.vector] ?? d.vector,
        resistLabel: `${catalogSkillLabel(d.resistSkill)} СЛ ${d.resistDc}`,
        cureLabel: `${catalogSkillLabel(d.cureSkill)} СЛ ${d.cureDc}`,
        searchText: `${d.name} ${d.symptoms} ${d.cureText} ${DISEASE_VECTORS[d.vector] ?? ""}`.toLowerCase().replace(/ё/g, "е")
      }));

    return {
      gm,
      actor,
      patients,
      healers,
      hasInfirmary: partyHasInfirmary(),
      tab: this.medState.tab,
      isActiveTab: this.medState.tab === "active",
      isCatalogTab: this.medState.tab === "catalog",
      active,
      catalog,
      categories: Object.values(DISEASE_CATEGORIES).map(c => ({ ...c, selected: c.key === this.medState.category })),
      search: this.medState.search
    };
  }

  #applyCatalogFilter() {
    const root = this.element;
    if (!root || this.medState.tab !== "catalog") return;
    const q = this.medState.search.trim().toLowerCase().replace(/ё/g, "е");
    const cat = this.medState.category;
    const cards = root.querySelectorAll(".vd-med-card[data-disease-key]");
    let shown = 0;
    for (const card of cards) {
      const catOk = !cat || card.dataset.category === cat;
      const qOk = !q || (card.dataset.search ?? "").includes(q);
      const ok = catOk && qOk;
      if (card.hidden !== !ok) card.hidden = !ok;
      if (ok) shown++;
    }
    const empty = root.querySelector(".vd-med-catalog-empty");
    if (empty) empty.hidden = shown > 0;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    const pEl = root.querySelector('select[name="medPatient"]');
    if (pEl && !pEl.dataset.bound) {
      pEl.dataset.bound = "1";
      pEl.addEventListener("change", () => {
        this.medState.actorUuid = pEl.value;
        this.render();
      });
    }
    const hEl = root.querySelector('select[name="medHealer"]');
    if (hEl && !hEl.dataset.bound) {
      hEl.dataset.bound = "1";
      hEl.addEventListener("change", () => {
        this.medState.healerUuid = hEl.value;
      });
    }
    const qEl = root.querySelector('input[name="medSearch"]');
    if (qEl && !qEl.dataset.bound) {
      qEl.dataset.bound = "1";
      qEl.addEventListener("input", () => {
        this.medState.search = qEl.value;
        this.#applyCatalogFilter();
      });
    }
    const cEl = root.querySelector('select[name="medCategory"]');
    if (cEl && !cEl.dataset.bound) {
      cEl.dataset.bound = "1";
      cEl.addEventListener("change", () => {
        this.medState.category = cEl.value;
        this.#applyCatalogFilter();
      });
    }
    this.#applyCatalogFilter();
  }

  static #onSwitchTab(event, target) {
    this.medState.tab = target.dataset.tab || "active";
    this.render();
  }

  static async #onReveal(event, target) {
    const id = target.closest("[data-effect-id]")?.dataset.effectId;
    if (this.targetActor && id) {
      await diagnoseDisease(this.targetActor, id, { autoReveal: true });
      this.render();
    }
  }

  static async #onDiagnose(event, target) {
    const id = target.closest("[data-effect-id]")?.dataset.effectId;
    if (this.targetActor && id) {
      await diagnoseDisease(this.targetActor, id, { autoReveal: false }, this.healerActor);
      this.render();
    }
  }

  static async #onTreat(event, target) {
    const id = target.closest("[data-effect-id]")?.dataset.effectId;
    if (this.targetActor && id) {
      await treatDisease(this.targetActor, id, {}, this.healerActor);
      this.render();
    }
  }

  static async #onTick(event, target) {
    const id = target.closest("[data-effect-id]")?.dataset.effectId;
    if (this.targetActor && id) {
      await applyDiseaseTick(this.targetActor, id);
      this.render();
    }
  }

  static async #onRemove(event, target) {
    const id = target.closest("[data-effect-id]")?.dataset.effectId;
    if (this.targetActor && id) {
      await removeDisease(this.targetActor, id);
      this.render();
    }
  }

  static async #onInfectSave(event, target) {
    const key = target.closest("[data-disease-key]")?.dataset.diseaseKey;
    if (this.targetActor && key) {
      await infectActor(this.targetActor, key, { rollSave: true });
      this.medState.tab = "active";
      this.render();
    }
  }

  static async #onInfectDirect(event, target) {
    const key = target.closest("[data-disease-key]")?.dataset.diseaseKey;
    if (this.targetActor && key) {
      await infectActor(this.targetActor, key, { rollSave: false });
      this.medState.tab = "active";
      this.render();
    }
  }
}

async function findVerifiedDiseaseCheck({ userId, medic, kind, actorUuid, effectId, nonce, minDc, allowedSkills = [] }) {
  if (!nonce || !medic || CONSUMED_DISEASE_CHECKS.has(nonce)) return null;
  const skills = Array.isArray(allowedSkills) && allowedSkills.length ? allowedSkills : [];
  const matchSkillForCheck = (dcFlag, chk) => {
    const title = String(chk?.title ?? "").trim();
    if (!skills.length) return dcFlag?.skill || null;
    if (dcFlag?.skill && !skills.includes(dcFlag.skill)) return null;
    const candidates = dcFlag?.skill ? [dcFlag.skill] : skills;
    for (const sk of candidates) {
      if (expectedMedicSkillTitles(medic, sk).includes(title)) return sk;
    }
    return null;
  };
  const m = await findRecentMessage(msg => {
    if ((msg.author?.id ?? msg.user?.id) !== userId) return false;
    if (!msg.rolls?.length || msg.speaker?.actor !== medic.id) return false;
    const dcFlag = msg.flags?.vedmak?.diseaseCheck;
    const chk = msg.flags?.vedmak?.check;
    if (!dcFlag || !chk) return false;
    if (dcFlag.kind !== kind || dcFlag.nonce !== nonce) return false;
    if (dcFlag.actorUuid !== actorUuid || dcFlag.effectId !== effectId || dcFlag.used) return false;
    if (skills.length && !matchSkillForCheck(dcFlag, chk)) return false;
    return Number(chk.dc ?? 0) >= minDc;
  });
  if (!m || CONSUMED_DISEASE_CHECKS.has(nonce)) return null;
  // Аудит R3 (SEC-12): итог и успех — по настоящим кубам сообщения, а не по флагам клиента
  const dcFlag = m.flags.vedmak.diseaseCheck;
  const chk = m.flags.vedmak.check;
  const matchedSkill = matchSkillForCheck(dcFlag, chk);
  if (skills.length && !matchedSkill) return null;
  const verifyOpts = { expectedDc: minDc };
  if (matchedSkill) {
    const expectedBase = medicSkillBase(medic, matchedSkill);
    if (Number.isFinite(Number(expectedBase))) {
      verifyOpts.expectedBase = Number(expectedBase);
      verifyOpts.maxExtraMod = 15 + Math.max(0, Number(medic?.system?.luck?.max) || 0);
    }
  }
  const total = game.users.get(userId)?.isGM ? Number(chk.total) : verifiedCheckTotal(m, chk, verifyOpts);
  if (total === null || !Number.isFinite(total)) return null;
  CONSUMED_DISEASE_CHECKS.add(nonce);
  if (CONSUMED_DISEASE_CHECKS.size > 200) {
    CONSUMED_DISEASE_CHECKS.delete(CONSUMED_DISEASE_CHECKS.values().next().value);
  }
  await m.setFlag("vedmak", "diseaseCheck.used", true).catch(() => null);
  return { ...chk, total, success: total > Math.max(minDc, Number(chk.dc ?? 0)) };
}

/** Аудит R3 (SEC-12): пациент — свой или союзный персонаж игрока (не враждебный токен сцены). */
function patientReachable(userId, actor) {
  if (!actor) return false;
  if (userOwnsAny(userId, actor)) return true;
  return actor.type === "character" && Boolean(actor.hasPlayerOwner);
}

export async function handleDiseaseReveal({ actorUuid, medicUuid, effectId, nonce }, userId) {
  const user = game.users.get(userId);
  const actor = resolveActor(actorUuid);
  const medic = resolveActor(medicUuid) ?? actor;
  let ef = actor?.effects?.get(effectId);
  const def = diseaseDef(ef?.flags?.vedmak?.disease?.key);
  if (!user || !ef || !def) return { ok: false };
  if (!user.isGM) {
    if (!medic || !userOwnsAny(userId, medic) || !patientReachable(userId, actor)) {
      notifyUser(userId, "Недостаточно прав для раскрытия диагноза.", "warn");
      return { ok: false };
    }
    const chk = await findVerifiedDiseaseCheck({
      userId,
      medic,
      kind: "diagnose",
      actorUuid: actor.uuid,
      effectId: ef.id,
      nonce,
      minDc: 14,
      allowedSkills: ["healingHands", "deduction"]
    });
    if (!chk?.success) {
      notifyUser(userId, "Не найдена успешная проверка диагностики (СЛ 14).", "warn");
      return { ok: false };
    }
    ef = actor?.effects?.get(effectId);
    if (!ef) return { ok: false };
  }
  await ef.update({ name: def.name, "flags.vedmak.disease.diagnosed": true });
  notifyUser(userId, `Диагноз установлен: «${def.name}». Лечение: ${def.cureText}`, "info");
  return { ok: true };
}

export async function handleDiseaseTreatCommit({ actorUuid, medicUuid, effectId, nonce, skillLabel, bonus }, userId) {
  const user = game.users.get(userId);
  const actor = resolveActor(actorUuid);
  const medic = resolveActor(medicUuid) ?? actor;
  let ef = actor?.effects?.get(effectId);
  const def = diseaseDef(ef?.flags?.vedmak?.disease?.key);
  if (!user || !ef || !def) return null;
  let total = 0;
  let success = false;
  if (!user.isGM) {
    if (!medic || !userOwnsAny(userId, medic) || !patientReachable(userId, actor)) {
      notifyUser(userId, "Недостаточно прав для лечения этого персонажа.", "warn");
      return null;
    }
    const chk = await findVerifiedDiseaseCheck({
      userId,
      medic,
      kind: "treat",
      actorUuid: actor.uuid,
      effectId: ef.id,
      nonce,
      minDc: def.cureDc,
      allowedSkills: [def.cureSkill]
    });
    if (!chk) {
      notifyUser(userId, "Не найдена проверка лечения в чате.", "warn");
      return null;
    }
    total = Number(chk.total) || 0;
    success = Boolean(chk.success);
  } else {
    const chk = await findVerifiedDiseaseCheck({
      userId,
      medic,
      kind: "treat",
      actorUuid: actor.uuid,
      effectId: ef.id,
      nonce,
      minDc: def.cureDc,
      allowedSkills: [def.cureSkill]
    });
    total = Number(chk?.total) || 0;
    success = Boolean(chk?.success);
  }
  ef = actor?.effects?.get(effectId);
  if (!ef) return null;
  const safeBonus = (partyHasInfirmary() && def.cureSkill === "healingHands") ? 2 : 0;
  return commitDiseaseTreatment({
    actor,
    medic,
    ef,
    def,
    total,
    success,
    skillLabel: skillLabel || medicSkillLabel(medic, def.cureSkill),
    bonus: Math.min(safeBonus, Number(bonus) || 0)
  });
}

export async function handleDiseaseTickAction(message, button) {
  if (!game.user.isGM) return refuse("Применять тик может только ведущий.");
  const actor = resolveActor(button.dataset.actor);
  if (!actor) return;
  await applyDiseaseTick(actor, button.dataset.effectId, { mode: button.dataset.mode || "auto" });
  button.dataset.done = "1";
  button.disabled = true;
  button.textContent = "✓ Тик применён";
  const key = doneKey(button.dataset.pulseKey || `diseaseTick_${button.dataset.effectId || ""}`);
  if (message && key) {
    await message.update({ [`flags.vedmak.pulseDone.${key}`]: "Тик применён" });
  }
}

export async function handleDiseaseTreatAction(_message, button) {
  const actor = resolveActor(button.dataset.actor);
  if (!actor) return;
  await treatDisease(actor, button.dataset.effectId);
}

if (typeof Hooks !== "undefined") {
  const guardDiseaseEffect = (ef, userId) => {
    if (!ef?.flags?.vedmak?.disease) return true;
    const uid = typeof userId === "string" ? userId : userId?.id;
    const user = uid ? game.users?.get(uid) : game.user;
    if (user?.isGM) return true;
    ui.notifications?.warn?.("Нельзя самостоятельно изменить или снять болезнь — используйте лечение в «Журнале медика».");
    return false;
  };
  Hooks.on("preDeleteActiveEffect", (ef, _options, userId) => guardDiseaseEffect(ef, userId));
  Hooks.on("preUpdateActiveEffect", (ef, _changes, _options, userId) => guardDiseaseEffect(ef, userId));

  for (const h of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(h, ef => {
      if (!ef?.flags?.vedmak?.disease) return;
      const app = foundry.applications.instances.get("vedmak-medics-ledger");
      if (app?.rendered && app.medState?.tab === "active") app.render();
    });
  }
}
