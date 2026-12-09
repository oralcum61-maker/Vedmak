// Персонаж игрока (корник стр. 20–60).

import { worldSetting } from "../../util.mjs";
import { int, str, html, moneySchema } from "../fields.mjs";
import { statsSchema, skillsSchema, resourcesSchema, prepareCommonDerived, resetModFields } from "./common.mjs";
import { glyphFx } from "../../config/crafting.mjs";
import { SOCIAL_TABLE, SOCIAL_OVERRIDES, REGIONS, witcherSchools, abilityBonus, socialLabel } from "../../config/character.mjs";
import { activeMagicalGift, hasGiftKey, LEY_LINES_CORE, GOETIA_DEMONS_CORE } from "../../config/tome-of-chaos-core.mjs";
import { ctEnabled, activeWitcherSets } from "../../config/combat-techniques.mjs";

const { SchemaField, BooleanField, ArrayField, ObjectField } = foundry.data.fields;

export class CharacterData extends foundry.abstract.TypeDataModel {

  static defineSchema() {
    return {
      stats: statsSchema(5),
      skills: skillsSchema(),
      ...resourcesSchema(),
      luck: new SchemaField({ value: int(0) }),
      toxicity: new SchemaField({ value: int(0, { min: 0 }) }),
      adrenaline: new SchemaField({ value: int(0, { min: 0 }), tempHp: int(0, { min: 0 }) }),
      // Высший вампир: Очки Крови (максимум — максимум ПЗ) и Шкала Зверя (0–10)
      blood: new SchemaField({ value: int(0, { min: 0 }) }),
      beast: new SchemaField({ value: int(0, { min: 0, max: 10 }) }),
      reputation: new SchemaField({ value: int(0), fame: str("") }),
      // Фокус расследования («Журнал ведьмака», стр. 146): хранится потеря — новый персонаж с полным Фокусом
      focus: new SchemaField({ lost: int(0, { min: 0 }) }),
      improvementPoints: new SchemaField({ value: int(0), total: int(0) }),
      // Кошелёк по валютам (config/money.mjs): крона — основная, остальные меняются по курсу
      // Жизненный путь: JSON с бросками (character/lifepath.mjs → readLifepath); показывается в «Дневнике»
      lifepath: str(""),
      money: moneySchema(),
      details: new SchemaField({
        age: str(""),
        gender: str(""),
        homeland: str(""),
        homelandKey: str(""),
        origin: str(""),
        languageNative: str(""),
        appearance: str(""),
        personality: str(""),
        values: str(""),
        school: str("")
      }),
      // Социальный статус: территория (пусто — из настроек мира), «опасение» (шрам, поступки, стр. 21)
      // и ручная правка ведущего (пусто — расчёт по таблице расы и территории)
      social: new SchemaField({
        region: str(""),
        feared: new BooleanField({ initial: false }),
        override: str("", { choices: Object.keys(SOCIAL_OVERRIDES) })
      }),
      // Зависимости (стр. 32): дни без дозы увеличивают сложность
      addictions: new ArrayField(new SchemaField({ name: str(""), days: int(0, { min: 0 }) })),
      // Личная Дурная слава по регионам ({ [regionKey]: { heat, evidence, history } })
      wanted: new ObjectField({ initial: {} }),
      // Личная репутация во фракциях ({ [factionId]: { standing, standing100, deeds } })
      factionStandings: new ObjectField({ initial: {} }),
      biography: html(),
      notes: html()
    };
  }

  /** Раса и профессия берутся из вложенных предметов (не больше одного каждого типа). */
  get race() { return this.parent.itemTypes.race?.[0] ?? null; }
  get profession() { return this.parent.itemTypes.profession?.[0] ?? null; }
  get raceKey() { return this.race?.system.key ?? ""; }
  get professionKey() { return this.profession?.system.key ?? ""; }

  prepareBaseData() {
    resetModFields(this);
  }

  prepareDerivedData() {
    const actor = this.parent;
    const race = this.race?.system;
    const prof = this.profession?.system;
    const ctOn = ctEnabled();
    const schoolsMap = witcherSchools();
    // Школа корника или своя (настройка «Ведьмачьи школы»): Энергия, СД, поправки как у расы
    const school = schoolsMap[this.details.school] ?? {};

    // Модификаторы расы, надетых реликвий, глифов, приёмов и подсчёт мутагенов/имплантов — за один проход по items
    const extra = { hp: 0, sta: 0, vigor: 0, stun: 0, rec: 0, run: 0, enc: 0, damage: 0, meleeDamage: 0 };
    const caps = {}, floors = {};
    let innateArmor = 0, meleeBodyMod = 0;
    let extraSchoolEv = 0, extraSchoolVigor = 0;
    let mutagenCount = 0, implantCount = 0;
    const itemMods = [];
    for (const item of actor.items) {
      const s = item.system;
      const type = item.type;
      if (type === "armor" && s.equipped) {
        if (s.mods?.length) itemMods.push(...s.mods);
        // Глифовы слова на надетой броне («Заблуждение», «Защита») — поправки как у самой брони (PLAN 4.179)
        for (const e of s.enhancements ?? []) {
          if (e.kind === "glyph") {
            const gm = glyphFx(e.name)?.mods;
            if (gm?.length) itemMods.push(...gm);
          }
        }
      } else if (type === "weapon" && s.equipped) {
        if (s.mods?.length) itemMods.push(...s.mods);
      } else if (type === "alchemical" && s.isMutagen && s.applied) {
        if (s.mods?.length) itemMods.push(...s.mods);
        // Вживлённые руны и глифы — отдельно: гнёзд мутагенов они не занимают (автор, 07.10)
        const imp = item.flags?.vedmak?.implant;
        if (!imp) mutagenCount++;
        else if (!imp.extra) implantCount++;
      } else if (type === "gear") {
        // Нанесённая татуировка «Офира и Зеррикании» и надетые протезы/модификации
        if (s.mods?.length && (s.tattoo?.applied || (s.equipped && (s.category === "prosthetic" || s.category === "prostheticMod")))) {
          itemMods.push(...s.mods);
        }
      } else if (type === "technique" && ctOn && s.learned) {
        if (s.mods?.length) itemMods.push(...s.mods);
        if (s.isSchool && s.schoolKey && s.schoolKey !== this.details.school) {
          const sc = schoolsMap[s.schoolKey];
          if (sc) {
            if (sc.mods?.length) itemMods.push(...sc.mods);
            if (sc.ev) extraSchoolEv += sc.ev;
            if (sc.vigor) extraSchoolVigor += sc.vigor;
          }
        }
      }
    }
    // Хоумрул «Боевые приёмы»: комплекты ведьмачьей брони (стр. 12) и трата Реа на реакции
    const wSets = activeWitcherSets(actor);
    if (wSets.has("viper")) itemMods.push({ target: "skills.stealth", value: 2 });
    if (wSets.has("griffin")) {
      itemMods.push({ target: "skills.spellCasting", value: 2 }, { target: "skills.resistMagic", value: 1 });
    }
    if (wSets.has("bear")) {
      itemMods.push({ target: "skills.intimidation", value: 2 }, { target: "skills.endurance", value: 2 });
    }
    if (ctOn) {
      // Временная трата Реа на реакции в активном бою (восстанавливается по окончании боя)
      const refSpent = Math.max(0, Number(actor.flags?.vedmak?.ctRefSpent ?? 0));
      if (refSpent > 0) itemMods.push({ target: "stats.ref", value: -refSpent });
    }
    this.derived ??= {};
    this.derived.mutagens = mutagenCount;
    this.derived.implants = implantCount;
    for (const { target, value } of [...(race?.mods ?? []), ...(school.mods ?? []), ...itemMods]) {
      const [group, key] = target.split(".");
      if (group === "stats" && this.stats[key]) this.stats[key].mod += value;
      else if (group === "skills" && this.skills[key]) this.skills[key].mod += value;
      else if (group === "bonus" && key in extra) extra[key] += value;
      else if (group === "cap") caps[key] = Math.min(caps[key] ?? Infinity, value);
      else if (group === "floor") floors[key] = Math.max(floors[key] ?? -Infinity, value);
      else if (target === "armor") innateArmor += value;
      else if (target === "melee.body") meleeBodyMod += value;
    }

    // Древо профессии: Энергия и порог токсичности
    let toxicity = 0;
    if (prof?.definingSkill?.mechanic) {
      const b = abilityBonus(prof.definingSkill.mechanic, prof.definingSkill.value);
      extra.vigor += b.vigor ?? 0;
      toxicity += b.toxicity ?? 0;
    }
    // Энергия ветвей — общий пул: у жреца «Божественная сила» и «Единение с природой» складываются, но вместе дают не
    // больше, чем одна на 10-м уровне (Энергия 12, «значение Энергии общее» — решение 10.10)
    let treeVigor = 0, treeVigorCap = 0;
    for (const branch of prof?.branches ?? []) {
      for (const ab of branch.abilities) {
        const b = abilityBonus(ab.mechanic, ab.value);
        if (b.vigor !== undefined) {
          treeVigor += b.vigor;
          treeVigorCap = Math.max(treeVigorCap, abilityBonus(ab.mechanic, 10).vigor);
        }
        toxicity += b.toxicity ?? 0;
      }
    }
    extra.vigor += Math.min(treeVigor, treeVigorCap);
    // «Рождённый для битвы» Варвара (PLAN 4.355): +1 ПЗ и Вын за каждые 2 уровня
    for (const branch of prof?.branches ?? []) for (const ab of branch.abilities) {
      // «Солдатская выдержка» Наёмника: +1 Вын за уровень (PLAN 4.356)
      if (ab.name === "Солдатская выдержка" && prof.key === "mercenary-leo") extra.sta = (extra.sta ?? 0) + (ab.value || 0);
      if (ab.name === "Рождённый для битвы" && (prof.key === "barbarian" || !prof.key)) {
        extra.hp = (extra.hp ?? 0) + Math.floor((ab.value || 0) / 2);
        extra.sta = (extra.sta ?? 0) + Math.floor((ab.value || 0) / 2);
      }
    }
    extra.vigor += (school.vigor ?? 0) + extraSchoolVigor;

    // Один проход по активным эффектам актёра: Лей-линия, откат, Гоэтия (Рогатый), Истинная и Медвежья формы, шкура, двимерит, токсичность
    let leyLine = null, leyDrainStacks = 0, hornedFloor = 0;
    let trueFormEff = null, bearForm = null, dimeritiumEff = null;
    let activeTox = 0;
    const hideResist = [];
    for (const e of actor.effects) {
      if (!e.active) continue;
      const vf = e.flags?.vedmak;
      if (!vf) continue;
      if (!leyLine && vf.leyLine && LEY_LINES_CORE[vf.leyLine.element]) leyLine = vf.leyLine.element;
      if (vf.leyDrain) leyDrainStacks += Number(vf.leyDrain.stacks) || 1;
      if (vf.goetiaPact && vf.goetiaPact.demon === "horned" && vf.goetiaPact.bound) {
        hornedFloor = Math.max(hornedFloor, vf.goetiaPact.greater ? GOETIA_DEMONS_CORE.horned.greaterBoundFloor : GOETIA_DEMONS_CORE.horned.boundFloor);
      }
      if (!trueFormEff && vf.trueForm) trueFormEff = e;
      if (!bearForm && vf.bearForm) bearForm = vf.bearForm;
      if (vf.bearHide?.resist?.length) hideResist.push(...vf.bearHide.resist);
      if (!dimeritiumEff && vf.dimeritium) dimeritiumEff = e;
      const tox = vf.alchemy?.toxicity;
      if (tox) activeTox += tox;
    }

    // «Том Хаоса»: Магический дар (Энергия 2 для не-магов, стр. 74), Лей-линии (+4/−2×N, стр. 9),
    // Связанный Рогатый (Реа и Лвк ≥ 12/14, стр. 141) и побочный эффект Криокинеза (−6 Скор, −4 Реа при Замораживании)
    const gift = activeMagicalGift(actor);
    if (gift && (prof?.vigor ?? 0) + extra.vigor === 0) extra.vigor += 2;
    extra.vigor += (leyLine === "mixed" ? 4 : 0) - leyDrainStacks * 2;
    if (hornedFloor) {
      floors.ref = Math.max(floors.ref ?? -Infinity, hornedFloor);
      floors.dex = Math.max(floors.dex ?? -Infinity, hornedFloor);
    }
    if (gift?.key === "cryokinesis" && actor.statuses?.has("frozen")) {
      this.stats.spd.mod -= 3;
      this.stats.ref.mod -= 3;
    }

    const trueForm = trueFormEff?.flags.vedmak.trueForm ?? null;
    prepareCommonDerived(this, {
      baseVigor: prof?.vigor ?? 0, bodyType: "humanoid", innateArmor, extra, caps, floors, evMod: (school.ev ?? 0) + extraSchoolEv,
      // Тел в Истинной форме — только урон в ближнем бою (homebrew v3): максимум ПЗ и Вын не пересчитываются
      meleeBodyMod: meleeBodyMod + (trueForm?.body ?? 0), naturalArmor: trueForm?.armor ?? bearForm?.armor ?? 0, wornOff: !!(trueForm || bearForm),
      hpMult: bearForm ? 2 : 1,
      witcherSets: wSets,
      dimeritium: dimeritiumEff
    });
    this.derived.trueForm = !!trueForm;
    this.derived.witcherSets = [...wSets];
    this.derived.bearForm = bearForm ? { resist: bearForm.resist ?? ["bludgeoning"] } : null;
    // «Медвежья шкура» берсерка в облике человека: сопротивления без восприимчивости медведя к серебру
    this.derived.hideResist = hideResist;
    this.luck.max = this.stats.luck.total;
    // Максимум ОК — максимум ПЗ обычной формы (временные ПЗ Истинной формы не считаются); у Заклинателя крови вдвое
    // («Кровавый сосуд», homebrew v3). Порог крови — сколько ОК можно пропустить за раунд без перегрузки.
    const formHp = trueFormEff?.flags.vedmak.hpBonus ?? 0;
    const isBlood = race?.resource === "blood";
    const vessel = isBlood && race.activeRoles?.includes("bloodMage") ? 2 : 1;
    this.blood.max = isBlood ? Math.max(0, this.hp.max - formHp) * vessel : 0;
    this.blood.enabled = isBlood;
    this.blood.threshold = isBlood ? (race.bloodThreshold ?? 0) : 0;
    this.toxicity.max = 100 + toxicity;
    // Токсичность: ручное значение + действующие эликсиры и отвары (стр. 247)
    this.toxicity.active = activeTox;
    this.toxicity.total = this.toxicity.value + activeTox;
    this.toxicity.over = this.toxicity.total > this.toxicity.max;
    this.derived.innateArmor = innateArmor;
    this.derived.social = this.socialStatus(undefined, { gift });
    // Фокус = (Воля + Инт) / 2 × 3 — та же основа, что у Решительности (× 5)
    this.focus.max = this.derived.resolve / 5 * 3;
    this.focus.value = Math.max(0, this.focus.max - this.focus.lost);
  }

  /** Группы для таблицы статуса: раса и (для магов) «маги». */
  get socialGroups() {
    return this._socialGroupsWithGift(undefined);
  }

  _socialGroupsWithGift(gift) {
    const groups = [];
    const race = this.raceKey;
    if (race) groups.push(race);
    // Маги дополнений и фанатских книг для окружающих тоже маги
    if (["mage", "waterMage", "fireMage", "necromancer", "demonologistAlz"].includes(this.professionKey)) groups.push("mage");
    // Побочный эффект Магического дара «Увидеть Ауру» (стр. 75): окружающие считают носителя магом
    const hasSeeAura = gift !== undefined ? gift?.key === "seeAura" : hasGiftKey(this.parent, "seeAura");
    if (hasSeeAura && !groups.includes("mage")) groups.push("mage");
    return groups;
  }

  /** Социальный статус на текущей территории (стр. 21): худшее отношение из всех групп персонажа либо ручная правка ведущего. */
  socialStatus(regionKey, opts = {}) {
    let region = regionKey || this.social.region;
    if (!region) {
      region = worldSetting("region", "north");
    }
    const row = SOCIAL_TABLE[region] ?? SOCIAL_TABLE.north;
    const baseFeared = opts.feared !== undefined ? !!opts.feared : !!this.social.feared;
    const status = { region, regionLabel: REGIONS[region]?.label ?? region, level: "equal", feared: baseFeared };
    const rank = { equal: 0, tolerated: 1, hated: 2 };
    const groups = opts.gift !== undefined ? this._socialGroupsWithGift(opts.gift) : this.socialGroups;
    for (const g of groups) {
      const s = row[g];
      if (!s) continue;
      if (rank[s.level] > rank[status.level]) status.level = s.level;
      if (s.feared) status.feared = true;
    }
    // Побочный эффект Магического дара «Аура Страха» (стр. 74): социальное положение на 1 ступень ниже (минимум «Ненависть»)
    const hasFearAura = opts.gift !== undefined ? opts.gift?.key === "fearAura" : hasGiftKey(this.parent, "fearAura");
    if (hasFearAura) {
      const order = ["equal", "tolerated", "hated"];
      const idx = order.indexOf(status.level);
      if (idx >= 0 && idx < order.length - 1) status.level = order[idx + 1];
    }
    status.autoLevel = status.level;
    status.autoFeared = status.feared;
    status.autoLabel = socialLabel(status);
    const ov = !regionKey && this.social.override ? SOCIAL_OVERRIDES[this.social.override] : null;
    if (ov && !ov.auto) {
      status.level = ov.level;
      status.feared = !!ov.feared;
      status.overridden = true;
    } else {
      status.overridden = false;
    }
    status.label = socialLabel(status);
    return status;
  }
}
