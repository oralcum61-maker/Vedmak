// Контекст вкладки «Дневник» и социального статуса персонажа: школы, зависимости, регион жизненного пути и диалог статуса.

import { STATS } from "../../config/stats.mjs";
import { SKILLS } from "../../config/skills.mjs";
import {
  REGIONS, HOMELANDS, witcherSchools, schoolMechanics, modTargets,
  SOCIAL_SKILLS, SOCIAL_OVERRIDES, socialModifier, socialLabel
} from "../../config/character.mjs";
import { signed, worldSetting, normName, esc } from "../../util.mjs";
import { ccEnabled } from "../../config/campaign-chronicles.mjs";

/** Нелюди родом из земель Старших Народов (мастер создания ставит им это происхождение сам). */
const ELDER_RACES = ["elf", "dwarf", "gnome", "vran", "bobolak", "halfling"];

/**
 * Родина по тексту с листа: «Родину» без мастера пишут словами, а homelandKey ставит только мастер.
 * Совпадение с названием из HOMELANDS без учёта регистра; составные («Лирия и Ривия») — и по каждой части;
 * «Нильфгаард» — сердце Империи.
 */
export function homelandByName(text) {
  const name = normName(text);
  if (!name) return null;
  for (const h of Object.values(HOMELANDS)) {
    const label = normName(h.label);
    if (label === name || label.split(" и ").includes(name)) return h;
  }
  return name === "нильфгаард" ? HOMELANDS.nilfgaard : null;
}

/**
 * Колонка таблиц жизненного пути: происхождение из мастера, а у персонажа без мастера — по расе и родине.
 * Иначе эльф, собранный перетаскиванием расы, бросал бы судьбу семьи по колонке Севера.
 */
export function lifepathRegion(system) {
  if (system.details.origin) return system.details.origin;
  if (ELDER_RACES.includes(system.raceKey)) return "elder";
  return (HOMELANDS[system.details.homelandKey] ?? homelandByName(system.details.homeland))?.region ?? "north";
}

/** Модификаторы социального статуса одной строкой (для листа и окна правки). */
export function socialModsText(status) {
  return [...SOCIAL_SKILLS, "intimidation"]
    .map(k => ({ k, v: socialModifier(status, k) })).filter(x => x.v)
    .map(x => `${SKILLS[x.k].label} ${signed(x.v)}`).join(", ");
}

/** Подготовить в `context` социальный статус, список территорий и ручных перекрытий. */
export function prepareSocialContext(actor, context) {
  const social = actor.system.derived.social;
  const modsText = socialModsText(social);
  const tone = social.level !== "equal" ? "bad" : social.feared ? "feared" : "";
  const sourceNote = social.overridden
    ? `Задано ведущим (по таблице: ${social.autoLabel})`
    : social.regionLabel;
  const tipParts = [`Социальный статус: ${sourceNote}`];
  if (modsText) tipParts.push(modsText);
  if (context.isGM) tipParts.push("Нажмите, чтобы изменить (ведущий)");
  context.social = {
    ...social,
    mods: modsText,
    tone,
    sourceNote,
    railTooltip: tipParts.join(" · ")
  };
  const worldRegion = worldSetting("region", "north");
  context.regionOptions = {
    "": `Из настроек мира (${REGIONS[worldRegion]?.label ?? worldRegion})`,
    ...Object.fromEntries(Object.entries(REGIONS).map(([k, v]) => [k, v.label]))
  };
  context.socialOverrideOptions = Object.fromEntries(
    Object.entries(SOCIAL_OVERRIDES).map(([k, v]) => [k, k ? v.label : `Авто (${social.autoLabel})`])
  );
}

/** Подготовить в `context` вкладку «Дневник» (кроме ленивого блока жизненного пути). */
export async function prepareBioContext(actor, context, enrich) {
  const system = actor.system;
  context.isWitcher = system.raceKey === "witcher" || system.professionKey === "witcher" || !!system.details.school;
  context.investigation = worldSetting("investigation", true);
  const schools = witcherSchools();
  context.schoolOptions = Object.fromEntries(Object.entries(schools).map(([k, v]) => [k, v.label]));
  const school = schools[system.details.school];
  const mechanics = school?.custom ? schoolMechanics(school, modTargets(STATS, SKILLS)) : "";
  context.schoolHint = [school?.hint, mechanics].filter(Boolean).join(" ");
  const MEDALLIONS = ["wolf", "griffin", "cat", "viper", "bear", "manticore"];
  context.schoolCard = {
    img: `systems/vedmak/assets/fan/gear/${MEDALLIONS.includes(system.details.school)
      ? `med-school-${system.details.school}` : "g-medallion"}.webp`
  };
  const will = system.stats.will.effective;
  context.addictionRows = (system.addictions ?? []).map((a, index) => ({
    ...a, index, tally: Array.from({ length: Math.min(a.days, 30) }, () => ({})),
    checkText: will - a.days > 1
      ? `Проверка: d10 меньше Воли ${will} − ${a.days} дн., то есть меньше ${will - a.days}`
      : `Воля ${will} − ${a.days} дн.: проверку без дозы не пройти — ломка`
  }));
  const [enrichedBiography, enrichedNotes] = await Promise.all([
    system.biography ? enrich(system.biography) : "",
    system.notes ? enrich(system.notes) : ""
  ]);
  context.enrichedBiography = enrichedBiography;
  context.linkedEstates = ccEnabled("propertyHoldings")
    ? (game.actors?.contents ?? [])
        .filter(e => e.type === "estate" && Array.isArray(e.system?.owners) && e.system.owners.includes(actor.uuid))
        .map(e => ({ uuid: e.uuid, name: e.name, img: e.img, upkeep: e.system?.derived?.monthlyUpkeep ?? 0 }))
    : [];
  context.enrichedNotes = enrichedNotes;
}

/* --------------------- Действия статуса и зависимостей --------------------- */

/** Быстрая правка социального статуса ведущим (из левой колонки или блока статуса). */
export async function onEditSocialStatus() {
  if (!game.user.isGM) return;
  const actor = this.actor;
  const sys = actor.system;
  const worldRegion = worldSetting("region", "north");
  const curSocial = sys.derived.social;
  const curOverride = sys.social.override || "";
  const curRegion = sys.social.region || "";
  const curFeared = !!sys.social.feared;

  const overrideOpts = Object.entries(SOCIAL_OVERRIDES).map(([k, v]) => {
    const label = k ? v.label : `Авто (${curSocial.autoLabel})`;
    return `<option value="${esc(k)}"${k === curOverride ? " selected" : ""}>${esc(label)}</option>`;
  }).join("");
  const regionOpts = [
    ["", `Из настроек мира (${REGIONS[worldRegion]?.label ?? worldRegion})`],
    ...Object.entries(REGIONS).map(([k, v]) => [k, v.label])
  ].map(([k, label]) => `<option value="${esc(k)}"${k === curRegion ? " selected" : ""}>${esc(label)}</option>`).join("");

  const content = `<div class="vedmak-roll-dialog vd-social-dlg">
    <div class="form-group">
      <label>Статус</label>
      <select name="override">${overrideOpts}</select>
    </div>
    <div class="form-group">
      <label>Территория</label>
      <select name="region">${regionOpts}</select>
    </div>
    <label class="check vd-social-feared">
      <input type="checkbox" name="feared"${curFeared ? " checked" : ""}>
      <span>Опасение (уродливый шрам, дурные поступки)</span>
    </label>
    <div class="vd-social-preview" data-social-preview></div>
    <p class="hint">При ручном выборе статус ведущего перекрывает расчёт по расе и территории. Модификаторы подставляются в проверки социальных навыков автоматически.</p>
  </div>`;

  const buttons = [{
    action: "save", label: "Сохранить", default: true,
    callback: (_e, b) => ({
      override: b.form.elements.override.value,
      region: b.form.elements.region.value,
      feared: !!b.form.elements.feared.checked
    })
  }];
  if (curOverride) {
    buttons.push({
      action: "auto", label: "По таблице",
      callback: (_e, b) => ({
        override: "",
        region: b.form.elements.region.value,
        feared: !!b.form.elements.feared.checked
      })
    });
  }
  buttons.push({ action: "cancel", label: "Отмена" });

  const res = await foundry.applications.api.DialogV2.wait({
    window: { title: `Социальный статус — ${actor.name}`, icon: "fa-solid fa-scale-balanced" },
    classes: ["vedmak", "vedmak-dialog"],
    position: { width: 460 },
    content,
    render: (_ev, dialog) => {
      const root = dialog.element;
      const selOv = root.querySelector('select[name="override"]');
      const selReg = root.querySelector('select[name="region"]');
      const chkFeared = root.querySelector('input[name="feared"]');
      const fearedRow = root.querySelector(".vd-social-feared");
      const preview = root.querySelector("[data-social-preview]");
      const sync = () => {
        const ovKey = selOv.value;
        const regKey = selReg.value || worldRegion;
        const autoStatus = sys.socialStatus(regKey, { feared: chkFeared.checked });
        if (selOv.options[0]) selOv.options[0].textContent = `Авто (${autoStatus.autoLabel})`;
        const ov = ovKey ? SOCIAL_OVERRIDES[ovKey] : null;
        const eff = (ov && !ov.auto)
          ? { level: ov.level, feared: !!ov.feared, label: socialLabel({ level: ov.level, feared: !!ov.feared }), overridden: true }
          : { level: autoStatus.autoLevel, feared: autoStatus.autoFeared, label: autoStatus.autoLabel, overridden: false };
        fearedRow?.classList.toggle("is-dim", eff.overridden);
        const mods = socialModsText(eff);
        const tone = eff.level !== "equal" ? "bad" : eff.feared ? "feared" : "ok";
        if (preview) {
          preview.className = `vd-social-preview ${tone}`;
          preview.innerHTML = `<strong>${esc(eff.label)}</strong><span>${esc(mods || "без модификаторов к навыкам")}</span>`;
        }
      };
      selOv?.addEventListener("change", sync);
      selReg?.addEventListener("change", sync);
      chkFeared?.addEventListener("change", sync);
      sync();
    },
    buttons,
    rejectClose: false
  });
  if (!res || res === "cancel") return;
  await actor.update({
    "system.social.override": res.override,
    "system.social.region": res.region,
    "system.social.feared": res.feared
  });
}

const addictionsOf = actor => actor.system.toObject().addictions;

export async function onAddictionAdd(event) {
  if (event?.detail > 1) return; // двойной щелчок — второй клик не создаёт дубль
  const list = addictionsOf(this.actor);
  list.push({ name: "", days: 0 });
  await this.actor.update({ "system.addictions": list });
}

export async function onAddictionDelete(_event, target) {
  const list = addictionsOf(this.actor);
  list.splice(Number(target.closest("[data-index]").dataset.index), 1);
  await this.actor.update({ "system.addictions": list });
}

export async function onAddictionRoll(_event, target) {
  await this.actor.rollAddiction(Number(target.closest("[data-index]").dataset.index));
}

export async function onAddictionDay(_event, target) {
  const list = addictionsOf(this.actor);
  const row = list[Number(target.closest("[data-index]").dataset.index)];
  if (!row) return;
  row.days += 1;
  await this.actor.update({ "system.addictions": list });
}

export async function onAddictionDose(_event, target) {
  const list = addictionsOf(this.actor);
  const row = list[Number(target.closest("[data-index]").dataset.index)];
  if (!row) return;
  row.days = 0;
  await this.actor.update({ "system.addictions": list });
  if (this.actor.statuses.has("withdrawal")) await this.actor.toggleStatusEffect("withdrawal", { active: false });
}
