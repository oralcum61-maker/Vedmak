// Модуль #2 «Дурная слава, розыск и чёрный рынок» (Wanted / Heat & Black Market, Adalwulf of Aedirn).
// Региональная шкала Дурной славы 0..5 (с шагом 0,5), живой реестр улик, аудит безопасности начала сессии,
// сканирование контрабанды + Тайника/Притона владения (Волна 3), спавн карателей через EncounterBuilder,
// 4 интерактивных действия снижения славы и интеграция со скупщиками (fence: 70% / 100% Гавенкары).

import { SYSTEM_ID, esc, refuse, partyActors, postCard as utilPostCard, renderTemplate } from "../util.mjs";
import { asGM, resolveActor, userOwnsAny, notifyUser, findRecentMessage, verifiedCheckTotal } from "../core/sockets.mjs";
import { SKILLS } from "../config/skills.mjs";
import { rollD10 } from "../dice/check.mjs";
import { ccEnabled, actorContrabandItems, actorHasHiddenPocket } from "../config/campaign-chronicles.mjs";
import { isHavekarChampion } from "./contracts.mjs";
import { dateOf } from "../calendar/calendar.mjs";
import { WANTED_REGIONS, REALM_TO_WANTED_REGION, wantedRegionForRealm, wantedRegionLabel } from "../map/continent-geo.mjs";

export { WANTED_REGIONS, REALM_TO_WANTED_REGION, wantedRegionForRealm };

const { DialogV2 } = foundry.applications.api;
const CONSUMED_WANTED_CHECKS = new Set();
const WANTED_KIND_SKILLS = {
  bribe: ["streetwise"],
  fixer: ["streetwise"],
  scapegoat: ["deceit", "performance"],
  magic: ["spellCasting"]
};

export const HEAT_LEVELS = [
  {
    level: 0,
    label: "Чист перед законом",
    tone: "ok",
    forces: "—",
    markupMult: 1,
    refuseNormalShop: false,
    bribeHint: "Нет розыска и торговых штрафов.",
    searchHint: "",
    effect: "Свободное передвижение, обычные цены и отношение властей."
  },
  {
    level: 1,
    label: "Подозрительный",
    tone: "warn",
    forces: "Местная стража",
    markupMult: 2,
    refuseNormalShop: false,
    bribeHint: "Стражники насторожены; в обычных лавках региона цены удвоены (×2).",
    searchHint: "страж",
    effect: "Цены в обычных лавках ×2; стража присматривается к отряду."
  },
  {
    level: 2,
    label: "На примете",
    tone: "warn",
    forces: "Охотники за головами",
    markupMult: 2,
    refuseNormalShop: true,
    bribeHint: "Подкуп / переговоры с охотниками: Убеждение СЛ 16 или Запугивание СЛ 18.",
    searchHint: "разбой",
    effect: "Обычные торговцы отказывают в обслуживании; на след выходят охотники за головами."
  },
  {
    level: 3,
    label: "В розыске",
    tone: "bad",
    forces: "Местное ополчение",
    markupMult: 2,
    refuseNormalShop: true,
    bribeHint: "Объявления о розыске в крупных городах; активные патрули ополчения.",
    searchHint: "солдат",
    effect: "Листовки в городах, ополчение ведёт активный розыск, торговля только через чёрный рынок."
  },
  {
    level: 4,
    label: "Изгой",
    tone: "bad",
    forces: "Охотники за колдуньями / магами",
    markupMult: 2,
    refuseNormalShop: true,
    bribeHint: "Фанатики: ИММУНИТЕТ к подкупу, носят двимеритовые кандалы, отслеживают магический след.",
    searchHint: "охотник",
    effect: "Охотники за колдуньями (неподкупны, двимеритовые кандалы); магический след выдаёт отряд."
  },
  {
    level: 5,
    label: "Легенда",
    tone: "bad",
    forces: "Элитное вмешательство",
    markupMult: 2,
    refuseNormalShop: true,
    bribeHint: "Приказ на уничтожение (нильфгаардская разведка / отряд ликвидаторов); бой неизбежен!",
    searchHint: "рыцар",
    effect: "Элитные ликвидаторы с приказом уничтожить на месте; переговоры невозможны."
  }
];

export const EVIDENCE_KINDS = {
  witness:    { key: "witness",    label: "Свидетель",           icon: "fa-solid fa-eye",          defaultHeat: 1 },
  physical:   { key: "physical",   label: "Вещественная улика",  icon: "fa-solid fa-fingerprint",  defaultHeat: 1 },
  magic:      { key: "magic",      label: "Магический остаток",  icon: "fa-solid fa-wand-sparkles", defaultHeat: 1 },
  contraband: { key: "contraband", label: "След контрабанды",    icon: "fa-solid fa-box-open",     defaultHeat: 1 }
};

/** Округлить уровень Дурной славы с шагом 0,5 в диапазоне 0..5. */
export function clampHeat(v) {
  const n = Math.round((Number(v) || 0) * 2) / 2;
  return Math.max(0, Math.min(5, n));
}

/** Вернуть описание ступени Дурной славы (целая часть 0..5). */
export function heatLevelInfo(heat) {
  const lvl = Math.max(0, Math.min(5, Math.floor(clampHeat(heat))));
  return HEAT_LEVELS[lvl] ?? HEAT_LEVELS[0];
}

/** Определить текущий регион розыска партии (из карты Континента — все 36 держав — или настройки `region`). */
export function detectCurrentWantedRegion() {
  try {
    const pos = game.vedmakMap?.getPartyPosition?.();
    const mapped = wantedRegionForRealm(pos?.realm ?? pos?.realmId);
    if (mapped) return mapped;
  } catch { /* ignore */ }
  try {
    const r = String(game.settings.get(SYSTEM_ID, "region") ?? "north").toLowerCase();
    const map = {
      north: "novigrad",
      redania: "redania",
      temeria: "temeria",
      nilfgaard: "nilfgaard",
      skellige: "skellige",
      mahakam: "mahakam",
      toussaint: "toussaint",
      dolblathanna: "dol_blathanna",
      dol_blathanna: "dol_blathanna"
    };
    if (map[r]) return map[r];
  } catch { /* ignore */ }
  return "novigrad";
}

function normalizeWantedRegion(regionKey) {
  if (!regionKey) return detectCurrentWantedRegion();
  const k = String(regionKey).trim().toLowerCase();
  return REALM_TO_WANTED_REGION[k] ?? wantedRegionForRealm(regionKey) ?? k;
}

export function regionLabel(regionKey) {
  return wantedRegionLabel(regionKey);
}

/** Разрешить персонажа для личной Дурной славы (актёр, UUID или id). */
export function resolveWantedActor(actorOrId) {
  if (!actorOrId) return null;
  if (typeof actorOrId === "object") return actorOrId.type === "character" ? actorOrId : null;
  const raw = String(actorOrId).trim();
  if (!raw) return null;
  const doc = raw.includes(".") ? resolveActor(raw) : (game.actors?.get(raw) ?? resolveActor(raw));
  return doc?.type === "character" ? doc : null;
}

/** Подобрать персонажа по умолчанию для окон «Розыск» и «Фракции». */
export function defaultWantedActor() {
  const controlled = canvas?.tokens?.controlled?.find(t => t.actor?.type === "character")?.actor;
  if (controlled && (game.user?.isGM || controlled.isOwner)) return controlled;
  if (game.user?.character?.type === "character") return game.user.character;
  const party = partyActors();
  if (!game.user?.isGM) {
    return party.find(a => a.isOwner) ?? game.actors?.find(a => a.type === "character" && a.isOwner) ?? null;
  }
  return party[0] ?? game.actors?.find(a => a.type === "character") ?? null;
}

/** Прочитать карту личной Дурной славы персонажа. */
export function actorWantedMap(actor) {
  const a = resolveWantedActor(actor);
  if (!a) return {};
  const raw = a.system?.wanted;
  return (raw && typeof raw === "object") ? foundry.utils.deepClone(raw) : {};
}

/** Личная запись Дурной славы персонажа по региону (с безопасными умолчаниями). */
export function regionWanted(regionKey = null, actor = null) {
  // Удобная перегрузка: regionWanted(actor, regionKey)
  if (regionKey && typeof regionKey === "object" && regionKey.documentName === "Actor") {
    const a = regionKey;
    regionKey = typeof actor === "string" ? actor : null;
    actor = a;
  }
  const key = normalizeWantedRegion(regionKey);
  const a = resolveWantedActor(actor);
  const rec = a ? (a.system?.wanted?.[key] ?? { heat: 0, evidence: [], history: [] }) : { heat: 0, evidence: [], history: [] };
  const heat = clampHeat(rec.heat);
  const info = heatLevelInfo(heat);
  return {
    region: key,
    label: regionLabel(key),
    actorId: a?.id ?? "",
    actorUuid: a?.uuid ?? "",
    actorName: a?.name ?? "",
    heat,
    level: info.level,
    info,
    evidence: Array.isArray(rec.evidence) ? foundry.utils.deepClone(rec.evidence) : [],
    history: Array.isArray(rec.history) ? foundry.utils.deepClone(rec.history) : []
  };
}

/** Сводка по личной Дурной славе в регионе (для конкретного героя или агрегат по героям партии для GmScreen). */
export function currentRegionHeat(regionKey = null, actor = null) {
  if (regionKey && typeof regionKey === "object" && regionKey.documentName === "Actor") {
    const a = regionKey;
    regionKey = typeof actor === "string" ? actor : null;
    actor = a;
  }
  const key = normalizeWantedRegion(regionKey);
  if (!ccEnabled("wantedHeat")) {
    return { enabled: false, region: key, label: regionLabel(key), heat: 0, level: 0, info: HEAT_LEVELS[0], wantedHeroes: [] };
  }
  const single = resolveWantedActor(actor);
  if (single) {
    const rw = regionWanted(key, single);
    const wantedHeroes = rw.heat > 0 ? [{ id: single.id, uuid: single.uuid, name: single.name, heat: rw.heat, level: rw.level, info: rw.info }] : [];
    return { enabled: true, region: rw.region, label: rw.label, heat: rw.heat, level: rw.level, info: rw.info, wantedHeroes };
  }
  const wantedHeroes = [];
  let maxHeat = 0;
  for (const h of partyActors()) {
    const rw = regionWanted(key, h);
    if (rw.heat > 0) {
      wantedHeroes.push({ id: h.id, uuid: h.uuid, name: h.name, heat: rw.heat, level: rw.level, info: rw.info });
      if (rw.heat > maxHeat) maxHeat = rw.heat;
    }
  }
  wantedHeroes.sort((a, b) => b.heat - a.heat);
  const info = heatLevelInfo(maxHeat);
  return { enabled: true, region: key, label: regionLabel(key), heat: maxHeat, level: info.level, info, wantedHeroes };
}

/**
 * Личные модификаторы лавки от Дурной славы и Чёрного рынка для конкретного покупателя/продавца.
 * При выключенном `wantedHeat` или без актёра возвращает нейтральные значения (0 влияния на RAW).
 */
export function wantedShopModifiers(storage, regionKey = null, actor = null) {
  if (!ccEnabled("wantedHeat")) {
    return {
      enabled: false, heat: 0, level: 0, info: HEAT_LEVELS[0], region: "", regionLabel: "",
      markupMult: 1, refuse: false, isFence: false, contrabandBuybackPct: 50, havekarBonus: false, actorName: ""
    };
  }
  const isFence = storage?.system?.shopProfile === "fence";
  const a = resolveWantedActor(actor);
  const cur = a
    ? regionWanted(regionKey, a)
    : { region: normalizeWantedRegion(regionKey), label: regionLabel(normalizeWantedRegion(regionKey)), heat: 0, level: 0, info: HEAT_LEVELS[0] };
  const havekarBonus = isFence && Boolean(a && isHavekarChampion(a));
  const contrabandBuybackPct = isFence ? (havekarBonus ? 100 : 70) : 50;
  return {
    enabled: true,
    heat: cur.heat,
    level: cur.level,
    info: cur.info,
    region: cur.region,
    regionLabel: cur.label,
    markupMult: isFence ? 1 : cur.info.markupMult,
    refuse: isFence ? false : cur.info.refuseNormalShop,
    isFence,
    contrabandBuybackPct,
    havekarBonus,
    actorName: a?.name ?? ""
  };
}

/** Изменить личную Дурную славу персонажа в регионе (шаг 0,5; поддерживает Множитель профессионализма ×0.5). */
export async function adjustHeat(regionKey, delta, reason = "", { actor = null, actorUuid = null, professional = false, silent = false } = {}) {
  if (!game.user.isGM) return refuse("Изменять Дурную славу может только ведущий.");
  const a = resolveWantedActor(actor ?? actorUuid);
  if (!a) return refuse("Выберите персонажа для изменения Дурной славы.");
  const key = normalizeWantedRegion(regionKey);
  const map = actorWantedMap(a);
  const rec = map[key] && typeof map[key] === "object" ? map[key] : { heat: 0, evidence: [], history: [] };
  const prev = clampHeat(rec.heat);
  const rawDelta = Number(delta) || 0;
  const effDelta = professional && rawDelta > 0 ? Math.round(rawDelta * 0.5 * 2) / 2 : Math.round(rawDelta * 2) / 2;
  const next = clampHeat(prev + effDelta);
  rec.heat = next;
  const dateLabel = dateOf(game.time?.worldTime ?? 0)?.dateLabel ?? "";
  rec.history = Array.isArray(rec.history) ? rec.history : [];
  rec.history.unshift({
    id: foundry.utils.randomID(),
    delta: Math.round((next - prev) * 10) / 10,
    reason: reason || (effDelta > 0 ? "Рост Дурной славы" : "Снижение Дурной славы"),
    date: dateLabel
  });
  rec.history = rec.history.slice(0, 30);
  map[key] = rec;
  await a.update({ "system.wanted": map });

  if (!silent && next !== prev) {
    const info = heatLevelInfo(next);
    const actualDelta = Math.round((next - prev) * 10) / 10;
    const sign = actualDelta > 0 ? `+${actualDelta}` : `${actualDelta}`;
    const deltaCls = actualDelta > 0 ? "up" : "down";
    const toneCls = next <= 0 ? "is-clear" : info.level >= 3 ? "is-high" : "is-warn";
    const segsHtml = [1, 2, 3, 4, 5].map(n => {
      const cls = next >= n ? "on" : (next >= n - 0.5 ? "half" : "");
      return `<i class="${cls}" aria-hidden="true"></i>`;
    }).join("");
    const body = `<div class="vd-wanted-kicker">Дурная слава · Розыск в регионе</div>
      <div class="vd-wanted-meter">
        <div class="vd-wanted-top">
          <div class="vd-wanted-flow">
            <span class="prev">${prev}</span>
            <i class="fa-solid fa-arrow-right-long" aria-hidden="true"></i>
            <b class="next">${next}</b>
            <span class="vd-wanted-delta ${deltaCls}">${sign}</span>
          </div>
          <span class="vd-wanted-lvl">Ур. ${info.level} · ${esc(info.label)}</span>
        </div>
        <div class="vd-wanted-segs" aria-label="Шкала Дурной славы ${next} из 5">${segsHtml}</div>
      </div>`
      + (reason ? `<div class="vd-wanted-reason"><i class="fa-solid fa-feather-pointed" aria-hidden="true"></i><span>${esc(reason)}</span></div>` : "")
      + (info.level > 0
        ? `<div class="vd-wanted-info">
            <div class="vd-wanted-row"><span class="k"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> Преследователи</span><b>${esc(info.forces)}</b></div>
            <p class="vd-wanted-fx">${esc(info.effect)}</p>
          </div>`
        : `<div class="vd-wanted-clear"><i class="fa-solid fa-check" aria-hidden="true"></i> Преследование снято — регион чист</div>`);
    await utilPostCard(a, `${regionLabel(key)}`, body, {
      subtitle: a.name,
      icon: "fa-solid fa-fire",
      cls: `vd-wanted-card ${toneCls}`
    });
  }
  return regionWanted(key, a);
}

/** Прямо задать личную Дурную славу персонажа в регионе (удобно со шкалы на листе «Параметры»). */
export async function setHeat(actor, regionKey, targetHeat, reason = "", { silent = false } = {}) {
  const a = resolveWantedActor(actor);
  if (!a) return refuse("Выберите персонажа для изменения Дурной славы.");
  const key = normalizeWantedRegion(regionKey);
  const prev = regionWanted(key, a).heat;
  const next = clampHeat(targetHeat);
  const delta = Math.round((next - prev) * 2) / 2;
  if (!delta) return regionWanted(key, a);
  return adjustHeat(key, delta, reason, { actor: a, silent });
}

/** Добавить улику в личный реестр персонажа в регионе (опционально сразу поднять его Дурную славу). */
export async function addEvidence(regionKey, { actor = null, actorUuid = null, text, kind = "witness", note = "", applyHeat = false, professional = false } = {}) {
  if (!game.user.isGM) return refuse("Вести реестр улик может только ведущий.");
  const a = resolveWantedActor(actor ?? actorUuid);
  if (!a) return refuse("Выберите персонажа для добавления улики.");
  const key = normalizeWantedRegion(regionKey);
  const cleanText = String(text ?? "").trim();
  if (!cleanText) return null;
  const map = actorWantedMap(a);
  const rec = map[key] && typeof map[key] === "object" ? map[key] : { heat: 0, evidence: [], history: [] };
  rec.evidence = Array.isArray(rec.evidence) ? rec.evidence : [];
  const entry = {
    id: foundry.utils.randomID(),
    text: cleanText,
    kind: EVIDENCE_KINDS[kind] ? kind : "witness",
    active: true,
    createdAt: game.time?.worldTime ?? 0,
    date: dateOf(game.time?.worldTime ?? 0)?.dateLabel ?? "",
    note: String(note ?? "").trim()
  };
  rec.evidence.unshift(entry);
  map[key] = rec;
  await a.update({ "system.wanted": map });
  if (applyHeat) {
    await adjustHeat(key, EVIDENCE_KINDS[entry.kind]?.defaultHeat ?? 1, `Улика (${EVIDENCE_KINDS[entry.kind]?.label}): ${cleanText}`, { actor: a, professional });
  }
  return entry;
}

export async function toggleEvidence(regionKey, evidenceId, actor = null) {
  if (!game.user.isGM) return null;
  const a = resolveWantedActor(actor);
  if (!a) return null;
  const key = normalizeWantedRegion(regionKey);
  const map = actorWantedMap(a);
  const ev = map[key]?.evidence?.find(e => e.id === evidenceId);
  if (!ev) return null;
  ev.active = !ev.active;
  await a.update({ "system.wanted": map });
  return ev;
}

export async function deleteEvidence(regionKey, evidenceId, actor = null) {
  if (!game.user.isGM) return false;
  const a = resolveWantedActor(actor);
  if (!a) return false;
  const key = normalizeWantedRegion(regionKey);
  const map = actorWantedMap(a);
  if (!map[key]?.evidence) return false;
  map[key].evidence = map[key].evidence.filter(e => e.id !== evidenceId);
  await a.update({ "system.wanted": map });
  return true;
}

/**
 * Просканировать персонажа (или партию, если actor не передан) и его владения на контрабанду,
 * Потайные карманы, Тайник и Притон контрабандистов.
 */
export function scanPartyContraband(actor = null) {
  const single = resolveWantedActor(actor);
  const targets = single ? [single] : partyActors();
  const carriers = [];
  let totalItems = 0;
  let allHavePocket = true;
  for (const a of targets) {
    const items = actorContrabandItems(a);
    if (!items.length) continue;
    const hasPocket = actorHasHiddenPocket(a);
    if (!hasPocket) allHavePocket = false;
    totalItems += items.length;
    carriers.push({
      actorId: a.id,
      actorName: a.name,
      hasPocket,
      items: items.map(i => ({ id: i.id, name: i.name, qty: i.system?.quantity ?? 1 }))
    });
  }
  // Связка с владениями: учитываем владения, к которым привязан персонаж (либо общие без привязки)
  const allEstates = ccEnabled("propertyHoldings")
    ? (game.actors?.filter(a => a.type === "estate") ?? [])
    : [];
  const estates = single
    ? allEstates.filter(e => {
        const owners = Array.isArray(e.system?.owners) ? e.system.owners.filter(Boolean) : [];
        return !owners.length || owners.includes(single.uuid);
      })
    : allEstates;
  const hasHiddenCache = estates.some(e => !!e.system?.derived?.hasHiddenCache);
  const hasSmugglersDen = estates.some(e => !!e.system?.derived?.hasSmugglersDen);
  const exposed = totalItems > 0 && !hasHiddenCache && !allHavePocket;
  return {
    carriers,
    totalItems,
    hasHiddenCache,
    hasSmugglersDen,
    exposed,
    auditBonus: exposed ? 3 : 0,
    carrierSearchBonus: totalItems > 0 ? 1 : 0
  };
}

/**
 * Аудит безопасности (начало сессии): сканирует личные улики и контрабанду персонажа, бросает расследование властей
 * и отправляет ГМу карточку с 1-клик кнопками повышения личной Дурной славы (+1 или +0,5 Профессионалы).
 */
export async function runSecurityAudit(regionKey = null, { actor = null, actorUuid = null, authorityBase = null, dc = 15, skipDialog = false } = {}) {
  if (!game.user.isGM) return refuse("Аудит безопасности проводит только ведущий.");
  const a = resolveWantedActor(actor ?? actorUuid) ?? defaultWantedActor();
  if (!a) return refuse("Выберите персонажа для проведения аудита безопасности.");
  const key = normalizeWantedRegion(regionKey);
  const rw = regionWanted(key, a);
  const activeEv = rw.evidence.filter(e => e.active);
  const scan = scanPartyContraband(a);

  let base = Number(authorityBase);
  let targetDc = Number(dc) || 15;
  if (!skipDialog || !Number.isFinite(base)) {
    const content = await renderTemplate("systems/vedmak/templates/dialog/wanted/security-audit.hbs", {
      actorName: a.name,
      regionLabel: rw.label,
      heat: rw.heat,
      heatLabel: rw.info.label,
      hasEvidence: activeEv.length > 0,
      activeEvidence: activeEv.map(e => ({ kindLabel: EVIDENCE_KINDS[e.kind]?.label ?? "Улика", text: e.text })),
      totalItems: scan.totalItems,
      carriersSummary: scan.carriers.map(c => `${c.actorName}: ${c.items.map(i => i.name).join(", ")}`).join("; "),
      hasHiddenCache: scan.hasHiddenCache,
      auditBonus: scan.auditBonus,
      targetDc
    });

    const picked = await DialogV2.wait({
      window: { title: `Аудит безопасности — ${a.name} (${rw.label})`, icon: "fa-solid fa-magnifying-glass" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 500 },
      content,
      buttons: [
        {
          action: "roll", label: "Провести аудит", default: true,
          callback: (e, btn) => ({
            base: Number(btn.form.elements.preset.value) || 15,
            dc: Number(btn.form.elements.dc.value) || 15
          })
        },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return null;
    base = picked.base;
    targetDc = picked.dc;
  }

  const d = await rollD10();
  const evBonus = Math.min(4, activeEv.length);
  const totalBonus = scan.auditBonus + evBonus;
  const total = d.fumble ? Math.max(0, base + totalBonus - d.fumbleValue) : base + totalBonus + d.rollValue;
  const success = total > targetDc;

  const cardContent = await renderTemplate("systems/vedmak/templates/dialog/wanted/security-audit-card.hbs", {
    actorUuid: a.uuid,
    actorName: a.name,
    regionKey: key,
    regionLabel: rw.label,
    heat: rw.heat,
    base,
    evBonus,
    activeEvCount: activeEv.length,
    auditBonus: scan.auditBonus,
    rollText: d.fumble ? `−${d.fumbleValue} провал` : String(d.rollValue),
    total,
    targetDc,
    outcomeClass: success ? "bad" : "ok",
    outcomeText: success ? "Власти вышли на след!" : "След потерян",
    totalItems: scan.totalItems,
    carriersList: scan.carriers.map(c => `${c.actorName} (${c.items.length})`).join(", "),
    hasHiddenCache: scan.hasHiddenCache
  });

  const msg = await ChatMessage.create({
    content: cardContent,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Аудит безопасности" },
    flags: { [SYSTEM_ID]: { wantedAudit: { actorUuid: a.uuid, region: key, total, dc: targetDc, success, auditBonus: scan.auditBonus, contrabandCount: scan.totalItems } } }
  });
  return { total, dc: targetDc, success, scan, activeEvidence: activeEv.length, message: msg };
}

/** Выслать карателей: шёпот-шпаргалка ГМу + открытие EncounterBuilder с фильтром по уровню розыска персонажа. */
export async function dispatchEnforcers(regionKey = null, actor = null) {
  if (!game.user.isGM) return refuse("Высылать карателей может только ведущий.");
  const a = resolveWantedActor(actor) ?? defaultWantedActor();
  const rw = regionWanted(regionKey, a);
  const info = rw.info;
  const content = await renderTemplate("systems/vedmak/templates/dialog/wanted/enforcers-card.hbs", {
    actorName: a?.name ?? "",
    forces: info.forces,
    regionLabel: rw.label,
    level: info.level,
    heatLabel: info.label,
    effect: info.effect,
    bribeHint: info.bribeHint
  });
  await ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Розыск" }
  });
  // Аудит R3 (UI-1): стили редких окон подгружаются до открытия конструктора встреч
  const [{ openEncounterBuilder }, { ensureRareCss }] = await Promise.all([
    import("../apps/encounter-builder.mjs"), import("../apps/lazy-ui.mjs")]);
  await ensureRareCss();
  return openEncounterBuilder({ query: info.searchHint, monsterClass: "humanoid" });
}

/* --------------------- 4 действия снижения Дурной славы --------------------- */

/** 1. «Призрак» (исчезновение): 1d6 дней изоляции → −1 личной Дурной славы + кнопка промотки Календаря. */
export async function heatActionGhost(regionKey = null, { actor = null } = {}) {
  if (!game.user.isGM) return refuse("Выполнять снижение Дурной славы может ведущий.");
  const key = normalizeWantedRegion(regionKey);
  let hero = resolveWantedActor(actor);
  if (!hero) {
    const party = partyActors();
    if (!party.length) return refuse("Нет персонажей партии для действия «Призрак».");
    if (party.length === 1) hero = party[0];
    else {
      const id = await DialogV2.prompt({
        window: { title: "«Призрак» — кто залёг на дно?", icon: "fa-solid fa-ghost" },
        content: `<div class="form-group"><label>Персонаж</label><select name="actorId">${party.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}</select></div>`,
        ok: { label: "Залечь на дно", callback: (e, btn) => btn.form.elements.actorId.value },
        rejectClose: false
      });
      if (!id) return null;
      hero = game.actors.get(id);
    }
  }
  if (!hero) return null;
  const roll = await new Roll("1d6").evaluate();
  const days = Math.max(1, Number(roll.total) || 1);
  await adjustHeat(key, -1, `Залёг на дно («Призрак»): ${days} дн. изоляции`, { actor: hero, silent: true });
  const rw = regionWanted(key, hero);
  await utilPostCard(hero, `Снижение славы: «Призрак» (${rw.label})`,
    `<p><b>${esc(hero.name)}</b> залёг на дно на <b>${days} дн.</b> (1d6) — личная Дурная слава снижена на <b>−1</b> (теперь <b>${rw.heat}</b>, ${esc(rw.info.label)}).</p>`
    + `<div class="vd-chat-acts"><button type="button" class="vd-chat-btn vd-gm-only" data-vedmak="wantedAdvanceDays" data-days="${days}">Промотать Календарь (+${days} дн.)</button></div>`,
    { icon: "fa-solid fa-ghost", flags: { [SYSTEM_ID]: { wantedGhost: { actorUuid: hero.uuid, region: key, days } } } });
  return { days, heat: rw.heat };
}

/** 2. «Подкупить свидетелей»: 50–100 кр., Знание улиц СЛ 16 → снимает улику-свидетеля персонажа. */
export async function heatActionBribeWitness(regionKey = null, { actor = null, crowns = 75, evidenceId = "", skipDialog = false } = {}) {
  const key = normalizeWantedRegion(regionKey);
  const explicitActor = resolveWantedActor(actor);
  const allParty = partyActors();
  const party = game.user.isGM ? allParty : allParty.filter(a => a.isOwner);
  let hero = explicitActor ?? party[0] ?? null;
  const rw = regionWanted(key, hero);
  const witnesses = rw.evidence.filter(e => e.active && e.kind === "witness");
  let pay = Number(crowns) || 75;
  let evId = evidenceId || witnesses[0]?.id || "";

  if (!skipDialog) {
    const pool = explicitActor ? [explicitActor] : party;
    if (!pool.length) return refuse("Нет принадлежащего вам персонажа для проверки Знания улиц.");
    const content = await renderTemplate("systems/vedmak/templates/dialog/wanted/bribe-witness.hbs", {
      party: pool.map(a => ({ id: a.id, name: a.name, crowns: a.system.money?.crowns ?? 0 })),
      hasWitnesses: witnesses.length > 0,
      witnesses: witnesses.map(w => ({ id: w.id, text: w.text }))
    });
    const picked = await DialogV2.wait({
      window: { title: "Подкупить свидетелей (СЛ 16)", icon: "fa-solid fa-coins" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content,
      buttons: [
        { action: "ok", label: "Подкупить и бросить СЛ 16", default: true,
          callback: (e, btn) => ({
            actorId: btn.form.elements.actorId.value,
            crowns: Math.max(0, Number(btn.form.elements.crowns.value) || 75),
            evId: btn.form.elements.evId?.value ?? ""
          }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return null;
    hero = game.actors.get(picked.actorId);
    pay = picked.crowns;
    evId = picked.evId;
  }
  if (!hero) return null;
  if (!hero.isOwner && !game.user.isGM) return refuse(`Нет прав на персонажа «${hero.name}».`);
  if (!game.user.isGM && !game.users.activeGM) return refuse("Для этого действия нужен ведущий в игре.");
  if (!game.user.isGM && pay < 50) return refuse("Минимальная сумма подкупа свидетелей — 50 кр.");
  const have = hero.system.money?.crowns ?? 0;
  if (have < pay) return refuse(`У «${hero.name}» недостаточно крон (нужно ${pay}, есть ${have}).`);

  const nonce = foundry.utils.randomID();
  const res = await hero.rollSkill("streetwise", {
    dc: 16,
    skipDialog: !!skipDialog,
    subtitle: `Подкуп свидетелей (${pay} кр.)`,
    flags: { wantedCheck: { kind: "bribe", region: key, skill: "streetwise", nonce, evId, pay } }
  });
  if (!res) return null;

  const ok = Boolean(res.success);
  if (game.user.isGM) {
    const curCrowns = hero.system.money?.crowns ?? 0;
    if (curCrowns < pay) return refuse(`У «${hero.name}» недостаточно крон (нужно ${pay}, есть ${curCrowns}).`);
    await hero.update({ "system.money.crowns": curCrowns - pay });
    if (ok && evId) {
      const ev = regionWanted(key, hero).evidence.find(e => e.id === evId);
      if (ev?.active && ev.kind === "witness") await toggleEvidence(key, evId, hero);
    }
  } else {
    const commit = await asGM("wantedHeatActionCommit", { kind: "bribe", region: key, heroUuid: hero.uuid, evId, pay, nonce });
    if (!commit?.committed) return null;
  }
  await utilPostCard(hero, "Подкуп свидетелей",
    `<p>${esc(hero.name)} потратил <b>${pay} кр.</b> · Знание улиц: <b>${res.total}</b> против СЛ 16 → <b>${ok ? "Свидетели замолчали (улика снята)" : "Свидетели не убеждены — кроны потрачены впустую"}</b>.</p>`,
    { icon: "fa-solid fa-coins" });
  return { ok, total: res.total, spent: pay };
}

/** 3. «Связной» (подчистить дела): 500+ кр., Знание улиц СЛ 18 → −1 личной Дурной славы. */
export async function heatActionFixer(regionKey = null, { actor = null, crowns = 500, skipDialog = false } = {}) {
  const key = normalizeWantedRegion(regionKey);
  const explicitActor = resolveWantedActor(actor);
  const allParty = partyActors();
  const party = game.user.isGM ? allParty : allParty.filter(a => a.isOwner);
  let hero = explicitActor ?? party[0] ?? null;
  let pay = Number(crowns) || 500;
  if (!skipDialog) {
    const pool = explicitActor ? [explicitActor] : party;
    if (!pool.length) return refuse("Нет принадлежащего вам персонажа для проверки Знания улиц.");
    const content = await renderTemplate("systems/vedmak/templates/dialog/wanted/fixer.hbs", {
      party: pool.map(a => ({ id: a.id, name: a.name, crowns: a.system.money?.crowns ?? 0 }))
    });
    const picked = await DialogV2.wait({
      window: { title: "Связной: подчистить дела (СЛ 18)", icon: "fa-solid fa-user-secret" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content,
      buttons: [
        { action: "ok", label: "Заплатить и бросить СЛ 18", default: true,
          callback: (e, btn) => ({ actorId: btn.form.elements.actorId.value, crowns: Math.max(0, Number(btn.form.elements.crowns.value) || 500) }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return null;
    hero = game.actors.get(picked.actorId);
    pay = picked.crowns;
  }
  if (!hero) return null;
  if (!hero.isOwner && !game.user.isGM) return refuse(`Нет прав на персонажа «${hero.name}».`);
  if (!game.user.isGM && !game.users.activeGM) return refuse("Для этого действия нужен ведущий в игре.");
  if (!game.user.isGM && pay < 500) return refuse("Минимальная оплата связному — 500 кр.");
  const have = hero.system.money?.crowns ?? 0;
  if (have < pay) return refuse(`У «${hero.name}» недостаточно крон (нужно ${pay}, есть ${have}).`);

  const nonce = foundry.utils.randomID();
  const res = await hero.rollSkill("streetwise", {
    dc: 18,
    skipDialog: !!skipDialog,
    subtitle: `Связной (${pay} кр.)`,
    flags: { wantedCheck: { kind: "fixer", region: key, skill: "streetwise", nonce, pay } }
  });
  if (!res) return null;

  const ok = Boolean(res.success);
  if (game.user.isGM) {
    const curCrowns = hero.system.money?.crowns ?? 0;
    if (curCrowns < pay) return refuse(`У «${hero.name}» недостаточно крон (нужно ${pay}, есть ${curCrowns}).`);
    await hero.update({ "system.money.crowns": curCrowns - pay });
    if (ok) await adjustHeat(key, -1, `Связной подчистил дела (${hero.name}, ${pay} кр.)`, { actor: hero, silent: true });
  } else {
    const commit = await asGM("wantedHeatActionCommit", { kind: "fixer", region: key, heroUuid: hero.uuid, pay, nonce });
    if (!commit?.committed) return null;
  }
  await utilPostCard(hero, "Связной (подчистка дел)",
    `<p>${esc(hero.name)} заплатил <b>${pay} кр.</b> · Знание улиц: <b>${res.total}</b> против СЛ 18 → <b>${ok ? "Успех! Личная Дурная слава −1." : "Провал — дела остались в архивах."}</b></p>`,
    { icon: "fa-solid fa-user-secret" });
  return { ok, total: res.total, spent: pay };
}

/** 4. «Жертвенный агнец»: Обман / Выступление СЛ 20 → успех −1 личной славы, ПРОВАЛ +1 славы! */
export async function heatActionScapegoat(regionKey = null, { actor = null, skill = "deceit", skipDialog = false } = {}) {
  const key = normalizeWantedRegion(regionKey);
  const explicitActor = resolveWantedActor(actor);
  const allParty = partyActors();
  const party = game.user.isGM ? allParty : allParty.filter(a => a.isOwner);
  let hero = explicitActor ?? party[0] ?? null;
  let sk = skill;
  if (!skipDialog) {
    const pool = explicitActor ? [explicitActor] : party;
    if (!pool.length) return refuse("Нет принадлежащего вам персонажа для проверки.");
    const content = await renderTemplate("systems/vedmak/templates/dialog/wanted/scapegoat.hbs", {
      party: pool.map(a => ({ id: a.id, name: a.name }))
    });
    const picked = await DialogV2.wait({
      window: { title: "Жертвенный агнец (СЛ 20)", icon: "fa-solid fa-masks-theater" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content,
      buttons: [
        { action: "ok", label: "Подставить (СЛ 20)", default: true,
          callback: (e, btn) => ({ actorId: btn.form.elements.actorId.value, skill: btn.form.elements.skill.value }) },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!picked || picked === "cancel") return null;
    hero = game.actors.get(picked.actorId);
    sk = picked.skill;
  }
  if (!hero) return null;
  if (!hero.isOwner && !game.user.isGM) return refuse(`Нет прав на персонажа «${hero.name}».`);
  if (!game.user.isGM && !game.users.activeGM) return refuse("Для этого действия нужен ведущий в игре.");
  sk = sk === "performance" ? "performance" : "deceit";
  const nonce = foundry.utils.randomID();
  const res = await hero.rollSkill(sk, {
    dc: 20,
    skipDialog: !!skipDialog,
    subtitle: "Жертвенный агнец",
    flags: { wantedCheck: { kind: "scapegoat", region: key, skill: sk, nonce } }
  });
  if (!res) return null;
  const ok = Boolean(res.success);
  if (game.user.isGM) {
    await adjustHeat(key, ok ? -1 : 1,
      ok ? `Подстава удалась («Жертвенный агнец», ${hero.name})` : `Провал подставы («Жертвенный агнец», ${hero.name}) → +1 славы`,
      { actor: hero, silent: true });
  } else {
    const commit = await asGM("wantedHeatActionCommit", { kind: "scapegoat", region: key, heroUuid: hero.uuid, nonce });
    if (!commit?.committed) return null;
  }
  await utilPostCard(hero, "Жертвенный агнец",
    `<p>${esc(hero.name)} (${sk === "deceit" ? "Обман" : "Выступление"}): <b>${res.total}</b> против СЛ 20 → <b>${ok ? "Успех! Вина свалена на другого (Дурная слава −1)." : "ПРОВАЛ! Власти раскрыли подставу (Дурная слава +1)!"}</b></p>`,
    { icon: "fa-solid fa-masks-theater" });
  return { ok, total: res.total, delta: ok ? -1 : 1 };
}

/**
 * Обработка риска продажи контрабанды (`clean` | `standard` | `dirty`) — вызывается из `storage.mjs` после продажи.
 */
export async function handleContrabandSaleRisk({ itemName, payout, dealMode = "standard", regionKey = null, heroName = "", actorUuid = "" }) {
  if (!ccEnabled("wantedHeat")) return null;
  const key = normalizeWantedRegion(regionKey);
  if (dealMode === "clean") return { delta: 0, mode: "clean" };
  if (dealMode === "dirty") {
    if (game.user.isGM) {
      const a = resolveWantedActor(actorUuid);
      if (a) await adjustHeat(key, 1, `Грязная сделка контрабандой: «${itemName}» (${payout} кр.)`, { actor: a });
    } else {
      await asGM("wantedContrabandDirty", { regionKey: key, itemName, payout, heroName, actorUuid });
    }
    return { delta: 1, mode: "dirty" };
  }
  // standard: отправить ГМу карточку немедленной проверки расследования
  const payload = { regionKey: key, itemName, payout, heroName, actorUuid };
  if (game.user.isGM) await postContrabandStandardNotice(payload);
  else await asGM("wantedContrabandStandard", payload);
  return { delta: 0, mode: "standard" };
}

async function postContrabandStandardNotice({ regionKey, itemName, payout, heroName, actorUuid = "" }) {
  const key = normalizeWantedRegion(regionKey);
  const content = await renderTemplate("systems/vedmak/templates/dialog/wanted/contraband-notice-card.hbs", {
    regionKey: key,
    regionLabel: regionLabel(key),
    actorUuid,
    heroName,
    itemName,
    payout
  });
  await ChatMessage.create({
    content,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Чёрный рынок" }
  });
}

async function findVerifiedWantedCheck({ userId, hero, kind, region, nonce, minDc }) {
  if (!nonce || !hero || CONSUMED_WANTED_CHECKS.has(nonce)) return null;
  const allowedSkills = WANTED_KIND_SKILLS[kind];
  if (!allowedSkills?.length) return null;
  const matchSkillForCheck = (wf, chk) => {
    const title = String(chk?.title ?? "").trim();
    if (wf?.skill && !allowedSkills.includes(wf.skill)) return null;
    const candidates = wf?.skill ? [wf.skill] : allowedSkills;
    for (const sk of candidates) {
      const label = SKILLS[sk]?.label;
      if (label && title === label) return sk;
    }
    return null;
  };
  const m = await findRecentMessage(msg => {
    if ((msg.author?.id ?? msg.user?.id) !== userId) return false;
    if (!msg.rolls?.length || msg.speaker?.actor !== hero.id) return false;
    if (msg.getFlag(SYSTEM_ID, "wantedCheckUsed")) return false;
    const wf = msg.flags?.vedmak?.wantedCheck;
    const chk = msg.flags?.vedmak?.check;
    if (!wf || !chk) return false;
    if (wf.kind !== kind || wf.region !== region || wf.nonce !== nonce) return false;
    if (!matchSkillForCheck(wf, chk)) return false;
    return Number(chk.dc ?? 0) >= minDc;
  });
  if (!m || CONSUMED_WANTED_CHECKS.has(nonce) || m.getFlag(SYSTEM_ID, "wantedCheckUsed")) return null;
  const wf = m.flags.vedmak.wantedCheck;
  const chk = m.flags.vedmak.check;
  const matchedSkill = matchSkillForCheck(wf, chk);
  if (!matchedSkill) return null;
  const rawBase = hero.system?.skills?.[matchedSkill]?.base;
  const verifyOpts = { expectedDc: minDc };
  if (Number.isFinite(Number(rawBase))) {
    verifyOpts.expectedBase = Number(rawBase);
    verifyOpts.maxExtraMod = 15 + Math.max(0, Number(hero.system?.luck?.max) || 0);
  }
  const realTotal = verifiedCheckTotal(m, chk, verifyOpts);
  if (realTotal === null || !Number.isFinite(realTotal)) return null;
  return { msg: m, check: chk, wantedCheck: wf, realTotal };
}

export async function handleWantedHeatActionCommit({ kind, region, heroUuid, evId = "", pay = 0, nonce }, userId) {
  const user = game.users.get(userId);
  const hero = resolveActor(heroUuid);
  const key = normalizeWantedRegion(region);
  if (!user || !hero || !userOwnsAny(userId, hero)) return null;
  const minDc = kind === "bribe" ? 16 : (kind === "fixer" ? 18 : (kind === "scapegoat" ? 20 : (kind === "magic" ? 16 : 99)));
  if (minDc === 99) return null;
  const verified = await findVerifiedWantedCheck({ userId, hero, kind, region: key, nonce, minDc });
  if (!verified?.check || !verified.msg) {
    notifyUser(userId, "Не найдена подтверждённая проверка для действия розыска.", "warn");
    return null;
  }
  const { msg, check: chk, wantedCheck: wf = {}, realTotal } = verified;
  const effectiveDc = Math.max(minDc, Number(chk.dc) || minDc);
  const ok = realTotal > effectiveDc;

  const markCheckUsed = async () => {
    CONSUMED_WANTED_CHECKS.add(nonce);
    if (CONSUMED_WANTED_CHECKS.size > 200) {
      CONSUMED_WANTED_CHECKS.delete(CONSUMED_WANTED_CHECKS.values().next().value);
    }
    await msg.setFlag(SYSTEM_ID, "wantedCheckUsed", true);
  };

  if (kind === "bribe" || kind === "fixer") {
    const minCost = user.isGM ? 0 : (kind === "bribe" ? 50 : 500);
    const rawCost = Math.max(0, Math.floor(Number(wf.pay ?? pay) || 0));
    if (!user.isGM && rawCost < minCost) {
      notifyUser(userId, `Минимальная оплата для этого действия — ${minCost} кр.`, "warn");
      return null;
    }
    const cost = Math.max(minCost, rawCost);
    const targetEvId = String(wf.evId ?? evId ?? "");
    const curCrowns = Number(hero.system?.money?.crowns ?? 0);
    if (cost > 0 && curCrowns < cost) {
      notifyUser(userId, `У «${hero.name}» недостаточно крон (нужно ${cost}, есть ${curCrowns}).`, "warn");
      return null;
    }
    await markCheckUsed();
    if (cost > 0) {
      await hero.update({ "system.money.crowns": curCrowns - cost });
    }
    try {
      if (kind === "bribe") {
        if (ok && targetEvId) {
          const ev = regionWanted(key, hero).evidence.find(e => e.id === targetEvId);
          if (ev?.active && ev.kind === "witness") await toggleEvidence(key, targetEvId, hero);
        }
      } else if (ok) {
        await adjustHeat(key, -1, `Связной подчистил дела (${hero.name}, ${cost} кр.)`, { actor: hero, silent: true });
      }
    } catch (err) {
      if (cost > 0) await hero.update({ "system.money.crowns": (Number(hero.system?.money?.crowns ?? 0)) + cost }).catch(() => {});
      throw err;
    }
    return { ok, committed: true, spent: cost };
  }
  if (kind === "scapegoat") {
    await markCheckUsed();
    await adjustHeat(key, ok ? -1 : 1,
      ok ? `Подстава удалась («Жертвенный агнец», ${hero.name})` : `Провал подставы («Жертвенный агнец», ${hero.name}) → +1 славы`,
      { actor: hero, silent: true });
    return { ok, committed: true };
  }
  if (kind === "magic") {
    await markCheckUsed();
    if (!ok) {
      await adjustHeat(key, 1, `Магический остаток выдан проверкой (${hero.name}: ${realTotal} ≤ 16)`, { actor: hero });
    }
    return { ok, committed: true };
  }
  return null;
}

export async function handleWantedContrabandDirty({ regionKey, itemName, payout, heroName, actorUuid = "" }, userId) {
  const a = resolveWantedActor(actorUuid);
  if (!a) return;
  if (userId && !userOwnsAny(userId, a)) return;
  await adjustHeat(regionKey, 1, `Грязная сделка контрабандой: «${itemName}» (${payout} кр., ${heroName || a.name})`, { actor: a });
}

export async function handleWantedContrabandStandard(payload, userId) {
  const a = resolveWantedActor(payload?.actorUuid);
  if (userId && !userOwnsAny(userId, a)) return;
  await postContrabandStandardNotice(payload);
}

export async function handleWantedAdjustHeat(_message, button) {
  if (!game.user.isGM) return refuse("Изменять Дурную славу может только ведущий.");
  const region = normalizeWantedRegion(button.dataset.region);
  const actor = resolveWantedActor(button.dataset.actorUuid) ?? defaultWantedActor();
  if (!actor) return refuse("Не найден персонаж для изменения Дурной славы.");
  const delta = Number(button.dataset.delta) || 1;
  const reason = button.dataset.reason || "Проверка розыска";
  await adjustHeat(region, delta, reason, { actor });
  button.dataset.done = "1";
  button.disabled = true;
  button.textContent = "✓ Применено";
}

export async function handleWantedAdvanceDays(_message, button) {
  if (!game.user.isGM) return refuse("Двигать время мира может только ведущий.");
  const days = Math.max(1, Number(button.dataset.days) || 1);
  await game.time.advance(days * 86400);
  button.dataset.done = "1";
  button.disabled = true;
  button.textContent = `✓ +${days} дн.`;
}

export async function handleWantedContrabandAudit(_message, button) {
  if (!game.user.isGM) return refuse("Аудит проводит только ведущий.");
  const actor = resolveWantedActor(button.dataset.actorUuid) ?? defaultWantedActor();
  await runSecurityAudit(normalizeWantedRegion(button.dataset.region), { actor });
}
