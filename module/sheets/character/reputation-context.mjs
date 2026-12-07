// Контекст и действия блока «Репутация и розыск» на вкладке «Параметры» листа персонажа.
// Лёгкий синхронный модуль без тяжёлых импортов (мутации лениво подгружают wanted.mjs / contracts.mjs).

import { SYSTEM_ID } from "../../util.mjs";
import { ccEnabled } from "../../config/campaign-chronicles.mjs";
import { WANTED_REGIONS, wantedRegionForRealm } from "../../map/continent-geo.mjs";

const HEAT_STEPS = [
  { level: 0, label: "Чист перед законом", tone: "ok" },
  { level: 1, label: "Подозрительный",     tone: "warn" },
  { level: 2, label: "На примете",         tone: "warn" },
  { level: 3, label: "В розыске",          tone: "bad" },
  { level: 4, label: "Изгой",              tone: "bad" },
  { level: 5, label: "Легенда",            tone: "bad" }
];

const STANDING_3 = {
  "-3": { label: "Вражда",          tone: "bad" },
  "-2": { label: "Неприязнь",       tone: "bad" },
  "-1": { label: "Недоверие",       tone: "warn" },
  "0":  { label: "Нейтралитет",     tone: "neu" },
  "1":  { label: "Уважение",        tone: "good" },
  "2":  { label: "Покровительство", tone: "good" },
  "3":  { label: "Союзники",        tone: "gold" }
};

const DIPLOMAT_STANDING_TIERS = [
  { key: "nemesis",  min: -100, max: -51, label: "Заклятый враг", tone: "bad" },
  { key: "hostile",  min: -50,  max: -11, label: "Неприязнь",     tone: "warn" },
  { key: "neutral",  min: -10,  max: 10,  label: "Нейтралитет",   tone: "neu" },
  { key: "ally",     min: 11,   max: 50,  label: "Союзник",       tone: "good" },
  { key: "champion", min: 51,   max: 100, label: "Поборник",      tone: "gold" }
];

const STANDING_3_TO_100 = { "-3": -75, "-2": -35, "-1": -15, "0": 0, "1": 15, "2": 35, "3": 75 };

const clampHeat = v => Math.max(0, Math.min(5, Math.round((Number(v) || 0) * 2) / 2));
const clampStanding3 = v => Math.max(-3, Math.min(3, Math.round(Number(v) || 0)));
const clampStanding100 = n => Math.max(-100, Math.min(100, Math.round(Number(n) || 0)));
const standing3To100 = s3 => STANDING_3_TO_100[String(clampStanding3(s3))] ?? 0;
const diplomatStandingInfo = n100 => {
  const n = clampStanding100(n100);
  return DIPLOMAT_STANDING_TIERS.find(lv => n >= lv.min && n <= lv.max) ?? DIPLOMAT_STANDING_TIERS[2];
};

function detectRegionSync() {
  try {
    const pos = game.vedmakMap?.getPartyPosition?.();
    const mapped = wantedRegionForRealm(pos?.realm ?? pos?.realmId);
    if (mapped) return mapped;
  } catch { /* ignore */ }
  try {
    const r = String(game.settings.get(SYSTEM_ID, "region") ?? "north").toLowerCase();
    const map = {
      north: "novigrad", redania: "redania", temeria: "temeria", nilfgaard: "nilfgaard",
      skellige: "skellige", mahakam: "mahakam", toussaint: "toussaint",
      dolblathanna: "dol_blathanna", dol_blathanna: "dol_blathanna"
    };
    if (map[r]) return map[r];
    const mapped = wantedRegionForRealm(r);
    if (mapped) return mapped;
  } catch { /* ignore */ }
  return "novigrad";
}

function readWorldFactionsSync() {
  if (typeof game.vedmak?.contracts?.factions === "function") {
    return game.vedmak.contracts.factions();
  }
  try {
    const saved = game.settings.get(SYSTEM_ID, "factions");
    if (saved?.seeded || (Array.isArray(saved?.list) && saved.list.length)) return saved.list ?? [];
  } catch { /* fallback */ }
  return [];
}

function actorStandingSync(actor, factionId, dipOn) {
  const rec = actor.system?.factionStandings?.[factionId];
  const st3 = clampStanding3(rec?.standing ?? 0);
  if (!dipOn) return st3;
  const has100 = rec && rec.standing100 !== undefined && rec.standing100 !== null && Number.isFinite(Number(rec.standing100));
  return has100 ? clampStanding100(rec.standing100) : standing3To100(st3);
}

/** Подготовить контекст блока «Репутация и розыск» на вкладке «Параметры» листа персонажа. */
export function prepareReputationPanelContext(sheet) {
  const actor = sheet.actor;
  const isGM = game.user.isGM;
  const wantedOn = ccEnabled("wantedHeat");
  const dipOn = ccEnabled("diplomatsLedger");

  let wanted = null;
  if (wantedOn) {
    const map = actor.system?.wanted ?? {};
    if (!sheet.selectedWantedRegion || !WANTED_REGIONS.some(r => r.key === sheet.selectedWantedRegion)) {
      sheet.selectedWantedRegion = detectRegionSync();
    }
    const regionKey = sheet.selectedWantedRegion;
    const heat = clampHeat(map[regionKey]?.heat ?? 0);
    const step = HEAT_STEPS[Math.floor(heat)] ?? HEAT_STEPS[0];
    const regions = WANTED_REGIONS.map(r => {
      const h = clampHeat(map[r.key]?.heat ?? 0);
      return {
        key: r.key,
        label: h > 0 ? `${r.label} (${h})` : r.label,
        selected: r.key === regionKey
      };
    });
    const segments = [1, 2, 3, 4, 5].map(idx => {
      const state = heat >= idx ? "full" : (heat >= idx - 0.5 ? "half" : "empty");
      return { value: idx, state };
    });
    wanted = {
      regionKey,
      heat,
      heatText: String(heat).replace(".", ","),
      level: step.level,
      levelLabel: step.label,
      tone: step.tone,
      atMin: heat <= 0,
      atMax: heat >= 5,
      regions,
      segments
    };
  }

  let faction = null;
  const allFactions = readWorldFactionsSync().filter(f => isGM || f.visible !== false);
  if (allFactions.length) {
    if (!sheet.selectedFactionId || !allFactions.some(f => f.id === sheet.selectedFactionId)) {
      // Если есть фракция с ненулевой репутацией — стартуем с неё, иначе с первой
      const nonZero = allFactions.find(f => actorStandingSync(actor, f.id, dipOn) !== 0);
      sheet.selectedFactionId = nonZero?.id ?? allFactions[0].id;
    }
    const facId = sheet.selectedFactionId;
    const val = actorStandingSync(actor, facId, dipOn);
    const signedVal = val > 0 ? `+${val}` : String(val);
    const info = dipOn
      ? diplomatStandingInfo(val)
      : (STANDING_3[String(val)] ?? STANDING_3["0"]);
    const factions = allFactions.map(f => {
      const fv = actorStandingSync(actor, f.id, dipOn);
      const sgn = fv > 0 ? `+${fv}` : String(fv);
      return {
        id: f.id,
        label: fv !== 0 ? `${f.name} (${sgn})` : f.name,
        selected: f.id === facId
      };
    });

    let fillSide = "neu", fillLeft = 50, fillWidth = 0;
    if (dipOn) {
      const pct = Math.min(50, Math.round((Math.abs(val) / 100) * 50));
      if (val > 0) { fillSide = "good"; fillLeft = 50; fillWidth = pct; }
      else if (val < 0) { fillSide = "bad"; fillLeft = 50 - pct; fillWidth = pct; }
    }
    const pips = dipOn ? [] : [-3, -2, -1, 0, 1, 2, 3].map(v => {
      const lv = STANDING_3[String(v)];
      return {
        value: v,
        signed: v > 0 ? `+${v}` : String(v),
        label: lv.label,
        tone: lv.tone,
        active: v === val
      };
    });

    faction = {
      factionId: facId,
      diplomat: dipOn,
      value: val,
      standingSigned: signedVal,
      standingLabel: info.label,
      tone: info.tone,
      atMin: dipOn ? val <= -100 : val <= -3,
      atMax: dipOn ? val >= 100 : val >= 3,
      fillSide,
      fillLeft,
      fillWidth,
      markLeft: (clampStanding100(val) + 100) / 2,
      factions,
      pips,
      // Пояса шкалы −100…+100: доля ширины по границам пояса (у крайних — до края шкалы)
      dipTiers: dipOn ? DIPLOMAT_STANDING_TIERS.map(lv => {
        const lo = lv.min === -100 ? -100 : lv.min - 0.5, hi = lv.max === 100 ? 100 : lv.max + 0.5;
        const sgn = n => (n > 0 ? `+${n}` : String(n)).replace("-", "−");
        return { label: lv.label, tone: lv.tone, active: info.key === lv.key, range: `${sgn(lv.min)}…${sgn(lv.max)}`,
          left: (lo + 100) / 2, width: (hi - lo) / 2 };
      }) : []
    };
  }

  return {
    visible: Boolean(wanted || faction),
    isGM,
    wanted,
    faction
  };
}

/** ГМ: шаг Дурной славы ±0.5 на листе персонажа. */
export async function onAdjustWantedHeat(event, target) {
  if (!game.user.isGM) return;
  const delta = Number(target.dataset.delta) || 0;
  if (!delta) return;
  const region = this.selectedWantedRegion || detectRegionSync();
  const { adjustHeat } = await import("../../campaign/wanted.mjs");
  await adjustHeat(region, delta, "", { actor: this.actor, silent: event.shiftKey });
}

/** ГМ: клик по сегменту шкалы 1..5 (повторный клик по текущему полному сегменту ставит −0.5; клик по 1 при 0.5 сбрасывает в 0). */
export async function onSetWantedHeat(event, target) {
  if (!game.user.isGM) return;
  const seg = Math.max(1, Math.min(5, Number(target.dataset.value) || 1));
  const region = this.selectedWantedRegion || detectRegionSync();
  const cur = clampHeat(this.actor.system?.wanted?.[region]?.heat ?? 0);
  let next = seg;
  if (cur === seg) next = seg - 0.5;
  else if (cur === seg - 0.5 && seg === 1) next = 0;
  const { setHeat } = await import("../../campaign/wanted.mjs");
  await setHeat(this.actor, region, next, "", { silent: event.shiftKey });
}

/** Открыть полную вкладку «Розыск» Доски заказов для этого персонажа и выбранного региона. */
export function onOpenActorWanted() {
  const region = this.selectedWantedRegion || detectRegionSync();
  game.vedmak?.contracts?.open?.({ tab: "wanted", region, actorId: this.actor.id });
}

/** ГМ: шаг репутации фракции на листе персонажа. */
export async function onAdjustFactionStanding(event, target) {
  if (!game.user.isGM) return;
  const delta = Number(target.dataset.delta) || 0;
  const facId = this.selectedFactionId;
  if (!delta || !facId) return;
  const { shiftFactionStanding } = await import("../../campaign/contracts.mjs");
  await shiftFactionStanding(facId, delta, "", { actor: this.actor, immediate: true });
}

/** ГМ: прямое выставление репутации во фракции (клик по делению −3..+3 или ввод числа −100..+100). */
export async function onSetFactionStanding(_event, target) {
  if (!game.user.isGM) return;
  const facId = this.selectedFactionId;
  if (!facId) return;
  const raw = target?.dataset?.value ?? target?.value;
  if (raw === undefined || raw === "") return;
  const { setFactionStanding } = await import("../../campaign/contracts.mjs");
  await setFactionStanding(this.actor, facId, Number(raw), "");
}

/** Ведущий: свои регионы Дурной славы; новый регион сразу выбирается на листе (PLAN 4.303). */
export async function onEditWantedRegions() {
  if (!game.user.isGM) return;
  const { editCustomWantedRegions } = await import("../../apps/custom-regions.mjs");
  const key = await editCustomWantedRegions();
  if (key) { this.selectedWantedRegion = key; this.render({ parts: ["stats"] }); }
}

/** Ведущий: новая фракция прямо с листа — то же окно, что в «Фракциях»; новая сразу выбирается. */
export async function onAddRepFaction() {
  if (!game.user.isGM) return;
  const [{ ContractBoardApp }] = await Promise.all([import("../../apps/contract-board.mjs"), import("../../apps/lazy-ui.mjs").then(m => m.ensureRareCss())]);
  const id = await ContractBoardApp.promptNewFaction();
  if (id) { this.selectedFactionId = id; this.render({ parts: ["stats"] }); }
}

/** Открыть полную вкладку «Фракции» Доски заказов для этого персонажа и выбранной фракции. */
export function onOpenActorFactions() {
  game.vedmak?.contracts?.open?.({ tab: "factions", factionId: this.selectedFactionId || undefined, actorId: this.actor.id });
}
