// Поселение (PLAN 4.183, 4.185) по журналу мира manorlords: календарь (год, месяц, неделя), семьи, одобрение 0–10,
// Контроль, Ополчение, казна — Богатство (1 = 500 монет валюты мира), склад — свободный список ресурсов; постройки —
// актёры «Постройка» мира с uuid этого поселения (PLAN 4.198). Правила недели — settlement/rules.mjs; производные (дома, бездомные, работа,
// шансы месяца, прогноз недели) считаются здесь из тех же правил.

import { int, num, str, html } from "../fields.mjs";
import { calendar, APPROVAL_MAX, TAXES, managerSkillOf, managerDice } from "../../config/settlement-core.mjs";
import { SKILLS } from "../../config/skills.mjs";
import { summarize, simulateWeek, buildingState } from "../../settlement/rules.mjs";

const { ArrayField, ObjectField, SchemaField } = foundry.data.fields;

/* Аудит R3 (PERF-2): индекс построек по поселению вместо обхода всех актёров мира на каждый пересчёт.
   Строится лениво после загрузки мира и сбрасывается при создании, правке и удалении построек. */
let buildingIndexCache = null;
function buildingIndex() {
  if (buildingIndexCache) return buildingIndexCache;
  const index = new Map();
  for (const a of game.actors ?? []) {
    if (a.type !== "building" || !a.system?.settlement) continue;
    if (!index.has(a.system.settlement)) index.set(a.system.settlement, []);
    index.get(a.system.settlement).push(a);
  }
  // До конца загрузки мира коллекция актёров неполная — такой индекс не запоминаем
  if (game.ready) buildingIndexCache = index;
  return index;
}
/** Сбросить индекс построек (правка постройки, загрузка мира). */
export function invalidateBuildingIndex() { buildingIndexCache = null; }
/** Все постройки мира, привязанные к поселениям (по индексу). */
export function indexedBuildings() { return [...buildingIndex().values()].flat(); }
Hooks.once("ready", invalidateBuildingIndex);
for (const hook of ["createActor", "updateActor", "deleteActor"]) {
  Hooks.on(hook, doc => { if (doc.type === "building") invalidateBuildingIndex(); });
}

export class SettlementData extends foundry.abstract.TypeDataModel {

  static defineSchema() {
    return {
      year: int(1, { min: 1 }),
      month: int(4, { min: 1, max: 12 }),
      week: int(1, { min: 1, max: 4 }),
      families: int(2, { min: 0 }),
      approval: int(5, { min: 0, max: APPROVAL_MAX }),
      control: int(0, { min: 0 }),
      militia: int(0, { min: 0 }),
      wealth: num(0, { min: 0 }),
      taxes: str("low", { choices: Object.keys(TAXES) }),
      // Склад: { "Еда": 10, "Древесина": 12, … }
      stock: new ObjectField({ initial: () => ({ "Еда": 10, "Топливо": 6, "Древесина": 12 }) }),
      // Летопись: последние недели — отчёты simulateWeek
      log: new ArrayField(new ObjectField()),
      // Караваны (PLAN 4.203): каждую неделю — ресурс в другое поселение
      routes: new ArrayField(new SchemaField({ id: str(""), to: str(""), resource: str(""), qty: num(1, { min: 0 }) })),
      // Осада (PLAN 4.203): отряды под стенами (uuid) и сколько недель
      siege: new SchemaField({ units: new ArrayField(str("")), weeks: int(0, { min: 0 }) }),
      // События месяца (PLAN 4.206): ждут решения правителя; последствия надолго — на недели
      decisions: new ArrayField(new SchemaField({ id: str(""), key: str(""), year: int(1), month: int(1), week: int(1) })),
      modifiers: new ArrayField(new ObjectField()),
      // Недель с нехваткой нужд в этом месяце (настройка «одобрение от нужд», PLAN 4.210)
      monthShort: int(0, { min: 0 }),
      description: html()
    };
  }

  /**
   * Актёры-постройки поселения: в порядке листа, затем по времени создания (от порядка зависят очередь строителей и
   * раздача семей). Пока мир загружается, коллекции актёров ещё нет — пусто; поселения пересчитываются после загрузки.
   */
  get buildingActors() {
    const uuid = this.parent?.uuid;
    if (!uuid || !game.actors || this.parent.pack) return [];
    const born = a => a._stats?.createdTime ?? 0;
    return [...(buildingIndex().get(uuid) ?? [])]
      .sort((a, b) => (a.sort - b.sort) || (born(a) - born(b)) || (a.id < b.id ? -1 : 1));
  }

  /** Постройки поселения для правил: с управляющим — его имя, навык и кубики (PLAN 4.203). Кэшируется на цикл prepareDerivedData. */
  get buildings() {
    if (this._buildingsCache) return this._buildingsCache;
    return this.buildingActors.map(a => {
      const b = buildingState(a);
      const who = a.system.managerActor;
      if (who?.documentName === "Actor" && who.system?.skills) {
        const skill = managerSkillOf(b.key, b.group, a.system.managerSkill);
        const value = who.system.skills[skill]?.total ?? 0;
        b.manager = { name: who.name, skill, label: SKILLS[skill]?.label ?? skill, value, dice: managerDice(value) };
      }
      return b;
    });
  }

  /** Склад числами (неверное — 0). */
  get stockMap() {
    return Object.fromEntries(Object.entries(this.stock ?? {}).map(([k, v]) => [k, Number(v) || 0]));
  }

  /** Состояние для правил недели. */
  get state() {
    return { year: this.year, month: this.month, week: this.week, families: this.families, approval: this.approval,
      control: this.control, wealth: this.wealth, taxes: this.taxes, stock: this.stockMap, buildings: this.buildings,
      siege: this.siege?.units?.length > 0, modifiers: this.modifiers ?? [], monthShort: this.monthShort ?? 0 };
  }

  prepareDerivedData() {
    this._buildingsCache = null;
    if (!game.ready) {
      this.calendar = {};
      this.summary = {};
      this.forecast = {};
      return;
    }
    this._buildingsCache = this.buildings;
    const state = this.state;
    this.calendar = calendar(state);
    this.summary = summarize(state);
    // Прогноз: что принесёт неделя в среднем (передаём готовый summary без повторного расчёта)
    this.forecast = simulateWeek(state, { forecast: true, summary: this.summary }).report;
  }
}
