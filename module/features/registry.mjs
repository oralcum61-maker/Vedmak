// Слой 3 (реестр фича-блоков): единый декларативный паспорт всех хоумрулов и расширений системы.
// Используется в settings-ui.mjs (авто-построение карточек и доп. опций), world-settings.mjs (регистрация),
// pipeline.mjs (точки расширения combat.end / camp.rest) и gm-screen.mjs (док кампании).

import { SYSTEM_ID, worldSetting } from "../util.mjs";
import { ctEnabled } from "../config/combat-techniques.mjs";
import { peEnabled } from "../config/performance-enhancing.mjs";
import { hpEnabled } from "../config/hunters-path-core.mjs";
import { voEnabled } from "../config/verbal-overhaul-core.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import { registerFeature } from "../core/pipeline.mjs";

/**
 * Единый перечень опциональных хоумрул-блоков системы (порядок определяет порядок в разделе «Правила и хоумрулы»).
 */
export const HOMEBREW_FEATURES = [
  {
    id: "combatTechniques",
    master: "combatTechniques",
    menuKey: "combatTechniquesMenu",
    isEnabled: () => ctEnabled()
  },
  {
    id: "critTailsWings",
    master: "critTailsWings",
    isEnabled: () => !!worldSetting("critTailsWings", false)
  },
  {
    id: "performanceEnhancing",
    master: "performanceEnhancing",
    subs: ["peAltBlizzard", "peAltMaribor", "peSplitTrollDecoction", "peAlcohestism"],
    expandLabel: "4 доп. опции («Пурга», «Лес Марибора», отвары тролля, «Алкагестизм»)",
    isEnabled: () => peEnabled()
  },
  {
    id: "huntersPath",
    master: "huntersPath",
    menuKey: "huntersPathMenu",
    closeAppId: "vedmak-hunting",
    isEnabled: () => hpEnabled()
  },
  {
    id: "verbalOverhaul",
    master: "verbalOverhaul",
    requires: "verbalDuel",
    subs: ["voPhysicalCombat", "voOneVsOne", "voResolveRecovery", "voExpandedHaggling"],
    expandLabel: "4 доп. опции (физ. бой, «1 на 1», восстановление Решительности, торг)",
    isEnabled: () => voEnabled()
  },
  {
    id: "diplomatsLedger",
    master: "diplomatsLedger",
    isEnabled: () => ccEnabled("diplomatsLedger")
  },
  {
    id: "wantedHeat",
    master: "wantedHeat",
    isEnabled: () => ccEnabled("wantedHeat")
  },
  {
    id: "medicsLedger",
    master: "medicsLedger",
    subs: ["medicsHideUndiagnosed"],
    expandLabel: "1 доп. опция (скрывать название болезни до диагностики)",
    closeAppId: "vedmak-medics-ledger",
    isEnabled: () => ccEnabled("medicsLedger")
  },
  {
    id: "continentalBank",
    master: "continentalBank",
    subs: ["bankInterestMode"],
    expandLabel: "1 доп. опция (режим начисления процентов по вкладам)",
    closeAppId: "vedmak-bank",
    isEnabled: () => ccEnabled("continentalBank")
  },
  {
    id: "propertyHoldings",
    master: "propertyHoldings",
    isEnabled: () => ccEnabled("propertyHoldings")
  },
  {
    id: "massCombatSiege",
    master: "massCombatSiege",
    closeAppId: "vedmak-siege",
    isEnabled: () => ccEnabled("massCombatSiege")
  }
];

/** Все ключи мастер-тумблеров хоумрулов (для бейджа «Хоумрул» в настройках). */
export const HOMEBREW_MASTER_KEYS = new Set(HOMEBREW_FEATURES.map(f => f.master));

/** Сворачиваемые карточки хоумрулов с под-опциями для settings-ui.mjs. */
export const COLLAPSIBLE_SPOTLIGHTS = HOMEBREW_FEATURES
  .filter(f => Array.isArray(f.subs) && f.subs.length)
  .map(f => ({
    master: f.master,
    ...(f.requires ? { requires: f.requires } : {}),
    subs: f.subs,
    isEnabled: f.isEnabled,
    expandLabel: f.expandLabel
  }));

/** Упорядоченный список ключей раздела «Правила и хоумрулы» из реестра фич. */
export const HOMEBREW_RULE_KEYS = HOMEBREW_FEATURES.flatMap(f => [
  f.master,
  ...(f.menuKey ? [f.menuKey] : []),
  ...(f.subs ?? [])
]);

const REFRESH_APP_IDS = new Set([
  "vedmak-contracts", "vedmak-bank", "vedmak-council",
  "vedmak-battle", "vedmak-medics-ledger", "vedmak-siege"
]);

/** Пересчитать актёров, несвязанные токены, предметы и открытые окна при смене любого хоумрула. */
export function refreshHomebrewActors() {
  const seen = new Set();
  const refreshActor = a => {
    if (!a || seen.has(a)) return;
    seen.add(a);
    try { a.prepareData(); } catch (err) { console.warn(`${SYSTEM_ID} | prepareData error for ${a.name}:`, err); }
    if (a.sheet?.rendered) a.sheet.render();
  };
  for (const a of game.actors ?? []) refreshActor(a);
  for (const scene of game.scenes ?? []) {
    for (const tok of scene.tokens ?? []) {
      if (!tok.actorLink && tok.actor) refreshActor(tok.actor);
    }
  }
  for (const item of game.items ?? []) {
    try { item.prepareData(); } catch {}
    if (item.sheet?.rendered) item.sheet.render();
  }
  for (const app of foundry.applications.instances.values()) {
    if (!app?.rendered) continue;
    if (app.id === "vedmak-gm-screen") app.render({ parts: ["head", "party"] });
    else if (REFRESH_APP_IDS.has(app.id)) app.render();
    else if (app.document?.documentName === "Item") app.render();
  }
  game.vedmak?.hud?.refresh?.();
}

/** Зарегистрировать паспорта фич и их обработчики в общей шине `module/core/pipeline.mjs`. */
export function registerBuiltInFeatures({ combatTechniques } = {}) {
  for (const f of HOMEBREW_FEATURES) registerFeature(f);

  registerFeature({
    id: "adrenaline",
    pipelines: {
      "combat.end": async ({ combat }) => {
        const actors = new Set(combat.combatants.map(c => c.actor)
          .filter(a => a?.system.adrenaline?.value || a?.system.adrenaline?.tempHp));
        await Promise.all([...actors].map(a => a.update({
          "system.adrenaline.value": 0,
          "system.adrenaline.tempHp": 0
        })));
      }
    }
  });

  if (combatTechniques?.restoreCombatRef) {
    registerFeature({
      id: "combatTechniques.ref",
      pipelines: {
        "combat.end": async ({ combat }) => {
          await combatTechniques.restoreCombatRef(combat);
        }
      }
    });
  }
}
