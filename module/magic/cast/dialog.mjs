// Окно сотворения магии: настройка затрат, фокуса, перегрузки, союзников, глифа и ритуальных ингредиентов.

import { SKILLS } from "../../config/skills.mjs";
import { MAGIC_SKILL, targetingFor, levelLabel } from "../../config/magic.mjs";
import { bindDialog, commonFields, readCommon } from "../../dice/dialog-ui.mjs";
import { renderTemplate } from "../../util.mjs";
import { spellAuto, spellAutomation } from "../../config/spell-auto.mjs";
import { allyChoices } from "../buffs.mjs";
import { spellGlyph } from "../../crafting/glyphs.mjs";
import { activeLeyLine, isNecromancySpell, hasNecroGateway } from "../../config/tome-of-chaos-core.mjs";
import { aggregateDiseaseFlags } from "../../config/diseases-flags.mjs";
import {
  vigorUsed, maintainedSpells, variableMax, checkRitualIngredients,
  resolveSta, vampireBase, bloodSpentThisRound, castBase, costNote
} from "./common.mjs";

export async function castDialog(actor, item, cfg, targets) {
  const s = item.system;
  const d = actor.system.derived;
  const dfCast = aggregateDiseaseFlags(actor);
  const isSign = s.kind === "sign" || s.category === "sign";
  const focusAllowed = !s.isVampire && d.focus > 0 && (!d.focusSignsOnly || isSign);
  const focusBlockedBySignsOnly = !s.isVampire && d.focus > 0 && !!d.focusSignsOnly && !isSign;
  const { used } = vigorUsed(actor);
  const maintained = maintainedSpells(actor);
  const skillKey = MAGIC_SKILL[s.kind] ?? "spellCasting";
  const vb = s.isVampire ? vampireBase(actor, s) : null;
  const ley = activeLeyLine(actor);
  const necro = isNecromancySpell(item);
  const necroGate = necro && hasNecroGateway(actor);
  const leyWaterBonus = ley?.element === "water" && s.element === "water" ? 2 : 0;
  const base = (vb ? vb.value : castBase(actor, skillKey)) + leyWaterBonus + (necroGate ? 2 : 0);
  const maxCost = variableMax(s);
  const auto = spellAutomation(item);
  const costDots = s.variableCost && maxCost <= 12
    ? Array.from({ length: maxCost }, (_, i) => ({
        value: i + 1, selected: i + 1 === cfg.cost, on: i + 1 <= cfg.cost,
        damage: resolveSta(auto.damage, i + 1), note: costNote(auto, i + 1)
      }))
    : [];
  const damage = resolveSta(auto.damage, cfg.cost);
  const glyphName = spellGlyph(actor, s);
  const glyph = glyphName ? { name: glyphName, damage: !!auto.damage, pick: auto.damage ? cfg.glyph : "dc" } : null;

  // Бафф или лечение на союзника: компактный список видимых непавших союзников прямо в окне,
  // уже выделенные/targeted предвыбраны. Скрытые ведущим токены игрокам не показываются.
  const helpful = !!(spellAuto(item.name)?.target || auto.regen?.hp);
  const allies = helpful && targetingFor(s.range) === "direct" ? allyChoices(actor, targets) : [];
  const allyIds = new Set(allies.flatMap(x => [x.uuid, x.actorUuid].filter(Boolean)));
  const shownTargets = allies.length ? targets.filter(t => !allyIds.has(t.tokenUuid) && !allyIds.has(t.actorUuid)) : targets;
  const ritualCheck = s.kind === "ritual" ? checkRitualIngredients(actor, s.ingredients) : { items: [], allOk: false, anyHave: false };
  const content = await renderTemplate("systems/vedmak/templates/dialog/cast.hbs", {
    item, s, cfg: { ...cfg, useFocus: !!cfg.useFocus && focusAllowed }, targets: shownTargets, allies, glyph,
    ritualIngredients: ritualCheck.items,
    ritualAllOk: ritualCheck.allOk,
    spendIngredientsDefault: ritualCheck.allOk,
    leyLine: ley ? { element: ley.element, label: ley.cfg.label, bonus: ley.cfg.bonus } : null,
    necroGate,
    head: {
      title: item.name, img: item.img, base, baseHint: vb ? (vb.will ? `Воля + ${vb.name}` : `${vb.name} (уровень навыка роли)`) : `Воля + ${SKILLS[skillKey].label}`,
      subtitle: [CONFIG.VEDMAK.MAGIC_KINDS[s.kind], vb ? CONFIG.VEDMAK.MAGIC_BRANCHES[s.branch] : "", levelLabel(s.kind, s.level),
        s.kind === "spell" || s.kind === "sign" ? CONFIG.VEDMAK.MAGIC_ELEMENTS[s.element] : "",
        s.god, s.range, s.duration].filter(Boolean).join(" · ")
    },
    kindLabel: CONFIG.VEDMAK.MAGIC_KINDS[s.kind], levelLabel: levelLabel(s.kind, s.level),
    isRitual: s.kind === "ritual", isHex: s.kind === "hex", noPlaces: s.kind === "hex" || !!vb,
    vampire: vb ? {
      cost: s.staCost, staCost: s.staCost * 2, staOnly: s.resource === "sta", payBlood: cfg.payWith === "blood", paySta: cfg.payWith === "sta",
      blood: actor.system.blood?.value ?? 0, bloodMax: actor.system.blood?.max ?? 0,
      threshold: actor.system.blood?.threshold ?? 0, spent: bloodSpentThisRound(actor)
    } : null,
    maxCost, costDots, costNote: costNote(auto, cfg.cost),
    vigor: d.vigor, used, focus: d.focus,
    focusItem: d.focusSignsOnly ? `${d.focusItem} (только для Знаков)` : d.focusItem,
    sta: actor.system.sta.value,
    maintained: maintained.map(e => e.name),
    total: { base, damage },
    ...commonFields({ luckMax: actor.system.luck?.value ?? 0, mod: cfg.mod, damage, damageMod: cfg.damageMod })
  });

  const allyByUuid = new Map(allies.map(x => [x.uuid, x]));
  const result = await foundry.applications.api.DialogV2.wait({
    window: { title: `${CONFIG.VEDMAK.MAGIC_KINDS[s.kind]}: ${item.name}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog", "cast-dialog"],
    position: { width: 520 },
    content,
    render: (event, dialog) => {
      // Портреты и предвыбор уже выделенных союзников (без правки общего шаблона cast.hbs)
      if (allies.length) {
        const inputs = [...dialog.element.querySelectorAll('input[name="ally"]')];
        const row = inputs[0]?.closest(".opt-row");
        row?.classList.add("vd-ally-list");
        const dim = row?.closest(".dlg-group")?.querySelector(".dlg-label .dim");
        if (dim && allies.some(x => x.checked)) dim.textContent = "· союзники на сцене (выделенные отмечены)";
        for (const input of inputs) {
          const info = allyByUuid.get(input.value);
          if (!info) continue;
          input.checked = !!info.checked;
          const label = input.closest("label.chip");
          label?.classList.add("vd-ally-chip");
          const span = label?.querySelector("span");
          if (span && info.img && !span.querySelector("img.vd-ally-img")) {
            const img = document.createElement("img");
            img.className = "vd-ally-img";
            img.src = info.img;
            img.alt = "";
            span.prepend(img);
          }
        }
      }
      if (focusBlockedBySignsOnly) {
        const focusInput = dialog.element.querySelector('input[name="useFocus"]');
        if (focusInput) {
          focusInput.checked = false;
          focusInput.disabled = true;
          const plate = focusInput.closest(".plate");
          plate?.classList.add("is-disabled");
          const val = plate?.querySelector(".plate-value");
          if (val) val.textContent = "только Знаки";
        }
      }
      bindDialog(dialog, { extra: form => {
        const f = form.elements;
        const rawCost = s.variableCost ? Math.max(1, Number(f.cost?.value) || 1) : s.staCost;
        const payCost = dfCast.doubleMagicCost ? rawCost * 2 : rawCost;
        const focus = f.useFocus?.checked && !f.useFocus?.disabled && focusAllowed ? d.focus : 0;
        const paid = focus && payCost ? Math.max(1, payCost - focus) : payCost;
        const vigor = Math.max(0, d.vigor + (f.placeOfPower?.checked ? 5 : 0) - (Number(f.dimeritium?.value) || 0));
        const spent = used + paid;
        const over = paid > 0 ? Math.max(0, spent - Math.max(vigor, used)) : 0;
        const scale = Math.max(vigor, spent) || 1;

        const box = dialog.element.querySelector("[data-energy]");
        if (box) {
          const mistNote = dfCast.doubleMagicCost ? " (Алый туман ×2)" : "";
          box.querySelector("[data-energy-text]").textContent =
            `${spent} из ${vigor}${over ? ` — перегрузка на ${over}` : ""} · Вын: ${paid}${mistNote} (есть ${actor.system.sta.value})`;
          box.querySelector("[data-energy-fill]").style.width = `${Math.min(spent, vigor) / scale * 100}%`;
          box.querySelector("[data-energy-over]").style.width = `${over / scale * 100}%`;
          const warn = box.querySelector("[data-energy-warn]");
          warn.textContent = over ? `−${over * 5} ПЗ и стихийный откат за перебор`
            : actor.system.sta.value < paid ? `Не хватает Вын: нужно ${paid}` : "";
          box.classList.toggle("is-over", !!over || actor.system.sta.value < paid);
        }
        const value = dialog.element.querySelector("[data-cost-value]");
        if (value) value.textContent = String(rawCost);
        const note = dialog.element.querySelector("[data-cost-note]");
        const picked = form.querySelector(`[name="cost"]:checked`);
        if (note && picked) note.textContent = picked.dataset.note ?? "";
      } });
    },
    buttons: [{
      action: "cast", label: s.kind === "ritual" ? "Провести" : s.kind === "hex" ? "Навести" : "Сотворить",
      default: true,
      callback: (event, button) => {
        const f = button.form.elements;
        return {
          ...readCommon(f, actor.system.luck?.value ?? 0),
          payWith: s.isVampire ? (s.resource === "sta" ? "sta" : f.payWith?.value || cfg.payWith) : "",
          cost: s.variableCost ? Math.max(1, Math.min(variableMax(s), Number(f.cost.value) || 1)) : s.staCost,
          useFocus: !!f.useFocus?.checked && !f.useFocus?.disabled && focusAllowed,
          placeOfPower: !!f.placeOfPower?.checked,
          dimeritium: Math.max(0, Number(f.dimeritium?.value) || 0),
          dc: f.dc?.value ?? cfg.dc,
          helpers: Math.max(0, Math.min(4, Number(f.helpers?.value) || 0)),
          spendIngredients: !!f.spendIngredients?.checked,
          glyph: button.form.querySelector('[name="glyph"]:checked')?.value ?? cfg.glyph,
          allies: [...button.form.querySelectorAll('[name="ally"]:checked')].map(i => i.value),
          allyPool: allies.map(x => x.uuid),
          allyActorPool: allies.map(x => x.actorUuid),
          hasAllyPicker: allies.length > 0
        };
      }
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  return result === "cancel" ? null : result;
}
