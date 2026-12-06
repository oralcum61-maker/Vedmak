// Модуль #2 «Дурная слава, розыск и чёрный рынок» (Wanted / Heat & Black Market, Adalwulf of Aedirn).
// Региональная шкала Дурной славы 0..5 (с шагом 0,5), живой реестр улик, аудит безопасности начала сессии,
// сканирование контрабанды + Тайника/Притона владения (Волна 3), спавн карателей через EncounterBuilder,
// 4 интерактивных действия снижения славы и интеграция со скупщиками (fence: 70% / 100% Гавенкары).

import { SYSTEM_ID, esc, refuse, partyActors, postCard as utilPostCard } from "../util.mjs";
import { asGM, registerGMHandler, resolveActor, userOwnsAny, notifyUser } from "../core/sockets.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { rollD10 } from "../dice/check.mjs";
import { ccEnabled, actorContrabandItems, actorHasHiddenPocket } from "../config/campaign-chronicles.mjs";
import { openEncounterBuilder } from "../apps/encounter-builder.mjs";
import { isHavekarChampion } from "./contracts.mjs";

const { DialogV2 } = foundry.applications.api;
const CONSUMED_WANTED_CHECKS = new Set();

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

export const WANTED_REGIONS = [
  { key: "novigrad",      label: "Новиград" },
  { key: "redania",       label: "Редания" },
  { key: "temeria",       label: "Темерия" },
  { key: "velen",         label: "Велен" },
  { key: "nilfgaard",     label: "Нильфгаард" },
  { key: "skellige",      label: "Скеллиге" },
  { key: "toussaint",     label: "Туссент" },
  { key: "mahakam",       label: "Махакам" },
  { key: "kaedwen",       label: "Каэдвен" },
  { key: "aedirn",        label: "Аэдирн" },
  { key: "kovir",         label: "Ковир" },
  { key: "cintra",        label: "Цинтра" },
  { key: "dol_blathanna", label: "Доль Блатанна" }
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

/** Определить текущий регион розыска партии (из карты Континента или настройки `region`). */
export function detectCurrentWantedRegion() {
  try {
    const pos = game.vedmakMap?.getPartyPosition?.();
    const mapRealm = String(pos?.realm?.id ?? pos?.realmId ?? "").trim().toLowerCase();
    if (mapRealm && WANTED_REGIONS.some(r => r.key === mapRealm)) return mapRealm;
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

export function regionLabel(regionKey) {
  return WANTED_REGIONS.find(r => r.key === regionKey)?.label ?? regionKey;
}

/** Прочитать полное состояние розыска мира. */
export function wantedState() {
  try {
    const raw = game.settings.get(SYSTEM_ID, "wantedState");
    if (raw && typeof raw === "object") {
      return { regions: foundry.utils.deepClone(raw.regions ?? {}) };
    }
  } catch { /* fallback */ }
  return { regions: {} };
}

export async function saveWantedState(state) {
  if (!game.user.isGM) return;
  await game.settings.set(SYSTEM_ID, "wantedState", { regions: state?.regions ?? {} });
}

/** Запись региона розыска (с безопасными умолчаниями). */
export function regionWanted(regionKey = null) {
  const key = regionKey || detectCurrentWantedRegion();
  const st = wantedState();
  const rec = st.regions[key] ?? { heat: 0, evidence: [], history: [] };
  const heat = clampHeat(rec.heat);
  const info = heatLevelInfo(heat);
  return {
    region: key,
    label: regionLabel(key),
    heat,
    level: info.level,
    info,
    evidence: Array.isArray(rec.evidence) ? rec.evidence : [],
    history: Array.isArray(rec.history) ? rec.history : []
  };
}

/** Краткая сводка по Дурной славе текущего региона (для GmScreen и лавок). */
export function currentRegionHeat(regionKey = null) {
  if (!ccEnabled("wantedHeat")) {
    return { enabled: false, region: "novigrad", label: "Новиград", heat: 0, level: 0, info: HEAT_LEVELS[0] };
  }
  const rw = regionWanted(regionKey);
  return { enabled: true, region: rw.region, label: rw.label, heat: rw.heat, level: rw.level, info: rw.info };
}

/**
 * Модификаторы лавки от Дурной славы и Чёрного рынка (вызывается из storage.mjs / loot-sheet.mjs).
 * При выключенном `wantedHeat` возвращает нейтральные значения (0 влияния на RAW).
 */
export function wantedShopModifiers(storage, regionKey = null) {
  if (!ccEnabled("wantedHeat")) {
    return {
      enabled: false, heat: 0, level: 0, info: HEAT_LEVELS[0], region: "", regionLabel: "",
      markupMult: 1, refuse: false, isFence: false, contrabandBuybackPct: 50, havekarBonus: false
    };
  }
  const isFence = storage?.system?.shopProfile === "fence";
  const cur = regionWanted(regionKey);
  const havekarBonus = isFence && isHavekarChampion();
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
    havekarBonus
  };
}

/** Изменить Дурную славу региона (с шагом 0,5; поддерживает Множитель профессионализма ×0.5). */
export async function adjustHeat(regionKey, delta, reason = "", { professional = false, silent = false } = {}) {
  if (!game.user.isGM) return refuse("Изменять Дурную славу может только ведущий.");
  const key = regionKey || detectCurrentWantedRegion();
  const st = wantedState();
  const rec = st.regions[key] ?? { heat: 0, evidence: [], history: [] };
  const prev = clampHeat(rec.heat);
  const rawDelta = Number(delta) || 0;
  const effDelta = professional && rawDelta > 0 ? Math.round(rawDelta * 0.5 * 2) / 2 : Math.round(rawDelta * 2) / 2;
  const next = clampHeat(prev + effDelta);
  rec.heat = next;
  const dateLabel = game.vedmak?.calendar?.formatDate?.()?.dateLabel ?? "";
  rec.history ??= [];
  rec.history.unshift({
    id: foundry.utils.randomID(),
    delta: Math.round((next - prev) * 10) / 10,
    reason: reason || (effDelta > 0 ? "Рост Дурной славы" : "Снижение Дурной славы"),
    date: dateLabel
  });
  rec.history = rec.history.slice(0, 30);
  st.regions[key] = rec;
  await saveWantedState(st);

  if (!silent && next !== prev) {
    const info = heatLevelInfo(next);
    const sign = effDelta > 0 ? `+${effDelta}` : `${effDelta}`;
    await utilPostCard(null, `Дурная слава: ${regionLabel(key)}`,
      `<p><b>${esc(regionLabel(key))}</b>: ${prev} → <b>${next}</b> (${sign}) · <b>Ур. ${info.level} — ${esc(info.label)}</b>.</p>`
      + (reason ? `<p class="hint">${esc(reason)}</p>` : "")
      + (info.level > 0 ? `<p><small>Силы преследования: <b>${esc(info.forces)}</b>. ${esc(info.effect)}</small></p>` : ""),
      { icon: "fa-solid fa-fire" });
  }
  return regionWanted(key);
}

/** Добавить улику в живой реестр региона (опционально сразу поднять Дурную славу). */
export async function addEvidence(regionKey, { text, kind = "witness", note = "", applyHeat = false, professional = false } = {}) {
  if (!game.user.isGM) return refuse("Вести реестр улик может только ведущий.");
  const key = regionKey || detectCurrentWantedRegion();
  const cleanText = String(text ?? "").trim();
  if (!cleanText) return null;
  const st = wantedState();
  const rec = st.regions[key] ?? { heat: 0, evidence: [], history: [] };
  rec.evidence ??= [];
  const entry = {
    id: foundry.utils.randomID(),
    text: cleanText,
    kind: EVIDENCE_KINDS[kind] ? kind : "witness",
    active: true,
    createdAt: game.time?.worldTime ?? 0,
    date: game.vedmak?.calendar?.formatDate?.()?.dateLabel ?? "",
    note: String(note ?? "").trim()
  };
  rec.evidence.unshift(entry);
  st.regions[key] = rec;
  await saveWantedState(st);
  if (applyHeat) {
    await adjustHeat(key, EVIDENCE_KINDS[entry.kind]?.defaultHeat ?? 1, `Улика (${EVIDENCE_KINDS[entry.kind]?.label}): ${cleanText}`, { professional });
  }
  return entry;
}

export async function toggleEvidence(regionKey, evidenceId) {
  if (!game.user.isGM) return null;
  const key = regionKey || detectCurrentWantedRegion();
  const st = wantedState();
  const ev = st.regions[key]?.evidence?.find(e => e.id === evidenceId);
  if (!ev) return null;
  ev.active = !ev.active;
  await saveWantedState(st);
  return ev;
}

export async function deleteEvidence(regionKey, evidenceId) {
  if (!game.user.isGM) return false;
  const key = regionKey || detectCurrentWantedRegion();
  const st = wantedState();
  if (!st.regions[key]?.evidence) return false;
  st.regions[key].evidence = st.regions[key].evidence.filter(e => e.id !== evidenceId);
  await saveWantedState(st);
  return true;
}

/**
 * Просканировать отряд и владения партии (Волна 3) на контрабанду, Потайные карманы, Тайник и Притон контрабандистов.
 */
export function scanPartyContraband() {
  const party = partyActors();
  const carriers = [];
  let totalItems = 0;
  let allHavePocket = true;
  for (const a of party) {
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
  // Связка с Волной 3 (Владения — актёр estate): Тайник и Притон контрабандистов
  const estates = ccEnabled("propertyHoldings")
    ? (game.actors?.filter(a => a.type === "estate") ?? [])
    : [];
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
 * Аудит безопасности (начало сессии): сканирует улики и контрабанду, бросает расследование властей (Инт + Внимание)
 * и отправляет ГМу карточку с 1-клик кнопками повышения Дурной славы (+1 или +0,5 Профессионалы).
 */
export async function runSecurityAudit(regionKey = null, { authorityBase = null, dc = 15, skipDialog = false } = {}) {
  if (!game.user.isGM) return refuse("Аудит безопасности проводит только ведущий.");
  const key = regionKey || detectCurrentWantedRegion();
  const rw = regionWanted(key);
  const activeEv = rw.evidence.filter(e => e.active);
  const scan = scanPartyContraband();

  let base = Number(authorityBase);
  let targetDc = Number(dc) || 15;
  if (!skipDialog || !Number.isFinite(base)) {
    const evSummary = activeEv.length
      ? `<ul class="vd-cb-audit-ul">${activeEv.map(e => `<li><b>${esc(EVIDENCE_KINDS[e.kind]?.label ?? "Улика")}:</b> ${esc(e.text)}</li>`).join("")}</ul>`
      : `<p class="hint">Активных улик в регионе «${esc(rw.label)}» нет.</p>`;
    const contraSummary = scan.totalItems
      ? `<p class="vd-cb-warn-line"><i class="fa-solid fa-triangle-exclamation"></i> Найдено контрабанды у отряда: <b>${scan.totalItems}</b> (${scan.carriers.map(c => `${esc(c.actorName)}: ${c.items.map(i => esc(i.name)).join(", ")}`).join("; ")}).`
        + (scan.hasHiddenCache
          ? ` <b>Скрытый тайник владения активен</b> — бонус +3 властей отменён!`
          : (scan.auditBonus ? ` Без Тайника/Потайного кармана власти получают <b>+${scan.auditBonus}</b> к расследованию!` : ` У носителей есть Потайной карман (+3 отменено).`))
        + `</p>`
      : `<p class="hint">Контрабанды в инвентаре партии не обнаружено.</p>`;

    const picked = await DialogV2.wait({
      window: { title: `Аудит безопасности — ${rw.label}`, icon: "fa-solid fa-magnifying-glass" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 500 },
      content: `<div class="vedmak-roll-dialog">
        <p style="margin:0 0 6px"><b>Регион:</b> ${esc(rw.label)} · текущая Дурная слава: <b>${rw.heat}</b> (${esc(rw.info.label)})</p>
        ${evSummary}
        ${contraSummary}
        <div class="form-group">
          <label>База расследования властей (Инт + Внимание)</label>
          <select name="preset">
            <option value="12">Деревня / солтыс (база 12)</option>
            <option value="15" selected>Городская стража (база 15)</option>
            <option value="18">Новиград / разведка Нильфгаарда (база 18)</option>
          </select>
        </div>
        <div class="form-group">
          <label>Сложность сокрытия отряда (СЛ проверки властей)</label>
          <input type="number" name="dc" value="${targetDc}" min="8" max="30">
        </div>
      </div>`,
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

  const lines = [
    `<p><b>Регион:</b> ${esc(rw.label)} (текущая слава: ${rw.heat})</p>`,
    `<p><b>Проверка властей:</b> база ${base}${evBonus ? ` + ${evBonus} (улики: ${activeEv.length})` : ""}${scan.auditBonus ? ` + ${scan.auditBonus} (нескрытая контрабанда)` : ""} + d10 (${d.fumble ? `−${d.fumbleValue} провал` : d.rollValue}) = <b>${total}</b> против СЛ <b>${targetDc}</b> → <b class="${success ? "bad" : "ok"}">${success ? "Власти вышли на след!" : "След потерян"}</b></p>`
  ];
  if (scan.totalItems) {
    lines.push(`<p><small>Контрабанда при себе (+1 при обыске): ${scan.carriers.map(c => `${esc(c.actorName)} (${c.items.length})`).join(", ")}.${scan.hasHiddenCache ? " Тайник владения скрывает груз." : ""}</small></p>`);
  }
  const btnHtml = `<div class="vd-chat-acts">
    <button type="button" class="vd-chat-btn" data-vedmak="wantedAdjustHeat" data-region="${esc(key)}" data-delta="1" data-reason="Аудит безопасности (итог ${total} vs СЛ ${targetDc})">+1 Дурной славы</button>
    <button type="button" class="vd-chat-btn" data-vedmak="wantedAdjustHeat" data-region="${esc(key)}" data-delta="0.5" data-reason="Аудит безопасности — профессионалы (${total} vs СЛ ${targetDc})">+0,5 (профессионалы)</button>
  </div>`;

  const msg = await ChatMessage.create({
    content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-magnifying-glass"></i></span><div class="card-ident"><span class="card-name">Аудит безопасности</span><span class="card-sub">${esc(rw.label)}</span></div></header><div class="card-body">${lines.join("")}${btnHtml}</div></div>`,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Аудит безопасности" },
    flags: { [SYSTEM_ID]: { wantedAudit: { region: key, total, dc: targetDc, success, auditBonus: scan.auditBonus, contrabandCount: scan.totalItems } } }
  });
  return { total, dc: targetDc, success, scan, activeEvidence: activeEv.length, message: msg };
}

/** Выслать карателей: шёпот-шпаргалка ГМу + открытие EncounterBuilder с фильтром по уровню розыска. */
export async function dispatchEnforcers(regionKey = null) {
  if (!game.user.isGM) return refuse("Высылать карателей может только ведущий.");
  const rw = regionWanted(regionKey);
  const info = rw.info;
  await ChatMessage.create({
    content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-swords"></i></span><div class="card-ident"><span class="card-name">Каратели: ${esc(info.forces)}</span><span class="card-sub">${esc(rw.label)} · Дурная слава Ур. ${info.level} (${esc(info.label)})</span></div></header><div class="card-body"><p>${esc(info.effect)}</p><p><b>Переговоры / особенности:</b> ${esc(info.bribeHint)}</p></div></div>`,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Розыск" }
  });
  return openEncounterBuilder({ query: info.searchHint, monsterClass: "humanoid" });
}

/* --------------------- 4 действия снижения Дурной славы --------------------- */

/** 1. «Призрак» (исчезновение): 1d6 дней изоляции → −1 Дурной славы + кнопка промотки Календаря. */
export async function heatActionGhost(regionKey = null) {
  if (!game.user.isGM) return refuse("Выполнять снижение Дурной славы может ведущий.");
  const key = regionKey || detectCurrentWantedRegion();
  const roll = await new Roll("1d6").evaluate();
  const days = Math.max(1, Number(roll.total) || 1);
  await adjustHeat(key, -1, `Залегли на дно («Призрак»): ${days} дн. изоляции`, { silent: true });
  const rw = regionWanted(key);
  await utilPostCard(null, `Снижение славы: «Призрак» (${rw.label})`,
    `<p>Отряд залёг на дно на <b>${days} дн.</b> (1d6) — Дурная слава снижена на <b>−1</b> (теперь <b>${rw.heat}</b>, ${esc(rw.info.label)}).</p>`
    + `<div class="vd-chat-acts"><button type="button" class="vd-chat-btn vd-gm-only" data-vedmak="wantedAdvanceDays" data-days="${days}">Промотать Календарь (+${days} дн.)</button></div>`,
    { icon: "fa-solid fa-ghost", flags: { [SYSTEM_ID]: { wantedGhost: { region: key, days } } } });
  return { days, heat: rw.heat };
}

/** 2. «Подкупить свидетелей»: 50–100 кр., Знание улиц СЛ 16 → снимает улику-свидетеля. */
export async function heatActionBribeWitness(regionKey = null, { actor = null, crowns = 75, evidenceId = "" } = {}) {
  const key = regionKey || detectCurrentWantedRegion();
  const rw = regionWanted(key);
  const witnesses = rw.evidence.filter(e => e.active && e.kind === "witness");
  const allParty = partyActors();
  const party = game.user.isGM ? allParty : allParty.filter(a => a.isOwner);
  let hero = actor ?? party[0] ?? null;
  let pay = Number(crowns) || 75;
  let evId = evidenceId || witnesses[0]?.id || "";

  if (!actor) {
    if (!party.length) return refuse("Нет принадлежащего вам персонажа для проверки Знания улиц.");
    const picked = await DialogV2.wait({
      window: { title: "Подкупить свидетелей (СЛ 16)", icon: "fa-solid fa-coins" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Цена зачистки: 50–100 крон и проверка <b>Знания улиц (СЛ 16)</b>. Успех снимает улику-свидетеля.</p>
        <div class="form-group"><label>Персонаж</label><select name="actorId">${party.map(a => `<option value="${esc(a.id)}">${esc(a.name)} (${a.system.money?.crowns ?? 0} кр.)</option>`).join("")}</select></div>
        <div class="form-group"><label>Сумма взятки (50–100 кр.)</label><input type="number" name="crowns" value="75" min="50" max="500" step="5"></div>
        ${witnesses.length ? `<div class="form-group"><label>Свидетель для снятия</label><select name="evId">${witnesses.map(w => `<option value="${esc(w.id)}">${esc(w.text)}</option>`).join("")}</select></div>` : `<p class="hint">Активных улик типа «Свидетель» нет — успех всё равно зафиксируется в чате.</p>`}
      </div>`,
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
  const have = hero.system.money?.crowns ?? 0;
  if (have < pay) return refuse(`У «${hero.name}» недостаточно крон (нужно ${pay}, есть ${have}).`);

  const nonce = foundry.utils.randomID();
  const res = await hero.rollSkill("streetwise", {
    dc: 16,
    skipDialog: !!actor,
    subtitle: `Подкуп свидетелей (${pay} кр.)`,
    flags: { wantedCheck: { kind: "bribe", region: key, nonce, evId, pay } }
  });
  if (!res) return null;

  const curCrowns = hero.system.money?.crowns ?? 0;
  if (curCrowns < pay) return refuse(`У «${hero.name}» недостаточно крон (нужно ${pay}, есть ${curCrowns}).`);
  await hero.update({ "system.money.crowns": curCrowns - pay });

  const ok = Boolean(res.success);
  if (ok && evId) {
    if (game.user.isGM) {
      const ev = regionWanted(key).evidence.find(e => e.id === evId);
      if (ev?.active) await toggleEvidence(key, evId);
    } else {
      await asGM("wantedHeatActionCommit", { kind: "bribe", region: key, heroUuid: hero.uuid, evId, pay, nonce });
    }
  }
  await utilPostCard(hero, "Подкуп свидетелей",
    `<p>${esc(hero.name)} потратил <b>${pay} кр.</b> · Знание улиц: <b>${res.total}</b> против СЛ 16 → <b>${ok ? "Свидетели замолчали (улика снята)" : "Свидетели не убеждены — кроны потрачены впустую"}</b>.</p>`,
    { icon: "fa-solid fa-coins" });
  return { ok, total: res.total, spent: pay };
}

/** 3. «Связной» (подчистить дела): 500+ кр., Знание улиц СЛ 18 → −1 Дурной славы. */
export async function heatActionFixer(regionKey = null, { actor = null, crowns = 500 } = {}) {
  const key = regionKey || detectCurrentWantedRegion();
  const allParty = partyActors();
  const party = game.user.isGM ? allParty : allParty.filter(a => a.isOwner);
  let hero = actor ?? party[0] ?? null;
  let pay = Number(crowns) || 500;
  if (!actor) {
    if (!party.length) return refuse("Нет принадлежащего вам персонажа для проверки Знания улиц.");
    const picked = await DialogV2.wait({
      window: { title: "Связной: подчистить дела (СЛ 18)", icon: "fa-solid fa-user-secret" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">500+ крон и проверка <b>Знания улиц (СЛ 18)</b>. При успехе Дурная слава в регионе снижается на −1.</p>
        <div class="form-group"><label>Персонаж</label><select name="actorId">${party.map(a => `<option value="${esc(a.id)}">${esc(a.name)} (${a.system.money?.crowns ?? 0} кр.)</option>`).join("")}</select></div>
        <div class="form-group"><label>Оплата связному (кроны)</label><input type="number" name="crowns" value="500" min="100" step="50"></div>
      </div>`,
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
  const have = hero.system.money?.crowns ?? 0;
  if (have < pay) return refuse(`У «${hero.name}» недостаточно крон (нужно ${pay}, есть ${have}).`);

  const nonce = foundry.utils.randomID();
  const res = await hero.rollSkill("streetwise", {
    dc: 18,
    skipDialog: !!actor,
    subtitle: `Связной (${pay} кр.)`,
    flags: { wantedCheck: { kind: "fixer", region: key, nonce, pay } }
  });
  if (!res) return null;

  const curCrowns = hero.system.money?.crowns ?? 0;
  if (curCrowns < pay) return refuse(`У «${hero.name}» недостаточно крон (нужно ${pay}, есть ${curCrowns}).`);
  await hero.update({ "system.money.crowns": curCrowns - pay });

  const ok = Boolean(res.success);
  if (ok) {
    if (game.user.isGM) {
      await adjustHeat(key, -1, `Связной подчистил дела (${hero.name}, ${pay} кр.)`, { silent: true });
    } else {
      await asGM("wantedHeatActionCommit", { kind: "fixer", region: key, heroUuid: hero.uuid, pay, nonce });
    }
  }
  await utilPostCard(hero, "Связной (подчистка дел)",
    `<p>${esc(hero.name)} заплатил <b>${pay} кр.</b> · Знание улиц: <b>${res.total}</b> против СЛ 18 → <b>${ok ? "Успех! Дурная слава −1." : "Провал — дела остались в архивах."}</b></p>`,
    { icon: "fa-solid fa-user-secret" });
  return { ok, total: res.total, spent: pay };
}

/** 4. «Жертвенный агнец»: Обман / Выступление СЛ 20 → успех −1 славы, ПРОВАЛ +1 славы! */
export async function heatActionScapegoat(regionKey = null, { actor = null, skill = "deceit" } = {}) {
  const key = regionKey || detectCurrentWantedRegion();
  const allParty = partyActors();
  const party = game.user.isGM ? allParty : allParty.filter(a => a.isOwner);
  let hero = actor ?? party[0] ?? null;
  let sk = skill;
  if (!actor) {
    if (!party.length) return refuse("Нет принадлежащего вам персонажа для проверки.");
    const picked = await DialogV2.wait({
      window: { title: "Жертвенный агнец (СЛ 20)", icon: "fa-solid fa-masks-theater" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 440 },
      content: `<div class="vedmak-roll-dialog">
        <p class="hint">Подставить соперника: <b>Обман</b> или <b>Выступление (СЛ 20)</b>. Успех: <b>−1</b> Дурной славы; <b>провал: +1 Дурной славы!</b></p>
        <div class="form-group"><label>Персонаж</label><select name="actorId">${party.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}</select></div>
        <div class="form-group"><label>Навык</label><select name="skill"><option value="deceit">Обман</option><option value="performance">Выступление</option></select></div>
      </div>`,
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
  const nonce = foundry.utils.randomID();
  const res = await hero.rollSkill(sk, {
    dc: 20,
    skipDialog: !!actor,
    subtitle: "Жертвенный агнец",
    flags: { wantedCheck: { kind: "scapegoat", region: key, nonce } }
  });
  if (!res) return null;
  const ok = Boolean(res.success);
  if (game.user.isGM) {
    await adjustHeat(key, ok ? -1 : 1,
      ok ? `Подстава удалась («Жертвенный агнец», ${hero.name})` : `Провал подставы («Жертвенный агнец», ${hero.name}) → +1 славы`,
      { silent: true });
  } else {
    await asGM("wantedHeatActionCommit", { kind: "scapegoat", region: key, heroUuid: hero.uuid, nonce });
  }
  await utilPostCard(hero, "Жертвенный агнец",
    `<p>${esc(hero.name)} (${sk === "deceit" ? "Обман" : "Выступление"}): <b>${res.total}</b> против СЛ 20 → <b>${ok ? "Успех! Вина свалена на другого (Дурная слава −1)." : "ПРОВАЛ! Власти раскрыли подставу (Дурная слава +1)!"}</b></p>`,
    { icon: "fa-solid fa-masks-theater" });
  return { ok, total: res.total, delta: ok ? -1 : 1 };
}

/**
 * Обработка риска продажи контрабанды (`clean` | `standard` | `dirty`) — вызывается из `storage.mjs` после продажи.
 */
export async function handleContrabandSaleRisk({ itemName, payout, dealMode = "standard", regionKey = null, heroName = "" }) {
  if (!ccEnabled("wantedHeat")) return null;
  const key = regionKey || detectCurrentWantedRegion();
  if (dealMode === "clean") return { delta: 0, mode: "clean" };
  if (dealMode === "dirty") {
    if (game.user.isGM) {
      await adjustHeat(key, 1, `Грязная сделка контрабандой: «${itemName}» (${payout} кр., ${heroName})`);
    } else {
      await asGM("wantedContrabandDirty", { regionKey: key, itemName, payout, heroName });
    }
    return { delta: 1, mode: "dirty" };
  }
  // standard: отправить ГМу карточку немедленной проверки расследования
  const payload = { regionKey: key, itemName, payout, heroName };
  if (game.user.isGM) await postContrabandStandardNotice(payload);
  else await asGM("wantedContrabandStandard", payload);
  return { delta: 0, mode: "standard" };
}

async function postContrabandStandardNotice({ regionKey, itemName, payout, heroName }) {
  const key = regionKey || detectCurrentWantedRegion();
  await ChatMessage.create({
    content: `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-box-open"></i></span><div class="card-ident"><span class="card-name">След контрабанды</span><span class="card-sub">${esc(regionLabel(key))}</span></div></header><div class="card-body"><p>${esc(heroName)} сбыл контрабанду <b>«${esc(itemName)}»</b> (${payout} кр.) через обычного скупщика.</p><div class="vd-chat-acts"><button type="button" class="vd-chat-btn" data-vedmak="wantedContrabandAudit" data-region="${esc(key)}">Проверка расследования</button><button type="button" class="vd-chat-btn" data-vedmak="wantedAdjustHeat" data-region="${esc(key)}" data-delta="1" data-reason="След улик от сбыта «${esc(itemName)}»">+1 Дурной славы</button></div></div></div>`,
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    speaker: { alias: "Чёрный рынок" }
  });
}

/** Зарегистрировать сокеты и чат-кнопки модуля «Дурная слава и розыск». */
export function registerWantedHandlers() {
  function findVerifiedWantedCheck({ userId, kind, region, nonce, minDc }) {
    if (!nonce || CONSUMED_WANTED_CHECKS.has(nonce)) return null;
    const list = game.messages?.contents ?? [];
    for (let i = list.length - 1; i >= Math.max(0, list.length - 40); i--) {
      const m = list[i];
      if ((m.author?.id ?? m.user?.id) !== userId) continue;
      const wf = m.flags?.vedmak?.wantedCheck;
      const chk = m.flags?.vedmak?.check;
      if (!wf || !chk) continue;
      if (wf.kind !== kind || wf.region !== region || wf.nonce !== nonce) continue;
      if (Number(chk.dc ?? 0) < minDc) continue;
      CONSUMED_WANTED_CHECKS.add(nonce);
      if (CONSUMED_WANTED_CHECKS.size > 200) {
        CONSUMED_WANTED_CHECKS.delete(CONSUMED_WANTED_CHECKS.values().next().value);
      }
      return chk;
    }
    return null;
  }

  registerGMHandler("wantedHeatActionCommit", async ({ kind, region, heroUuid, evId = "", pay = 0, nonce }, userId) => {
    const user = game.users.get(userId);
    const hero = resolveActor(heroUuid);
    const key = region || detectCurrentWantedRegion();
    if (!user || !hero || !userOwnsAny(userId, hero)) return null;
    const minDc = kind === "bribe" ? 16 : (kind === "fixer" ? 18 : (kind === "scapegoat" ? 20 : 99));
    if (minDc === 99) return null;
    const chk = findVerifiedWantedCheck({ userId, kind, region: key, nonce, minDc });
    if (!chk) {
      notifyUser(userId, "Не найдена подтверждённая проверка для действия розыска.", "warn");
      return null;
    }
    const ok = Boolean(chk.success);
    if (kind === "bribe") {
      if (ok && evId) {
        const ev = regionWanted(key).evidence.find(e => e.id === evId);
        if (ev?.active) await toggleEvidence(key, evId);
      }
    } else if (kind === "fixer") {
      if (ok) await adjustHeat(key, -1, `Связной подчистил дела (${hero.name}, ${pay} кр.)`, { silent: true });
    } else if (kind === "scapegoat") {
      await adjustHeat(key, ok ? -1 : 1,
        ok ? `Подстава удалась («Жертвенный агнец», ${hero.name})` : `Провал подставы («Жертвенный агнец», ${hero.name}) → +1 славы`,
        { silent: true });
    }
    return { ok };
  }, { serialKey: ({ region }) => region || "wanted" });

  // Продажа контрабанды вызывает handleContrabandSaleRisk прямо на ГМе из storage.mjs (performSell);
  // сокеты закрыты gmOnly, чтобы игроки не могли спуфить чужую славу или спамить ГМа.
  registerGMHandler("wantedContrabandDirty", async ({ regionKey, itemName, payout, heroName }) => {
    await adjustHeat(regionKey, 1, `Грязная сделка контрабандой: «${itemName}» (${payout} кр., ${heroName})`);
  }, { gmOnly: true });
  registerGMHandler("wantedContrabandStandard", async payload => {
    await postContrabandStandardNotice(payload);
  }, { gmOnly: true });

  registerChatAction("wantedAdjustHeat", async (message, button) => {
    if (!game.user.isGM) return refuse("Изменять Дурную славу может только ведущий.");
    const region = button.dataset.region || detectCurrentWantedRegion();
    const delta = Number(button.dataset.delta) || 1;
    const reason = button.dataset.reason || "Проверка розыска";
    await adjustHeat(region, delta, reason);
    button.dataset.done = "1";
    button.disabled = true;
    button.textContent = "✓ Применено";
  });

  registerChatAction("wantedAdvanceDays", async (message, button) => {
    if (!game.user.isGM) return refuse("Двигать время мира может только ведущий.");
    const days = Math.max(1, Number(button.dataset.days) || 1);
    await game.time.advance(days * 86400);
    button.dataset.done = "1";
    button.disabled = true;
    button.textContent = `✓ +${days} дн.`;
  });

  registerChatAction("wantedContrabandAudit", async (message, button) => {
    if (!game.user.isGM) return refuse("Аудит проводит только ведущий.");
    await runSecurityAudit(button.dataset.region || detectCurrentWantedRegion());
  });
}
