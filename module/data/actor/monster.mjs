// Чудовище / НИП бестиария (корник стр. 267–313).

import { worldSetting } from "../../util.mjs";
import { int, str, html, source, moneySchema } from "../fields.mjs";
import {
  statsSchema, skillsSchema, resourcesSchema, prepareCommonDerived, resetModFields,
  collectActorItemMods, applyActorMods
} from "./common.mjs";
import { BOOK_METEORITE_CLASSES, BOOK_SILVER_CLASSES } from "../../config/combat.mjs";
import { ctEnabled } from "../../config/combat-techniques.mjs";

const { SchemaField, ArrayField, StringField, BooleanField } = foundry.data.fields;

export const MONSTER_CLASSES = {
  humanoid:  "Гуманоиды",
  beast:     "Звери",
  cursed:    "Проклятые",
  necrophage:"Трупоеды",
  hybrid:    "Гибриды",
  specter:   "Духи",
  insectoid: "Инсектоиды",
  elementa:  "Духи стихий",
  relict:    "Реликты",
  ogroid:    "Огры",
  draconid:  "Дракониды",
  vampire:   "Вампиры"
};

export const THREAT_COMPLEXITY = { simple: "Простые", medium: "Средние", complex: "Сложные" };
export const THREAT_DIFFICULTY = { easy: "Обычные", uncommon: "Незаурядные", hard: "Трудные" };

/** Против какого металла чудовище уязвимо. */
export const MATERIAL_WEAKNESS = {
  auto: "По классу",
  silver: "Серебро",
  meteorite: "Метеоритная сталь",
  none: "Нет (обычное оружие — полный урон)"
};

/** Разделы блока способностей в бестиарии (стр. 267). */
export const ABILITY_KINDS = {
  ability:  "Способность",
  weakness: "Уязвимость",
  variant:  "Разновидность",
  service:  "Услуги",
  note:     "Заметка"
};

export class MonsterData extends foundry.abstract.TypeDataModel {

  /** Профессия НИП (PLAN 4.259): предмет «Профессия» на актёре — определяющий навык и древо, как у персонажа. */
  get profession() { return this.parent?.itemTypes?.profession?.[0] ?? null; }
  get professionKey() { return this.profession?.system.key ?? ""; }

  static defineSchema() {
    const keys = () => new ArrayField(new StringField({ required: true, blank: false }));
    return {
      stats: statsSchema(5),
      skills: skillsSchema(),
      ...resourcesSchema(),
      monsterClass: str("humanoid"),
      threat: new SchemaField({ complexity: str("simple"), difficulty: str("easy") }),
      bounty: int(0),
      // Кошелёк НИП-гуманоида (PLAN 4.358): те же валюты, что у персонажа; у чудовищ поле есть, но на листе не показывается
      money: moneySchema(),
      armor: int(0, { min: 0 }),
      vigor: int(0),
      bodyType: str("monster", { choices: ["humanoid", "monster"] }),
      // Анатомия для таблиц критических ранений хвоста и крыльев (хоумрул Tails & Wings)
      anatomy: str("auto"),
      size: str("medium"),
      materialWeakness: str("auto"),
      resistances: keys(),
      susceptibilities: keys(),
      immunities: keys(),
      // Духи и духи стихий: без органов и (у духов) без ног (стр. 159)
      noAnatomy: new BooleanField({ initial: false }),
      noLegs: new BooleanField({ initial: false }),
      info: new SchemaField({
        height: str(""), weight: str(""), habitat: str(""), intelligence: str(""), organization: str(""),
        senses: str(""),
        // Сопротивления и невосприимчивости словами — то, что не ложится в ключи («магия, влияющая на разум»)
        resistText: str(""), immunityText: str(""), susceptText: str("")
      }),
      knowledge: new SchemaField({
        commonDC: int(14), witcherDC: int(14)
      }),
      // Способности, уязвимости, разновидности, услуги НИП: название, раздел, описание (HTML)
      abilities: new ArrayField(new SchemaField({
        name: str(""), kind: str("ability"), description: str("")
      })),
      // Добыча: количество — формулой из книги («1d6/2»), uuid — ссылка на предмет компендиума,
      // taken — монеты уже взяты (отмечает ведущий по сокету, «вернуть» снимает отметку)
      loot: new ArrayField(new SchemaField({
        name: str(""), quantity: str("1"), uuid: str(""), taken: new BooleanField({ initial: false })
      })),
      description: html(),
      commonKnowledge: html(),
      witcherKnowledge: html(),
      notes: html(),
      // Что ведущий открыл игрокам: видно и наблюдателю, и на коротком листе («Ограниченный»)
      playerNotes: html(),
      source: source()
    };
  }

  /**
   * Металл, к которому чудовище восприимчиво: "silver" | "meteorite" | null.
   * Без правила «Чудовища из книг» — все, кроме зверей и гуманоидов, боятся серебра (стр. 162).
   */
  get weakness() {
    if (this.materialWeakness === "none") return null;
    if (this.materialWeakness !== "auto") return this.materialWeakness;
    const cls = this.monsterClass;
    if (cls === "humanoid") return null;
    if (worldSetting("booksMonsters", false)) {
      if (BOOK_SILVER_CLASSES.includes(cls)) return "silver";
      if (BOOK_METEORITE_CLASSES.includes(cls)) return "meteorite";
      return null;
    }
    return cls === "beast" ? null : "silver";
  }

  /** Нет органов — «органные» криты заменяются бонусным уроном (стр. 159). */
  get lacksAnatomy() { return this.noAnatomy || ["specter", "elementa"].includes(this.monsterClass); }

  /** Нет ног — попадание в ноги перебрасывается (духи). */
  get lacksLegs() { return this.noLegs || this.monsterClass === "specter"; }

  /**
   * Гуманоид — класс «Гуманоиды» или таблица частей тела «Гуманоид» (PLAN 4.358): у такого НИП снаряжение как у
   * персонажа — кошелёк, нагрузка, обмен и боевые приёмы (хоумрул). У чудовищ — только атаки.
   */
  get isHumanoid() { return this.monsterClass === "humanoid" || this.bodyType === "humanoid"; }

  prepareBaseData() {
    resetModFields(this);
  }

  /** Эффективный пресет анатомии для таблиц критических ранений 2d6 (хоумрул Tails & Wings). */
  get effectiveAnatomy() {
    if (this.bodyType === "humanoid") return "fourNoTail";
    if (this.anatomy && this.anatomy !== "auto") return this.anatomy;
    const cls = this.monsterClass;
    if (["humanoid", "ogroid", "specter", "elementa", "vampire"].includes(cls)) return "fourNoTail";
    const name = String(this.parent?.name ?? "").toLowerCase();
    const wepText = (this.parent?.itemTypes?.weapon ?? []).map(w => w.name).join(" ").toLowerCase();
    const abText = (this.abilities ?? []).map(a => `${a.name} ${a.description}`).join(" ").toLowerCase();
    const text = `${name} ${wepText} ${abText}`;
    const hasWing = /крыл|пол[её]т|летуч|гарпи|сирен|виверн|куролиск|василиск|вилохвост|ослизг|дракон|грифон|мантикор|феникс|эхидн/.test(text);
    const hasTail = /хвост|виверн|куролиск|василиск|вилохвост|ослизг|дракон|грифон|мантикор|волк|кошк|пантер|бес|чёрт|черт|кикимор|скорпион|ящер|шаэлмаар|альгул/.test(text);
    const isSix = /дракон|грифон|мантикор/.test(name) && !/виверн|вилохвост|василиск|куролиск|ослизг/.test(name);
    if (isSix) return hasTail ? "sixWithTail" : "sixNoTail";
    if (cls === "draconid") return hasWing ? (hasTail ? "fourWingsWithTail" : "fourWingsNoTail") : (hasTail ? "fourWithTail" : "fourNoTail");
    if (cls === "hybrid") {
      if (/гарпи|сирен|эхидн|суккуб/.test(name)) return /суккуб/.test(name) ? "fourNoTail" : "fourWingsNoTail";
      if (hasWing && hasTail) return /грифон|мантикор/.test(name) ? "sixWithTail" : "fourWingsWithTail";
      if (hasWing) return "fourWingsNoTail";
      return hasTail ? "fourWithTail" : "fourNoTail";
    }
    if (hasWing && hasTail) return "fourWingsWithTail";
    if (hasWing) return "fourWingsNoTail";
    if (hasTail) return "fourWithTail";
    return "fourNoTail";
  }

  prepareDerivedData() {
    const ctOn = ctEnabled();
    const extra = { hp: 0, sta: 0, vigor: 0, stun: 0, rec: 0, run: 0, enc: 0, damage: 0, meleeDamage: 0 };
    const caps = {}, floors = {};
    let innateArmor = 0, meleeBodyMod = 0, evMod = 0;
    let wSets = null;
    if (this.isHumanoid) {
      const collected = collectActorItemMods(this.parent, { ctOn });
      wSets = collected.witcherSets;
      evMod = collected.extraSchoolEv;
      extra.vigor += collected.extraSchoolVigor;
      ({ innateArmor, meleeBodyMod } = applyActorMods(this, collected.itemMods, { extra, caps, floors }));
    } else if (ctOn) {
      const refSpent = Math.max(0, Number(this.parent?.flags?.vedmak?.ctRefSpent ?? 0));
      if (refSpent > 0) this.stats.ref.mod -= refSpent;
    }
    prepareCommonDerived(this, {
      baseVigor: this.vigor, naturalArmor: this.armor, innateArmor, bodyType: this.bodyType,
      extra, caps, floors, evMod, meleeBodyMod, witcherSets: wSets
    });
    if (wSets) this.derived.witcherSets = [...wSets];
    this.luck = { value: 0, max: 0 };
  }
}
