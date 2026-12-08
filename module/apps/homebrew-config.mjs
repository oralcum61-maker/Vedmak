// Окно настройки хоумрула (PLAN 4.310): одно на все хоумрулы, собирается по паспорту из config/homebrew-ui.mjs и
// реестру features/registry.mjs — главный переключатель, условие (если нужно), что даёт хоумрул, где он в игре,
// его доп. опции и кнопки связанных окон. Облик — как у окна «Боевых приёмов» (классы ct-config), у которого своё
// подробное окно (CombatTechniquesConfig): к нему карточка вкладки «Хоумрулы» ведёт напрямую.

import { SYSTEM_ID } from "../util.mjs";
import { homebrewFeature } from "../features/registry.mjs";
import { HOMEBREW_UI, optionLabel } from "../config/homebrew-ui.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const FormDataExtended = foundry.applications.ux.FormDataExtended;

const settingCfg = key => game.settings.settings.get(`${SYSTEM_ID}.${key}`) ?? null;
const getSetting = key => { try { return game.settings.get(SYSTEM_ID, key); } catch { return undefined; } };

/** Строка опции по зарегистрированной настройке: переключатель, список или число. */
function optionRow(key) {
  const cfg = settingCfg(key);
  if (!cfg) return null;
  const value = getSetting(key);
  const row = { key, label: optionLabel(cfg.name ?? key), hint: cfg.hint ?? "" };
  if (cfg.choices) {
    return { ...row, kind: "select", choices: Object.entries(cfg.choices).map(([k, label]) => ({ key: k, label, selected: k === value })) };
  }
  if (cfg.type === Number) {
    return { ...row, kind: "number", value, min: cfg.range?.min ?? "", max: cfg.range?.max ?? "", step: cfg.range?.step ?? 1 };
  }
  return { ...row, kind: "toggle", checked: !!value };
}

/** Ключи доп. опций хоумрула: из паспорта (по разделам) или из реестра одним разделом. */
function optionSections(feature, hb) {
  if (Array.isArray(hb.options) && hb.options.length) return hb.options;
  return feature.subs?.length ? [{ title: "Опции", keys: feature.subs }] : [];
}

export class HomebrewConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["vedmak", "vedmak-dialog", "ct-config", "hb-config"],
    window: { icon: "fa-solid fa-flask", resizable: true },
    position: { width: 620, height: "auto" },
    form: { handler: HomebrewConfig.#onSubmit, closeOnSubmit: true },
    actions: {
      runAction: HomebrewConfig.#onRunAction,
      resetDefaults: HomebrewConfig.#onResetDefaults
    }
  };

  static PARTS = {
    form: { template: "systems/vedmak/templates/apps/homebrew-config.hbs", scrollable: [".ct-cfg-scroll"] },
    footer: { template: "systems/vedmak/templates/apps/homebrew-config-footer.hbs" }
  };

  /** @param {object} options — `featureId`: id хоумрула из реестра */
  constructor(options = {}) {
    const featureId = options.featureId;
    super({ ...options, id: `vedmak-hb-${featureId}` });
    this.featureId = featureId;
  }

  get feature() { return homebrewFeature(this.featureId); }
  get ui() { return HOMEBREW_UI[this.featureId] ?? {}; }

  get title() { return `Хоумрул: ${this.ui.title ?? this.featureId}`; }

  async _prepareContext() {
    const f = this.feature, hb = this.ui;
    const masterCfg = settingCfg(f.master);
    const req = hb.requires ? settingCfg(hb.requires) : null;
    const sections = optionSections(f, hb)
      .map(sec => ({ title: sec.title, rows: sec.keys.map(optionRow).filter(Boolean) }))
      .filter(sec => sec.rows.length);
    return {
      title: hb.title ?? optionLabel(masterCfg?.name),
      enabled: !!getSetting(f.master),
      about: masterCfg?.hint ?? "",
      source: hb.source ?? "",
      gives: hb.gives ?? [],
      where: hb.where ?? "",
      requires: req ? {
        key: hb.requires, label: optionLabel(req.name), hint: req.hint ?? "", checked: !!getSetting(hb.requires)
      } : null,
      sections,
      hasOptions: sections.length > 0,
      actions: (hb.actions ?? []).map(a => ({ id: a.id, label: a.label, hint: a.hint ?? "" }))
    };
  }

  static async #onSubmit(_event, _form, formData) {
    const raw = formData?.object ?? new FormDataExtended(this.element).object;
    const f = this.feature, hb = this.ui;
    const sets = [];
    // Сначала опции и условие, затем главный переключатель: его onChange пересчитывает актёров уже с новыми опциями
    for (const sec of optionSections(f, hb)) {
      for (const key of sec.keys) {
        const cfg = settingCfg(key);
        if (!cfg) continue;
        let next;
        if (cfg.choices) next = String(raw[`opt.${key}`] ?? getSetting(key));
        else if (cfg.type === Number) {
          const n = Number(raw[`opt.${key}`]);
          next = Number.isFinite(n) ? n : getSetting(key);
        } else next = !!raw[`opt.${key}`];
        if (next !== getSetting(key)) sets.push([key, next]);
      }
    }
    if (hb.requires && !!raw[`req.${hb.requires}`] !== !!getSetting(hb.requires)) sets.push([hb.requires, !!raw[`req.${hb.requires}`]]);
    const master = !!raw.masterEnabled;
    if (master !== !!getSetting(f.master)) sets.push([f.master, master]);
    for (const [key, value] of sets) await game.settings.set(SYSTEM_ID, key, value);
    ui.notifications?.info?.(sets.length
      ? `Хоумрул «${hb.title}»: настройки сохранены.`
      : `Хоумрул «${hb.title}»: изменений нет.`);
  }

  static async #onRunAction(_event, target) {
    const action = (this.ui.actions ?? []).find(a => a.id === target.dataset.id);
    if (!action) return;
    if (action.menu) {
      const menu = game.settings.menus.get(`${SYSTEM_ID}.${action.menu}`);
      if (menu?.type) return new menu.type().render({ force: true });
      return;
    }
    try { await action.run?.(game.vedmak ?? {}); }
    catch (err) {
      console.error(`${SYSTEM_ID} | хоумрул ${this.featureId}: ${action.id}`, err);
      ui.notifications?.warn?.(`Не удалось открыть «${action.label}».`);
    }
  }

  static async #onResetDefaults() {
    const keys = optionSections(this.feature, this.ui).flatMap(s => s.keys);
    for (const key of keys) {
      const cfg = settingCfg(key);
      if (cfg && getSetting(key) !== cfg.default) await game.settings.set(SYSTEM_ID, key, cfg.default);
    }
    ui.notifications?.info?.(`Опции хоумрула «${this.ui.title}» сброшены на значения по умолчанию.`);
    this.render();
  }
}

/** Открыть окно хоумрула: у «Боевых приёмов» — их подробное окно; без права менять настройки мира — отказ. */
export async function openHomebrewConfig(featureId) {
  const f = homebrewFeature(featureId);
  if (!f) return null;
  if (!game.user?.can?.("SETTINGS_MODIFY")) {
    ui.notifications.warn("Хоумрулы настраивает только ведущий.");
    return null;
  }
  const own = HOMEBREW_UI[featureId]?.ownWindow;
  if (own) {
    const menu = game.settings.menus.get(`${SYSTEM_ID}.${own}`);
    return menu?.type ? new menu.type().render({ force: true }) : null;
  }
  const app = foundry.applications.instances.get(`vedmak-hb-${featureId}`) ?? new HomebrewConfig({ featureId });
  return app.render({ force: true });
}
