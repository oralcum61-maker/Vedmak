// Меню настроек мира для хоумрула «Путь охотника»:
// редактирование базовых СЛ поиска дичи (6 местностей), добывания (3 класса дичи + рыбалка),
// разделки, 3 уровней сложности для выпадающего списка в окне охоты и прав игроков.

import { HUNT_SETTINGS_DEFAULTS, huntOptions, HUNT_TERRAINS, HUNT_PREY_TIERS } from "../config/hunters-path.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const FormDataExtended = foundry.applications.ux.FormDataExtended;

export class HuntingConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-hunting-config",
    tag: "form",
    classes: ["vedmak", "vedmak-dialog", "hunting-config"],
    window: { title: "Путь охотника: сложности охоты и поиска дичи", icon: "fa-solid fa-paw", resizable: true },
    position: { width: 640, height: "auto" },
    form: { handler: HuntingConfig.#onSubmit, closeOnSubmit: true },
    actions: {
      resetDefaults: HuntingConfig.#onResetDefaults
    }
  };

  static PARTS = {
    form: { template: "systems/vedmak/templates/apps/hunting-config.hbs", scrollable: [".hp-cfg-scroll"] }
  };

  async _prepareContext() {
    const opts = huntOptions();
    const terrains = Object.entries(HUNT_TERRAINS).map(([key, cfg]) => ({
      key,
      label: cfg.label,
      hint: cfg.hint,
      dc: opts.terrainDc[key] ?? cfg.dc,
      defaultDc: HUNT_SETTINGS_DEFAULTS.terrainDc[key] ?? cfg.dc
    }));
    const prey = Object.entries(HUNT_PREY_TIERS).map(([key, cfg]) => ({
      key,
      label: cfg.label,
      dc: opts.preyDc[key] ?? cfg.dc,
      defaultDc: HUNT_SETTINGS_DEFAULTS.preyDc[key] ?? cfg.dc,
      harvestDc: opts.harvestDc[key] ?? cfg.harvestDc,
      defaultHarvestDc: HUNT_SETTINGS_DEFAULTS.harvestDc[key] ?? cfg.harvestDc
    }));
    const presets = opts.presets.map((p, idx) => ({
      ...p,
      idx,
      isDefault: p.key === opts.defaultPreset,
      defaultMod: HUNT_SETTINGS_DEFAULTS.presets[idx]?.mod ?? 0
    }));
    return {
      terrains,
      prey,
      fishingDc: opts.fishingDc,
      defaultFishingDc: HUNT_SETTINGS_DEFAULTS.fishingDc,
      fishHarvestDc: opts.harvestDc.fish,
      defaultFishHarvestDc: HUNT_SETTINGS_DEFAULTS.harvestDc.fish,
      presets,
      allowPlayerDcEdit: opts.allowPlayerDcEdit
    };
  }

  static async #onResetDefaults() {
    await game.settings.set("vedmak", "huntersPathOpts", foundry.utils.deepClone(HUNT_SETTINGS_DEFAULTS));
    ui.notifications.info("Сложности «Пути охотника» сброшены к значениям по умолчанию.");
    this.render();
  }

  static async #onSubmit(_event, _form, formData) {
    const raw = foundry.utils.expandObject((new FormDataExtended(_form)).object);
    const num = (v, def, min = 1, max = 40) => {
      const n = Math.floor(Number(v));
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
    };
    const terrainDc = {};
    for (const [k, def] of Object.entries(HUNT_SETTINGS_DEFAULTS.terrainDc)) {
      terrainDc[k] = num(raw.terrainDc?.[k], def);
    }
    const preyDc = {};
    for (const [k, def] of Object.entries(HUNT_SETTINGS_DEFAULTS.preyDc)) {
      preyDc[k] = num(raw.preyDc?.[k], def);
    }
    const harvestDc = {};
    for (const [k, def] of Object.entries(HUNT_SETTINGS_DEFAULTS.harvestDc)) {
      harvestDc[k] = num(raw.harvestDc?.[k], def);
    }
    const presets = HUNT_SETTINGS_DEFAULTS.presets.map(def => {
      const p = raw.presets?.[def.key] ?? {};
      const label = String(p.label ?? "").trim() || def.label;
      const mod = num(p.mod, def.mod, -20, 30);
      return { key: def.key, label, mod };
    });
    const defaultPreset = presets.some(p => p.key === raw.defaultPreset)
      ? raw.defaultPreset
      : HUNT_SETTINGS_DEFAULTS.defaultPreset;
    const next = {
      terrainDc,
      preyDc,
      fishingDc: num(raw.fishingDc, HUNT_SETTINGS_DEFAULTS.fishingDc),
      harvestDc,
      presets,
      defaultPreset,
      allowPlayerDcEdit: Boolean(raw.allowPlayerDcEdit)
    };
    await game.settings.set("vedmak", "huntersPathOpts", next);
    ui.notifications.info("Настройки сложностей «Пути охотника» сохранены.");
  }
}
