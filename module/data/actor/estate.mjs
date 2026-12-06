// Модель данных актёра «Владение» (`estate`, модуль #4 — Система недвижимости и владений).
// Личный дом, башня, хутор, особняк или замок партии в кронах (НЕ смешивается с макро-поселением `settlement`!).

import { int, str, html, moneySchema } from "../fields.mjs";
import {
  ESTATE_TIERS, ESTATE_ADDITIONS, ESTATE_FORTIFICATIONS, ESTATE_TRAPS,
  ESTATE_STAFF, ESTATE_REGIONS, estateRenownLevel
} from "../../config/estate.mjs";

const { ArrayField, BooleanField, SchemaField, ObjectField } = foundry.data.fields;
const bool = (initial = false) => new BooleanField({ initial });

export class EstateData extends foundry.abstract.TypeDataModel {

  static defineSchema() {
    return {
      tier: str("cottage", { choices: Object.keys(ESTATE_TIERS) }),
      region: str("novigrad", { choices: Object.keys(ESTATE_REGIONS) }),
      isRural: bool(false),
      ruin: new SchemaField({
        active: bool(false),
        cleared: bool(false),
        invested: int(0, { min: 0 }),
        targetCost: int(0, { min: 0 })
      }),
      upkeep: new SchemaField({
        unpaidMonths: int(0, { min: 0 }),
        bankAccountId: str(""),
        lastPaidAt: int(0)
      }),
      additions: new ArrayField(new SchemaField({
        id: str(""),
        key: str(""),
        status: str("built", { choices: ["building", "built"] }),
        finishAt: int(0),
        topic: str("")
      })),
      fortifications: new ArrayField(new SchemaField({
        id: str(""),
        key: str(""),
        status: str("built", { choices: ["building", "built", "damaged"] }),
        hp: int(0, { min: 0 }),
        maxHp: int(0, { min: 0 }),
        finishAt: int(0)
      })),
      traps: new ArrayField(new SchemaField({
        id: str(""),
        key: str(""),
        armed: bool(true)
      })),
      staff: new ArrayField(new SchemaField({
        id: str(""),
        role: str("fieldhand", { choices: Object.keys(ESTATE_STAFF) }),
        name: str(""),
        paid: bool(true)
      })),
      renown: new SchemaField({
        aestheticPurchased: int(0, { min: 0 }),
        eventsBonus: int(0),
        log: new ArrayField(new ObjectField())
      }),
      harvest: new SchemaField({
        mode: str("food", { choices: ["food", "reagents", "both"] }),
        nextAt: int(0),
        lastResult: str("")
      }),
      treasury: moneySchema(),
      description: html()
    };
  }

  prepareDerivedData() {
    const tierCfg = ESTATE_TIERS[this.tier] ?? ESTATE_TIERS.cottage;
    const regionCfg = ESTATE_REGIONS[this.region] ?? ESTATE_REGIONS.none;
    const rank = tierCfg.rank;
    const slotsMax = tierCfg.slots;
    const trapsMax = rank * 2;

    const builtAdd = (this.additions ?? []).filter(a => a.status === "built");
    const builtFort = (this.fortifications ?? []).filter(f => f.status === "built");
    const slotsUsed = (this.additions ?? []).reduce((s, a) => s + (ESTATE_ADDITIONS[a.key]?.slots ?? 1), 0);
    const trapsUsed = (this.traps ?? []).length;

    const hasAdd = key => builtAdd.some(a => a.key === key);
    const hasFort = key => builtFort.some(f => f.key === key);

    // Рейтинг безопасности (РБ): сумма РБ построенных неразрушенных укреплений + региональный (+1 в Нильфгаарде)
    const fortSr = builtFort.reduce((s, f) => s + (ESTATE_FORTIFICATIONS[f.key]?.sr ?? 0), 0);
    const sr = fortSr + (regionCfg.srBonus ?? 0);

    // Предметы мебели и отсеки хранения внутри estate.items
    let furnitureRenown = 0;
    let hasSoftBed = false;
    let hasArmchair = false;
    let hasDwarvenSafe = false;
    let hasCursedMirror = false;
    let cacheWeight = 0;
    let armoryCount = 0;
    const furnitureBonuses = [];

    for (const item of this.parent?.items ?? []) {
      const fl = item.flags?.vedmak ?? {};
      const comp = fl.compartment || "general";
      const qty = Number.isFinite(item.system?.quantity) ? item.system.quantity : 1;
      const w = (Number(item.system?.weight) || 0) * qty;
      if (comp === "cache") cacheWeight += w;
      if (comp === "armory") armoryCount += 1;

      const furn = fl.furniture;
      if (furn) {
        furnitureRenown += (Number(furn.renown) || 0) * qty;
        if (furn.key === "softBed" || furn.restHp) hasSoftBed = true;
        if (furn.key === "armchair" || furn.restSta) hasArmchair = true;
        if (furn.unlocksSafe || furn.key === "dwarvenSafe") hasDwarvenSafe = true;
        if (furn.cursedMirror || furn.key === "mirrorOfDesires") hasCursedMirror = true;
        if (furn.bonus) furnitureBonuses.push(`${item.name}: ${furn.bonus}`);
      }
    }

    const aestheticCap = rank * 5;
    const aestheticUsed = Math.min(aestheticCap, Math.max(0, Number(this.renown?.aestheticPurchased) || 0));
    const renownTotal = Math.max(0, aestheticUsed + (Number(this.renown?.eventsBonus) || 0) + furnitureRenown);
    const renownLevel = estateRenownLevel(renownTotal);

    // Содержание + жалование персонала
    const staffWages = (this.staff ?? []).reduce((s, st) => s + (ESTATE_STAFF[st.role]?.wage ?? 0), 0);
    const monthlyUpkeep = tierCfg.upkeep + staffWages;
    const inDecay = (this.upkeep?.unpaidMonths ?? 0) >= 3;

    // Вместимость Покоев для прислуги: 1 управляющий + 5 работников на каждые построенные Покои
    const quartersCount = builtAdd.filter(a => a.key === "servantsQuarters").length;
    const staffStewards = (this.staff ?? []).filter(s => s.role === "steward").length;
    const staffWorkers = (this.staff ?? []).filter(s => s.role !== "steward").length;
    const staffStewardsCap = Math.max(1, quartersCount);
    const staffWorkersCap = quartersCount * 5;
    const guardsCount = (this.staff ?? []).filter(s => s.role === "guard").length;
    const fieldhandsCount = (this.staff ?? []).filter(s => s.role === "fieldhand").length;

    // Бонусы отдыха во владении (для camp.mjs!)
    const hasWitcherGarden = hasAdd("witcherGarden");
    const hasInfirmary = hasAdd("infirmary");
    let hpPerDay = 0;
    const restParts = [];
    if (hasSoftBed) { hpPerDay += 2; restParts.push("Мягкая кровать +2 ПЗ"); }
    if (hasWitcherGarden) { hpPerDay += 2; restParts.push("Ведьмачий сад +2 ПЗ/Вын"); }
    if (hasInfirmary) { hpPerDay += 3; restParts.push("Хирургическая +3 ПЗ/дн"); }
    if (regionCfg.restBonus) { hpPerDay += regionCfg.restBonus; restParts.push(`${regionCfg.label} +${regionCfg.restBonus} ПЗ/Вын`); }
    if (inDecay) { hpPerDay -= 2; restParts.push("УПАДОК −2"); }

    const activeBonuses = [
      ...builtAdd.map(a => `${ESTATE_ADDITIONS[a.key]?.label ?? a.key}${a.topic ? ` (${a.topic})` : ""}: ${ESTATE_ADDITIONS[a.key]?.bonus ?? ""}`),
      ...builtFort.map(f => `${ESTATE_FORTIFICATIONS[f.key]?.label ?? f.key}: ${ESTATE_FORTIFICATIONS[f.key]?.bonus ?? ""}`),
      ...furnitureBonuses
    ];
    if (regionCfg.key !== "none") activeBonuses.push(`Регион (${regionCfg.label}): ${regionCfg.note}`);
    if (inDecay) activeBonuses.unshift("УПАДОК (3+ мес. без оплаты): −2 ко всем проверкам внутри владения!");

    this.derived = {
      tierCfg,
      regionCfg,
      rank,
      slotsMax,
      slotsUsed,
      slotsFree: Math.max(0, slotsMax - slotsUsed),
      trapsMax,
      trapsUsed,
      sr,
      furnitureRenown,
      aestheticCap,
      renownTotal,
      renownLevel,
      staffWages,
      monthlyUpkeep,
      inDecay,
      quartersCount,
      staffStewards,
      staffWorkers,
      staffStewardsCap,
      staffWorkersCap,
      staffOverCap: staffWorkers > staffWorkersCap && staffWorkers > 0,
      guardsCount,
      fieldhandsCount,
      harvestBonus: Math.min(5, fieldhandsCount) + (hasFort("mahakamIrrigation") ? 2 : 0),
      hasHiddenCache: hasAdd("hiddenCache"),
      hasSmugglersDen: hasAdd("smugglersDen"),
      hasInfirmary,
      hasBardStage: hasAdd("bardStage"),
      hasScryingSanctum: hasAdd("scryingSanctum"),
      hasArmory: hasAdd("armory"),
      hasAlchemistGreenhouse: hasAdd("alchemistGreenhouse"),
      hasDwarvenSafe,
      hasCursedMirror,
      cacheWeight: Math.round(cacheWeight * 10) / 10,
      cacheOver: cacheWeight > 20,
      armoryCount,
      armoryOver: armoryCount > 10,
      restBonuses: {
        hpPerDay,
        shortStaNote: hasArmchair ? "Кресло (+1 Вын при коротком отдыхе)" : "",
        note: restParts.join(" · ")
      },
      activeBonuses
    };
  }
}
