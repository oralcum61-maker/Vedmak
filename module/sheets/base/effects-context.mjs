// Контекст вкладки «Эффекты» (и блока состояний во вкладке «Бой»): критраны, статусы, болезни, эффекты.

import { CRIT_LEVELS, CRIT_STATES, LOCATIONS_HUMANOID, LOCATIONS_MONSTER, locationsForActor } from "../../config/combat.mjs";
import { STATUS_EFFECTS, STATUS_HINTS } from "../../combat/statuses.mjs";
import { describeChanges } from "../../config/effects.mjs";
import { ccEnabled } from "../../config/campaign-chronicles.mjs";
import { actorDiseasesSync } from "../../apps/lazy-chronicles.mjs";

/**
 * Подготовить в `context` данные критических ранений, состояний, болезней и активных эффектов актёра.
 * При активном «Журнале медика» болезни показываются в своём блоке и скрываются из общего списка ActiveEffect.
 */
export function prepareEffectsContext(actor, context) {
  const locTable = locationsForActor(actor);
  context.critWounds = (actor.itemTypes.critWound ?? []).map(item => {
    const cfg = item.system.config;
    const level = CRIT_LEVELS[item.system.level];
    return {
      id: item.id, name: item.name, img: item.img, state: item.system.state,
      levelKey: item.system.level, levelLabel: level?.label ?? "",
      locationLabel: (LOCATIONS_HUMANOID[item.system.location] ?? LOCATIONS_MONSTER[item.system.location])?.label ?? "",
      text: item.system.current.text, teeth: item.system.teeth, healingDays: item.system.healingDays,
      states: Object.entries(CRIT_STATES).map(([key, label]) => ({ key, label, selected: key === item.system.state })),
      canStabilize: item.system.state === "fresh" && !!level && !cfg?.states?.fresh?.mods?.death,
      canTreat: item.system.state !== "treated" && !!level && !cfg?.states?.fresh?.mods?.death,
      stabilizeDC: level?.stabilizeDC ?? 12,
      treatDC: level?.treatDC ?? 12,
      hint: level ? `Стабилизация: Первая помощь СЛ ${level.stabilizeDC}. Лечение: Лечащее прикосновение СЛ ${level.treatDC} (${level.treatRounds} раунда) или ${level.magicCount} заклинаний СЛ ${level.magicDC}.` : "",
      unknown: !cfg
    };
  });
  context.statusList = STATUS_EFFECTS.map(s => {
    const hint = STATUS_HINTS[s.id] ?? s.name;
    return {
      id: s.id, name: s.name, img: s.img, active: actor.statuses.has(s.id), hint,
      cost: hint.split(". ")[0].replace(/\.$/, "")
    };
  });
  context.activeStatuses = context.statusList.filter(s => s.active);
  context.locTable = locTable;
  context.medicsOn = ccEnabled("medicsLedger");
  context.diseases = actorDiseasesSync(actor);
  context.effects = [...actor.allApplicableEffects()]
    .filter(e => !context.medicsOn || !e.flags?.vedmak?.disease)
    .map(e => ({
      id: e.id, uuid: e.uuid, name: e.name, img: e.img, disabled: e.disabled,
      source: e.parent === actor ? "" : e.parent?.name, parentId: e.parent === actor ? "" : e.parent?.id,
      changes: describeChanges(e.system?.changes),
      duration: e.flags?.vedmak?.timed?.rounds ? `${e.flags.vedmak.timed.rounds} р.` : (e.isTemporary ? e.duration.label : ""),
      expired: e.isTemporary && !e.active && !e.disabled
    }));
}
