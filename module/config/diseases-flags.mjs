// Компактная таблица механических флагов 21 болезни («Журнал медика», #1) для синхронной работы
// `aggregateDiseaseFlags(actor)` в common.mjs, potions.mjs, cast и camp.mjs без жадной загрузки config/diseases.mjs.

import { ccEnabled } from "./campaign-chronicles.mjs";

const DISEASE_FLAGS_LITE = {
  blackDeath:       { key: "blackDeath",       name: "Чёрная смерть",                  flags: {} },
  catriona:         { key: "catriona",         name: "Чума Катрионы",                  flags: { noNaturalHeal: true, noMagicHeal: true } },
  blueDeath:        { key: "blueDeath",        name: "Синяя смерть",                   flags: { vigorZero: true } },
  tetanus:          { key: "tetanus",          name: "Столбняк (Тризм)",               flags: { mute: true } },
  chokeGem:         { key: "chokeGem",         name: "Удушающий самоцвет (Силикоз)",   flags: { halfSpd: true } },
  fireGrain:        { key: "fireGrain",        name: "Огненное зерно (Эрготизм)",      flags: {} },
  lycanavirus:      { key: "lycanavirus",      name: "Ликанавирус",                    flags: { silverAversion: true } },
  dancingPlague:    { key: "dancingPlague",    name: "Плясовая чума",                  flags: { noMove: true, noRest: true } },
  sanguinavirus:    { key: "sanguinavirus",    name: "Сангвинавирус",                  flags: { sunlightBurn: "1d6", bloodThirst: true } },
  crimsonMist:      { key: "crimsonMist",      name: "Алый туман",                     flags: { halfMaxSta: true, doubleMagicCost: true } },
  sweatingSickness: { key: "sweatingSickness", name: "Потливая горячка",               flags: { comaRisk: true } },
  rabies:           { key: "rabies",           name: "Бешенство (Лисса)",              flags: { hydrophobia: true } },
  smallpox:         { key: "smallpox",         name: "Оспа",                           flags: {} },
  diphtheria:       { key: "diphtheria",       name: "Дифтерия",                       flags: { mute: true } },
  dysentery:        { key: "dysentery",        name: "Дизентерия",                     flags: {} },
  leprosy:          { key: "leprosy",          name: "Проказа (Лепра)",                flags: { permanentHpLoss: true } },
  malaria:          { key: "malaria",          name: "Малярия",                        flags: {} },
  scurvy:           { key: "scurvy",           name: "Цинга",                          flags: { noNaturalHeal: true, noMagicHeal: true } },
  consumption:      { key: "consumption",      name: "Чахотка (Туберкулёз)",           flags: { staDrainsHp: true } },
  typhoid:          { key: "typhoid",          name: "Брюшной тиф",                    flags: {} },
  syphilis:         { key: "syphilis",         name: "Сифилис",                        flags: { monthlyStatDrain: true } }
};

let fullDiseasesMap = null;

/** Подключить полный справочник DISEASES при ленивой загрузке config/diseases.mjs. */
export function registerFullDiseases(map) {
  fullDiseasesMap = map;
}

/**
 * Собрать активные механические флаги всех болезней на актёре.
 * При выключенном `medicsLedger` возвращает пустой объект (0 влияния на RAW).
 */
export function aggregateDiseaseFlags(actor) {
  const empty = {
    active: false, count: 0, diseases: [],
    noNaturalHeal: false, noMagicHeal: false, halfSpd: false, halfMaxSta: false,
    vigorZero: false, mute: false, doubleMagicCost: false, staDrainsHp: false,
    hydrophobia: false, noRest: false, noMove: false, silverAversion: false,
    sunlightBurn: "", bloodThirst: false, comaRisk: false
  };
  if (!ccEnabled("medicsLedger") || !actor?.effects) return empty;
  const out = { ...empty, diseases: [] };
  const table = fullDiseasesMap ?? DISEASE_FLAGS_LITE;
  for (const ef of actor.effects) {
    if (ef.disabled) continue;
    const d = ef.flags?.vedmak?.disease;
    if (!d?.key) continue;
    const def = table[d.key] ?? DISEASE_FLAGS_LITE[d.key];
    if (!def) continue;
    out.active = true;
    out.count++;
    out.diseases.push({ effectId: ef.id, key: d.key, def, state: d });
    for (const [fk, fv] of Object.entries(def.flags ?? {})) {
      if (fv) out[fk] = fv;
    }
  }
  return out;
}
