// Мастер создания персонажа: сборка контекста шаблонов шагов, героя и итога (вынесено из wizard.mjs).

import { EASY_SKILL_RACES } from "../config/profession-variants.mjs";
import { STATS, STAT_POINT_BUY } from "../config/stats.mjs";
import { SKILLS } from "../config/skills.mjs";
import { HOMELANDS, ORIGIN_REGIONS, witcherSchools, CREATION, creationSkillCost } from "../config/character.mjs";
import { SCHOOL_KITS, kitAllowsSchoolGear } from "../config/school-gear.mjs";
import { choiceSkillOptions, lifepathCards, LIFEPATH_KINDS } from "./lifepath.mjs";
import { SHOP_CATS } from "./wizard-shop.mjs";
import { compareRu, plainText, plural, cleanHtml } from "../util.mjs";
import {
  STEPS, STAT_KEYS, BRANCH_LABELS, ELEMENT_LABELS, QUOTA_WORDS, WIZARD_PRESETS, signedNum, coverAllowed,
  professionKit, raceModLabel, statParts, baseStats, finalStats, professionSkillKeys,
  skillBonuses, finalSkills, shopTotals, chosenMagic, effectsSummary, derivedPreview
} from "./wizard-steps.mjs";

/** Варианты выбора «Таблицы» на шаге жизненного пути. */
export function buildLifepathTables(wiz, lifepathRegion) {
  const origin = wiz.origin || "north";
  const regular = [
    { key: "north", label: "Северянин", hint: "Королевства Севера" },
    { key: "nilfgaard", label: "Нильфгаардец", hint: "Империя" },
    { key: "elder", label: "Нелюдь", hint: "Земли Старших Народов" }
  ].map(r => ({ value: `regular:${r.key}`, label: `${r.label} — ${r.hint}${r.key === origin ? " · по происхождению" : ""}`,
    selected: !wiz.lifepathKind && r.key === lifepathRegion }));
  const books = Object.entries(LIFEPATH_KINDS).map(([key, k]) => ({ value: key, label: k.label, selected: wiz.lifepathKind === key }));
  return [{ group: "Основная книга", options: regular }, { group: "Другие книги", options: books }];
}

/** Герой справа от шагов: арт профессии или расы, имя, кто он, девять параметров клеймами, поправки расы. */
export function buildHeroContext({ wiz: s, actor, race, prof, lp, stepIndex }) {
  const final = finalStats(s, race, lp);
  const unset = k => s.statMode === "random" && s.assign[k] === undefined;
  const statsStep = STEPS.findIndex(x => x.id === "stats");
  return {
    art: prof?.img || race?.img || (actor?.img && !actor.img.includes("mystery-man") ? actor.img : ""),
    name: s.name || "Без имени",
    line: race ? `${race.name} · ${prof?.name ?? "профессия не выбрана"}` : "раса не выбрана",
    sub: [s.gender, s.age ? `${s.age} ${plural(s.age, "год", "года", "лет")}` : ""].filter(Boolean).join(" · "),
    stats: STAT_KEYS.map(k => ({ k: STATS[k].abbr, title: STATS[k].label, v: unset(k) ? "·" : final[k], dim: unset(k) || stepIndex < statsStep })),
    note: stepIndex < statsStep ? "Параметры — на пятом шаге; поправки расы уже учтены." : "",
    mods: (race?.system.mods ?? []).map(raceModLabel).filter(Boolean)
  };
}

/** Шаг «Раса». */
export function prepareRaceContext({ wiz: s, actor, data, raceQuery, archetypeCat = "all", archetypeQuickLp = false, appliedPreset = "" }) {
  // Чем раса ограничивает выбор профессии — строкой под карточкой
  const others = data.professions.filter(p => p.system.key !== "witcher");
  const canHydrateActor = !!(
    actor?.system?.race
    || actor?.system?.profession
    || STAT_KEYS.some(k => Number(actor?.system?.stats?.[k]?.base ?? 5) !== 5)
    || Object.values(actor?.system?.skills ?? {}).some(sk => (Number(sk?.value) || 0) > 0)
  );
  const schools = witcherSchools();
  const raceByKey = new Map(data.races.map(r => [r.system.key, r]));
  const profByKey = new Map(data.professions.map(pr => [pr.system.key, pr]));
  const allPresets = WIZARD_PRESETS
    .filter(p => raceByKey.has(p.raceKey) && profByKey.has(p.profKey))
    .map(p => {
      const r = raceByKey.get(p.raceKey);
      const pr = profByKey.get(p.profKey);
      const { race: rm, caps, floors } = statParts(r, { effects: null });
      const final = Object.fromEntries(STAT_KEYS.map(k => {
        let v = (Number(p.stats?.[k]) || 5) + (rm[k] ?? 0);
        if (caps[k] !== undefined) v = Math.min(v, caps[k]);
        if (floors[k] !== undefined) v = Math.max(v, floors[k]);
        return [k, Math.max(0, v)];
      }));
      const bw = Math.floor((final.body + final.will) / 2);
      const hp = bw * 5;
      const sta = bw * 5;
      const vigor = (Number(pr.system?.vigor) || 0) + (p.kitSchool ? (Number(schools[p.kitSchool]?.vigor) || 0) : 0);
      const topStats = [...STAT_KEYS]
        .sort((a, b) => (final[b] - final[a]) || ((p.stats?.[b] ?? 0) - (p.stats?.[a] ?? 0)))
        .slice(0, 3)
        .map(k => ({ abbr: STATS[k].abbr, value: final[k] }));
      const schoolKitLabel = p.schoolKit && p.kitSchool && SCHOOL_KITS[p.kitSchool]
        ? SCHOOL_KITS[p.kitSchool].label
        : "";
      const title = p.title || p.label;
      return {
        ...p,
        title,
        label: p.label || title,
        hp,
        sta,
        vigor,
        topStats,
        schoolKitLabel,
        raceName: r.name,
        profName: pr.name,
        isWitcherCat: p.cat === "witcher",
        isApplied: appliedPreset === p.key,
        tooltip: `${title} — ${p.sub || p.hint}. ПЗ ${hp} · Вын ${sta}${vigor ? ` · Энергия ${vigor}` : ""}${schoolKitLabel ? ` · ${schoolKitLabel}` : ""}`
      };
    });
  const activeCat = ["all", "witcher", "core"].includes(archetypeCat) ? archetypeCat : "all";
  const presets = activeCat === "all" ? allPresets : allPresets.filter(p => p.cat === activeCat);
  const presetCounts = {
    all: allPresets.length,
    witcher: allPresets.filter(p => p.cat === "witcher").length,
    core: allPresets.filter(p => p.cat === "core").length
  };
  const appliedPresetInfo = appliedPreset && s.raceUuid && s.professionUuid
    ? allPresets.find(p => p.key === appliedPreset) ?? null
    : null;
  return {
    raceQuery,
    canHydrateActor,
    presets,
    hasAnyPresets: allPresets.length > 0,
    presetCounts,
    archetypeCat: activeCat,
    archetypeQuickLp: !!archetypeQuickLp,
    appliedPresetInfo,
    races: data.races.map(r => {
      const key = r.system.key;
      const barred = others.filter(p => p.system.allowedRaces.length && !p.system.allowedRaces.includes(key)).map(p => p.name.toLowerCase());
      const limits = key === "witcher" ? "только профессия «Ведьмак»" : barred.length ? `не может быть: ${barred.join(", ")}` : "любая профессия";
      const blurb = plainText(r.system.description);
      return {
        uuid: r.uuid, name: r.name, img: r.img, selected: r.uuid === s.raceUuid,
        blurb, traits: r.system.traits, limits, limitBad: key === "witcher" || !!barred.length,
        search: `${r.name} ${blurb} ${r.system.traits.map(t => t.name).join(" ")}`.toLowerCase().replace(/ё/g, "е")
      };
    })
  };
}

/** Шаг «Происхождение». */
export function prepareOriginContext({ wiz: s, raceKey, nativeLanguageKey }) {
  const homelandInfo = HOMELANDS[s.homeland];
  return {
    origins: Object.entries(ORIGIN_REGIONS).map(([k, v]) => ({ key: k, label: v.label, selected: k === s.origin })),
    homelands: Object.entries(HOMELANDS)
      .filter(([, h]) => !s.origin || h.region === s.origin)
      .map(([k, h]) => ({ key: k, name: h.label, skill: SKILLS[h.skill].label, region: ORIGIN_REGIONS[h.region]?.label ?? "",
        label: `${h.label} (+1 ${SKILLS[h.skill].label})`, selected: k === s.homeland })),
    languages: ["langCommon", "langElder", "langDwarven"].map(k => ({
      key: k, label: SKILLS[k].label, short: SKILLS[k].label.replace(/^Язык:\s*/i, ""), selected: k === nativeLanguageKey
    })),
    homelandInfo,
    homelandSkill: homelandInfo ? SKILLS[homelandInfo.skill].label : "",
    originHint: raceKey === "elf" ? "Эльфы родом из земель Старших Народов (Доль Блатанна)."
      : raceKey === "dwarf" ? "Краснолюды родом из земель Старших Народов (Махакам)."
      : raceKey === "gnome" ? "Гномы живут общинами в Махакаме и горах Тир Тохаир."
      : ["vran", "bobolak"].includes(raceKey) ? "Враны и боболаки держатся горных общин Старших Народов; по умолчанию — Махакам."
      : raceKey === "halfling" ? "Низушки живут общинами в землях Севера, Империи, Доль Блатанны и Махакама."
      : "Люди: нечётный результат d10 — Королевства Севера, чётный — Империя Нильфгаард."
  };
}

/** Шаг «Жизненный путь». */
export function prepareLifepathContext({ wiz: s, race, lp }) {
  return {
    lifepathCards: lifepathCards(lp.sections, { editable: true, action: "reroll", nextAction: "lpStep", sectionAction: "lpSection", noteAction: "lpNote" }),
    lifepathNext: lp.next,
    lifeChoices: (lp.effects?.skillChoices ?? []).map(c => ({
      ...c, options: choiceSkillOptions(c).map(o => ({ ...o, selected: s.rolls[c.path] === o.value }))
    })),
    effectsSummary: effectsSummary(lp.effects, race)
  };
}

/** Шаг «Профессия». */
export function prepareProfessionContext({ wiz: s, data, prof, kit, variants, isSecretAgent, raceKey, nativeLanguageKey, profQuery, profFilter }) {
  const out = {
    profQuery,
    profFilter,
    professions: data.professions.map(p => {
      // Ведьмаку — только профессия «Ведьмак» (PLAN 4.79): запрет в обе стороны, как при переносе на лист
      const allowed = (!p.system.allowedRaces.length || !raceKey || p.system.allowedRaces.includes(raceKey))
        && (raceKey !== "witcher" || p.system.key === "witcher");
      const branches = (p.system.branches ?? []).map(b => b.name).filter(Boolean).slice(0, 3);
      const book = p.system.source?.book ?? "";
      return {
        uuid: p.uuid, name: p.name, img: p.img, selected: p.uuid === s.professionUuid, allowed,
        vigor: p.system.vigor, hasMagic: p.system.vigor > 0,
        defining: p.system.definingSkill.name, definingStat: STATS[p.system.definingSkill.stat]?.abbr ?? "",
        branches, book, money: `${p.system.startingMoney} × 2d6`,
        search: `${p.name} ${p.system.definingSkill.name} ${branches.join(" ")} ${book}`.toLowerCase().replace(/ё/g, "е"),
        lock: allowed ? "" : raceKey === "witcher" && p.system.key !== "witcher" ? "ведьмаку — только «Ведьмак»"
          : p.system.allowedRaces.length === 1 ? "только ведьмаку" : "недоступно расе"
      };
    })
  };
  if (prof) {
    const q = prof.system.magicQuota ?? {};
    out.profInfo = {
      description: cleanHtml(prof.system.description),
      defining: kit.definingSkill,
      definingStat: STATS[kit.definingSkill.stat]?.label,
      definingAbbr: STATS[kit.definingSkill.stat]?.abbr,
      // Тайный агент: Легенда — профессия прикрытия (её навыки, снаряжение, капитал, определяющий навык)
      covers: isSecretAgent ? data.professions.filter(coverAllowed).map(p => ({ uuid: p.uuid, name: p.name,
        selected: p.uuid === s.coverUuid })) : null,
      cover: kit.cover ? { name: kit.cover.name, img: kit.cover.img, money: kit.startingMoney, gearCount: kit.gearChoice.count } : null,
      variant: variants ? { label: variants.label, prompt: variants.prompt, hint: variants.hint,
        about: variants.options.find(o => o.key === s.variant)?.about ?? "",
        options: variants.options.map(o => ({ key: o.key, label: o.stat ? `${o.label} (${STATS[o.stat]?.abbr})` : o.label, selected: o.key === s.variant })) } : null,
      skills: prof.system.skills.map(k => SKILLS[k]?.label ?? k).join(", "),
      skillList: prof.system.skills.map(k => SKILLS[k]?.label ?? k),
      money: kit.startingMoney,
      magic: prof.system.magicAbilities,
      quota: [
        ...(q.allBasicSigns ? [{ n: "все", label: "базовые знаки" }] : []),
        ...Object.entries(QUOTA_WORDS).filter(([k]) => q[k] > 0).map(([k, w]) => ({ n: q[k], label: plural(q[k], ...w) }))
      ],
      branches: prof.system.branches.map(b => ({ name: b.name, abilities: b.abilities.map(a => a.name).join(" → "),
        list: b.abilities.map(a => a.name) })),
      choices: kit.skillChoices.map((c, i) => ({
        label: c.label, count: c.count, index: i,
        options: c.options.filter(k => k !== nativeLanguageKey).map(k => ({
          key: k, label: SKILLS[k]?.label ?? k, checked: (s.skillChoices[i] ?? []).includes(k),
          taken: prof.system.skills.includes(k)
        }))
      }))
    };
  }
  return out;
}

/** Шаг «Параметры». */
export function prepareStatsContext({ wiz: s, race, lp, isWitcher, canRaise }) {
  const { race: rm, life } = statParts(race, lp);
  const base = baseStats(s);
  const final = finalStats(s, race, lp);
  const budget = STAT_POINT_BUY[s.level]?.points ?? 60;
  const spent = STAT_KEYS.reduce((sum, k) => sum + (s.stats[k] || 0), 0);
  return {
    levels: Object.entries(STAT_POINT_BUY).map(([k, v]) => ({ key: k, label: `${v.label} (${v.points})`, short: v.label,
      points: v.points, selected: k === s.level })),
    isPoints: s.statMode === "points",
    statRows: STAT_KEYS.map(k => {
      const mods = [rm[k] ? `раса ${signedNum(rm[k])}` : "", life[k] ? `путь ${signedNum(life[k])}` : ""].filter(Boolean).join(" · ");
      return {
        key: k, label: STATS[k].label, abbr: STATS[k].abbr, about: STATS[k].about, base: base[k], race: rm[k] ?? 0, life: life[k] ?? 0,
        final: s.statMode === "random" && s.assign[k] === undefined ? "·" : final[k], mods,
        minOff: base[k] <= CREATION.statMin, maxOff: !canRaise(`stats.${k}`),
        poolOptions: s.pool.map((v, i) => ({ index: i, value: v, selected: s.assign[k] === i,
          used: Object.entries(s.assign).some(([sk, idx]) => idx === i && sk !== k) }))
      };
    }),
    budget, spent, remaining: budget - spent,
    preview: derivedPreview(final, lp),
    witcherNote: isWitcher ? "Ведьмак: −4 к Эмп (не ниже 1, не выше 6), +1 к Реа и Лвк (могут быть больше 10)." : ""
  };
}

/** Шаг «Навыки». */
export function prepareSkillsContext({ wiz: s, race, raceKey, prof, kit, lp, isWitcher, nativeLanguageKey, easySkills, hardAtCreation, skillStat, skillQuery }) {
  const final = finalStats(s, race, lp);
  const profKeys = professionSkillKeys(prof, kit, s);
  const bonuses = skillBonuses(s, isWitcher, lp);
  const native = nativeLanguageKey;
  const profSpent = profKeys.reduce((sum, k) => sum + creationSkillCost(s.profSkills[k] ?? 0, hardAtCreation(k)), 0) + (s.defining || 0);
  const pickupBudget = final.int + final.ref;
  const pickupSpent = Object.entries(s.pickup).reduce((sum, [k, v]) => sum + creationSkillCost(v || 0, hardAtCreation(k)), 0);
  const finalSkillVals = finalSkills(s, isWitcher, native, lp);
  const cap = CREATION.skillCapCreation;
  const stepCost = (k, v) => creationSkillCost(v + 1, hardAtCreation(k)) - creationSkillCost(v, hardAtCreation(k));
  const profLeft = CREATION.professionSkillPoints - profSpent;
  const pickupLeft = pickupBudget - pickupSpent;

  const pickupRows = Object.entries(SKILLS).filter(([k]) => !profKeys.includes(k)).map(([k, def]) => {
    const v = s.pickup[k] ?? 0;
    return {
      key: k, label: def.label, statKey: def.stat, stat: STATS[def.stat].abbr, difficult: hardAtCreation(k),
      value: v, bonus: bonuses[k] ?? 0, final: finalSkillVals[k], native: k === native,
      search: `${def.label} ${STATS[def.stat].abbr} ${STATS[def.stat].label}`.toLowerCase().replace(/ё/g, "е"),
      minOff: !(v > 0), maxOff: v >= cap || stepCost(k, v) > pickupLeft
    };
  });
  const statSet = new Set(pickupRows.map(r => r.statKey));
  return {
    definingSkill: prof ? { name: kit.definingSkill.name, stat: STATS[kit.definingSkill.stat]?.abbr, value: s.defining,
      minOff: s.defining <= 1, maxOff: s.defining >= cap || profLeft < 1 } : null,
    profSkillRows: profKeys.map(k => {
      const v = s.profSkills[k] ?? 0;
      return {
        key: k, label: SKILLS[k].label, stat: STATS[SKILLS[k].stat].abbr, difficult: hardAtCreation(k),
        value: v, bonus: bonuses[k] ?? 0, final: finalSkillVals[k], native: k === native,
        minOff: v <= 1, maxOff: v >= cap || stepCost(k, v) > profLeft
      };
    }),
    pickupRows,
    skillStatFilters: [
      { key: "", label: "Все", on: !skillStat },
      ...STAT_KEYS.filter(k => statSet.has(k)).map(k => ({ key: k, label: STATS[k].abbr, on: skillStat === k })),
      { key: "__used", label: "Вложенные", on: skillStat === "__used" }
    ],
    skillQuery,
    profSpent, profBudget: CREATION.professionSkillPoints, profRemaining: CREATION.professionSkillPoints - profSpent,
    pickupBudget, pickupSpent, pickupRemaining: pickupBudget - pickupSpent, cap: CREATION.skillCapCreation,
    nativeLabel: SKILLS[native]?.label,
    easySkills: easySkills ? `${race && EASY_SKILL_RACES.includes(raceKey) ? race.name : prof?.name}: при создании сложные навыки стоят как простые.` : ""
  };
}

/** Шаг «Магия». */
export function prepareMagicContext({ wiz: s, magicGroups, magicFilter }) {
  return {
    magicGroups: magicGroups.map((g, gi) => {
      const f = magicFilter[gi] ?? {};
      const facet = (key, labels) => {
        const keys = [...new Set(g.items.map(i => i[key]).filter(Boolean))];
        return keys.length > 1 ? [{ key: "", label: "все", on: !f[key] }, ...keys.sort(compareRu).map(k => ({ key: k, label: labels?.[k] ?? k, on: f[key] === k }))] : null;
      };
      const chosenItems = g.items.filter(i => s.magic.includes(i.uuid));
      return {
        ...g, gi, chosen: chosenItems.length, chosenItems, full: !g.auto && chosenItems.length >= g.count,
        onlyPicked: !!f.onlyPicked,
        items: g.items.map(i => ({ ...i, checked: g.auto || s.magic.includes(i.uuid) })),
        // Фильтр — когда выбирать есть из чего
        filter: !g.auto && g.items.length > 8 ? { q: f.q ?? "", books: facet("book"), branches: g.kind === "invocation" ? facet("branch", BRANCH_LABELS) : null,
          elements: g.kind === "spell" ? facet("element", ELEMENT_LABELS) : null } : null
      };
    })
  };
}

/** Шаг «Снаряжение». */
export function prepareGearContext({ wiz: s, race, prof, cover, kit, pathSchool, lp, shopItems, shopState }) {
  // Дозаполним вес в старых черновиках корзины
  for (const b of s.shop) {
    if (b.weight === undefined) b.weight = shopItems.find(x => x.uuid === b.uuid)?.weight ?? 0;
  }
  const out = {
    gearOptions: kit.gearChoice.options.map(name => ({ name, checked: s.gear.includes(name) })),
    gearCount: kit.gearChoice.count,
    gearDone: s.gear.length === kit.gearChoice.count,
    gearFixed: kit.gearFixed,
    gearCover: kit.cover?.name ?? "",
    lifeItems: lp.effects?.items ?? [],
    moneyBase: kit.startingMoney,
    moneyDice: kit.moneyDice ?? "2d6",
    lifeCrowns: lp.effects?.crowns ?? 0
  };
  // Снаряжение школы вместо стандартного — только ведьмаку с ведьмачьими мечами в снаряжении профессии
  const baseKit = professionKit(prof, cover, s.variant);
  if (kitAllowsSchoolGear(baseKit)) {
    const pathLabel = pathSchool ? witcherSchools()[pathSchool]?.label ?? pathSchool : "";
    out.schoolGear = {
      on: !!s.schoolKit, baseMoney: baseKit.startingMoney,
      pickSchool: !pathSchool,
      pathLabel: pathSchool && SCHOOL_KITS[pathSchool] ? pathLabel : "",
      unavailable: pathSchool && !SCHOOL_KITS[pathSchool]
        ? `У «${pathLabel}» из жизненного пути нет комплекта в «Снаряжении ведьмака» — снаряжение по обычным правилам.` : "",
      schools: [{ key: "", label: "— школа —", selected: !SCHOOL_KITS[s.kitSchool] },
        ...Object.entries(SCHOOL_KITS).map(([key, k]) => ({ key, label: k.label, selected: key === s.kitSchool }))]
    };
  }
  const t = shopTotals(s, race, lp);
  const counts = { "": shopItems.length };
  for (const x of shopItems) counts[x.cat] = (counts[x.cat] ?? 0) + 1;
  const pct = t.budget > 0 ? Math.min(100, Math.round((t.spent / t.budget) * 100)) : 0;
  out.shop = {
    ...t, over: t.left < 0, pct,
    cats: [
      { key: "", label: "Все", count: counts[""] ?? 0 },
      ...Object.entries(SHOP_CATS).map(([key, label]) => ({ key, label, count: counts[key] ?? 0 }))
    ],
    basket: s.shop.map(x => ({ ...x, sum: x.cost * x.qty })),
    ...shopState
  };
  return out;
}

/** Шаг «Итог». */
export function buildSummaryContext({ wiz: s, actor, race, prof, cover, kit, variants, lp, isWitcher, nativeLanguageKey, magicGroups, validation = {} }) {
  const final = finalStats(s, race, lp);
  const skills = finalSkills(s, isWitcher, nativeLanguageKey, lp);
  const totals = shopTotals(s, race, lp);
  const magicChosen = chosenMagic(magicGroups, s);
  const moneyDetail = [
    s.money ? `старт ${s.money.total}` : "",
    lp.effects?.crowns ? `+ путь ${lp.effects.crowns}` : "",
    totals.spent ? `− лавка ${totals.spent}` : ""
  ].filter(Boolean).join(" ");
  const pendingSteps = STEPS.filter(x => x.id !== "summary" && validation[x.id])
    .map(x => ({ id: x.id, label: x.label, problem: validation[x.id] }));
  const shopList = s.shop.map(x => ({ label: x.qty > 1 ? `${x.name} ×${x.qty}` : x.name, img: x.img, cost: x.cost * x.qty }));
  const startGear = [...(kit?.gearFixed ?? []), ...s.gear, ...(lp.effects?.items ?? [])];
  return {
    art: prof?.img || race?.img || (actor?.img && !actor.img.includes("mystery-man") ? actor.img : ""),
    line: [race?.name, prof?.name, s.gender, s.age ? `${s.age} ${plural(s.age, "год", "года", "лет")}` : "",
      HOMELANDS[s.homeland]?.label].filter(Boolean).join(" · "),
    derived: derivedPreview(final, lp),
    skillList: Object.entries(skills).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || compareRu(SKILLS[a[0]].label, SKILLS[b[0]].label))
      .map(([k, v]) => ({ n: SKILLS[k].label, v })),
    magicList: magicChosen.map(i => ({ n: i.name, img: i.img })),
    gearList: startGear,
    shopList,
    definingName: kit?.definingSkill.name ?? "", definingValue: prof ? s.defining + (lp.effects?.definingBonus ?? 0) : 0,
    moneyDetail,
    pendingSteps,
    name: s.name, race: race?.name, profession: cover ? `${prof.name} (Легенда: ${cover.name})`
      : kit?.variant ? `${prof.name} (${variants?.options.find(o => o.key === s.variant)?.label})` : prof?.name, age: s.age, gender: s.gender,
    homeland: HOMELANDS[s.homeland]?.label ?? "—",
    stats: STAT_KEYS.map(k => ({ abbr: STATS[k].abbr, value: final[k] })),
    skills: Object.entries(skills).filter(([, v]) => v > 0).map(([k, v]) => `${SKILLS[k].label} ${v}`).join(", "),
    defining: prof ? `${kit.definingSkill.name} ${s.defining + (lp.effects?.definingBonus ?? 0)}` : "",
    money: totals.left,
    gear: startGear.join(", "),
    magic: magicChosen.map(i => i.name).join(", "),
    // Предметы жизненного пути уже показаны в startGear — не дублируем их здесь
    effects: effectsSummary(lp.effects, race).filter(line => !line.startsWith("предмет: "))
  };
}
