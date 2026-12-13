// Контекст, DOM-фильтры и действия вкладки «Ремесло»: алхимия, рецепты, компоненты, усиления, охота и татуировки.

import {
  SUBSTANCES, COMPONENT_GROUPS, RECIPE_CATEGORIES, RECIPE_LEVELS,
  ALCHEMY_KINDS, ALCHEMY_ACTIONS, ENHANCEMENT_KINDS, TOOL_KINDS,
  CRAFTING, IMPLANT_LIMIT, crossbowModLimit
} from "../../config/crafting.mjs";
import { craft, requirements, buildCraftInventoryIndex, forage, repair, disassemble, toggleMemorized, abilityLevel } from "../../crafting/craft.mjs";
import { useAlchemical, handCannon, drawBlood } from "../../crafting/alchemy.mjs";
import { alchemyAuto } from "../../config/alchemy-auto.mjs";
import { peEnabled } from "../../config/performance-enhancing.mjs";
import { hpEnabled } from "../../config/hunters-path-core.mjs";
import { ensureRareCss } from "../../apps/lazy-ui.mjs";
import { compareRu, normName, plainText } from "../../util.mjs";
import { containerOf, isAway } from "../../config/containers.mjs";

const itemOf = (actor, target) => actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);

/**
 * Остаток срока эффекта словами. Короткое (меньше минуты) — раундами по `CONFIG.time.roundTime` секунд:
 * зелье на 5 раундов (15 с) показывалось «1 мин.»; истёкшее — «истёк», а не минус минуты.
 */
/** Полное описание предмета для раскрытой карточки «Ремесла» (PLAN 4.323): текст без разметки, если он не повторяет эффект. */
function craftDesc(item) {
  // Абзацы и переносы сохраняются (white-space: pre-line), остальная разметка снимается
  const html = String(item.system?.description ?? "").replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, "\n");
  const text = html.split("\n").map(line => plainText(line)).filter(Boolean).join("\n").trim();
  if (!text) return "";
  const eff = String(item.system?.effect ?? "").trim();
  return eff && text === eff ? "" : text;
}

export function remainingLabel(seconds) {
  if (!Number.isFinite(seconds)) return "";
  if (seconds <= 0) return "истёк";
  if (seconds < 60) return `${Math.ceil(seconds / (CONFIG.time.roundTime || 3))} р.`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} мин.`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} ч ${minutes % 60} мин.` : `${hours} ч`;
}

/** Вкладка «Ремесло»: алхимия, рецепты, компоненты, усиления. */
export function prepareCraftContext(actor, { activeCraft, loadedPanes, filter, readyOnly }) {
  loadedPanes.add(activeCraft);
  const loaded = {
    alchemy: loadedPanes.has("alchemy"),
    recipes: loadedPanes.has("recipes"),
    components: loadedPanes.has("components"),
    enhancements: loadedPanes.has("enhancements")
  };
  // Вещи в переносимых контейнерах доступны для алхимии и ремесла; скрываем только оставленные «не при себе» (PLAN 4.366)
  const items = type => actor.itemTypes[type]?.filter(i => !isAway(i, actor)).sort((a, b) => compareRu(a.name, b.name)) ?? [];
  const subImg = key => `systems/vedmak/assets/substances/${key}.svg`;
  const LEVEL_ORDER = Object.keys(RECIPE_LEVELS);
  // Цвет главной кнопки по действию: выпить — фиолет (как полоса токсичности), масло — зелень, бросок — киноварь
  const GO = { drink: "arcane", apply: "arcane", oil: "oil", throw: "blood", trap: "blood", mutagen: "arcane" };

  // Единый O(I) индекс инвентаря для рецептов, субстанций и инструментов
  const invIndex = buildCraftInventoryIndex(actor);

  const alchemicals = items("alchemical");
  const visibleAlch = [];
  const taken = [];
  const implanted = [];
  const extras = [];
  const alchByKind = loaded.alchemy ? new Map() : null;
  for (const i of alchemicals) {
    const imp = i.flags?.vedmak?.implant;
    if (imp) {
      if (imp.extra) extras.push(i);
      else implanted.push(i);
    }
    if (i.system.isMutagen && i.system.applied) {
      if (!imp) taken.push(i);
      continue;
    }
    visibleAlch.push(i);
    if (alchByKind) {
      let bucket = alchByKind.get(i.system.kind);
      if (!bucket) alchByKind.set(i.system.kind, bucket = []);
      bucket.push(i);
    }
  }
  const peOn = peEnabled();
  const transmLvl = peOn && loaded.alchemy ? abilityLevel(actor, "трансмутация") : 0;
  const alchemy = loaded.alchemy ? Object.entries(ALCHEMY_KINDS).map(([kind, label]) => ({
    kind, label,
    items: (alchByKind.get(kind) ?? []).map(i => ({
      id: i.id, name: i.name, img: i.img, quantity: i.system.quantity, toxicity: i.system.toxicity, duration: i.system.duration,
      effect: i.system.effect, applied: i.system.applied, desc: craftDesc(i), bagName: containerOf(i, actor)?.name ?? "",
      transmutationNote: peOn && transmLvl > 0 && i.system.kind === "decoction" ? (alchemyAuto(i.name)?.transmutation?.note ?? "") : "",
      action: i.system.use.action, actionLabel: ALCHEMY_ACTIONS[i.system.use.action] && i.system.use.action ? ALCHEMY_ACTIONS[i.system.use.action] : "",
      goCls: GO[i.system.use.action] ?? "arcane"
    }))
  })).filter(g => g.items.length) : [];

  // Рецепт целиком: компоненты и субстанции «есть / нужно», инструменты символами, уровень ромбами
  const recipesAll = items("recipe");
  const comps = items("component");
  let memorized = 0;
  const recipesByKind = loaded.recipes ? { formula: [], blueprint: [] } : null;
  for (const r of recipesAll) {
    if (r.system.memorized) memorized++;
    if (recipesByKind && r.system.kind in recipesByKind) recipesByKind[r.system.kind].push(r);
  }
  const compPrices = loaded.recipes ? new Map() : null;
  const compsByGroup = loaded.components ? new Map() : null;
  if (compPrices || compsByGroup) {
    for (const c of comps) {
      if (compPrices) {
        const price = Number(c.system?.cost) || 0;
        if (price > 0) compPrices.set(normName(c.name), price);
      }
      if (compsByGroup) {
        const g = c.system.group || "other";
        let bucket = compsByGroup.get(g);
        if (!bucket) compsByGroup.set(g, bucket = []);
        bucket.push(c);
      }
    }
  }
  const toolKind = t => t.forge ? "forge" : /алхимик/i.test(t.label) ? "alch" : "craft";
  const recipes = loaded.recipes ? [["formula", "Формулы", "нужны инструменты алхимика"], ["blueprint", "Чертежи", "нужны инструменты ремесленника"]]
    .map(([kind, label, note]) => ({
      label, note,
      items: recipesByKind[kind].map(r => {
        const req = requirements(actor, r, { invIndex });
        const missingComps = req.components.filter(c => !c.ok);
        const missingSubs = req.substances.filter(s => !s.ok);
        const missing = missingComps.length + missingSubs.length;
        const level = Math.max(0, LEVEL_ORDER.indexOf(r.system.level)) + 1;
        const ready = !missing && req.toolsOk;
        let missingCost = 0;
        let missingCostApprox = false;
        if (!ready) {
          if (r.system.surcharge > 0) {
            missingCost = r.system.surcharge;
          } else if (missing > 0) {
            for (const c of missingComps) {
              const needQty = Math.max(1, (c.need ?? 1) - (c.have ?? 0));
              missingCost += needQty * (compPrices.get(normName(c.baseName ?? c.name)) ?? 15);
            }
            for (const s of missingSubs) {
              const needQty = Math.max(1, (s.need ?? 1) - (s.have ?? 0));
              missingCost += needQty * 12;
            }
            missingCostApprox = true;
          }
        }
        return {
          id: r.id, name: r.name.replace(/^(Чертёж|Формула): /, ""), img: r.img, dc: r.system.dc, time: r.system.time, desc: craftDesc(r),
          bagName: containerOf(r, actor)?.name ?? "",
          levelLabel: RECIPE_LEVELS[r.system.level] ?? "", memorized: r.system.memorized, formula: r.system.isFormula,
          categoryLabel: RECIPE_CATEGORIES[r.system.category] ?? "",
          resultQty: (r.system.result?.quantity ?? 1) > 1 ? r.system.result.quantity : 0,
          pips: [1, 2, 3, 4].map(n => ({ on: n <= level })),
          components: req.components, substances: req.substances.map(s => ({ ...s, img: subImg(s.key) })),
          tools: req.tools.map(t => ({ ...t, kind: toolKind(t) })),
          ready, surcharge: !ready && r.system.surcharge > 0 ? r.system.surcharge : 0,
          missingCost, missingCostApprox,
          state: ready ? "Всё под рукой"
            : [missing ? `не хватает: ${missing}` : "", req.toolsOk ? "" : "нет нужного инструмента"].filter(Boolean).join(" · ")
        };
      })
    })).filter(g => g.items.length) : [];

  const components = loaded.components ? Object.entries(COMPONENT_GROUPS).map(([group, label]) => ({
    label, alchemy: group === "alchemy",
    items: (compsByGroup.get(group) ?? []).map(c => {
      const sub = SUBSTANCES[c.system.substance];
      return {
        id: c.id, name: c.name, img: c.img, quantity: c.system.quantity, bagName: containerOf(c, actor)?.name ?? "",
        substance: sub ? { ...sub, key: c.system.substance, img: subImg(c.system.substance) } : null,
        canForage: !!(c.system.forage.dc || c.system.forage.quantity), where: c.system.forage.where, dc: c.system.forage.dc,
        forageQty: c.system.forage.quantity
      };
    })
  })).filter(g => g.items.length) : [];
  // Все девять субстанций — и те, которых нет: пустая гаснет
  const substances = Object.entries(SUBSTANCES).map(([key, s]) => {
    let count = 0;
    for (const c of invIndex.bySubstance.get(key) ?? []) count += c.system.quantity;
    return { ...s, key, img: subImg(key), count, zero: !count };
  });

  // Действует сейчас: что осталось от срока — полосой
  const activeEffects = actor.effects.filter(e => e.flags?.vedmak?.alchemy).map(e => {
    const timed = e.flags.vedmak.timed;
    const rounds = timed?.rounds;
    const remaining = rounds ? `${rounds} р.` : remainingLabel(e.duration?.secondsRemaining);
    const total = timed?.total ?? e.duration?.seconds;
    const left = rounds ?? e.duration?.secondsRemaining;
    const pct = total > 0 && Number.isFinite(left) ? Math.max(0, Math.min(100, Math.round(left / total * 100))) : 100;
    return {
      id: e.id, name: e.name, img: e.img, toxicity: e.flags.vedmak.alchemy.toxicity, remaining, pct,
      oil: e.flags.vedmak.alchemy.kind === "oil"
    };
  });

  // Верстак: гнёзда мутагенов, печати памяти, три инструмента
  const sockets = Array.from({ length: CRAFTING.mutagenLimit }, (_, n) => {
    const m = taken[n];
    return m ? { id: m.id, img: m.img, name: m.name, effect: m.system.effect, color: m.system.mutagen?.color || "" } : { empty: true };
  });
  // Вживлённые руны и глифы — свои места, не гнёзда мутагенов; осложнение провала — подсказкой у своего места
  const implants = Array.from({ length: IMPLANT_LIMIT }, (_, n) => {
    const m = implanted[n];
    if (!m) return { empty: true };
    const extra = extras.find(x => x.flags.vedmak.implant.key === m.flags.vedmak.implant.key);
    return { id: m.id, img: m.img, name: m.name, effect: m.system.effect, extra: extra ? " · вторая малая мутация" : "" };
  });
  const memoLimit = actor.system.stats.int.total;
  const seals = Array.from({ length: Math.max(memoLimit, memorized) }, (_, n) => ({ on: n < memorized, over: n >= memoLimit }));
  const workTools = [["alchemist", "алхимика", "Инструменты алхимика"], ["craftsman", "ремесл.", "Инструменты ремесленника"],
    ["forge", "кузница", "Кузница (походная или в поселении)"]].map(([kind, short, title]) => {
    const has = invIndex.tools.has(kind);
    return {
      kind, alch: kind === "alchemist", craft: kind === "craftsman", forge: kind === "forge", short, has,
      title: `${title}${has ? "" : " — нет"}`
    };
  });
  const otherTools = actor.itemTypes.gear.filter(g => !isAway(g, actor) && g.system.tool && !["alchemist", "craftsman", "forge"].includes(g.system.tool))
    .map(g => TOOL_KINDS[g.system.tool] ?? g.name);

  // Усиления: предвычисляем 3 списка целей один раз вместо пересчёта на каждое усиление
  const enhRaw = items("enhancement");
  let enhancements = [];
  if (loaded.enhancements && enhRaw.length) {
    const weapons = actor.itemTypes.weapon ?? [];
    const armors = (actor.itemTypes.armor ?? []).filter(a => !a.system.isShield);
    const slotTarget = (item, used, total) => ({
      name: item.name, slots: Array.from({ length: total }, (_, n) => ({ used: n < used })), free: used < total,
      title: used < total ? `${item.name}: свободно ${total - used} из ${total}` : `${item.name}: ячеек нет`
    });
    const crossbowTargets = weapons.filter(w => w.system.isCrossbow)
      .map(w => slotTarget(w, w.system.crossbowMods.length, crossbowModLimit(w)));
    const armorTargets = armors.filter(a => a.system.enhancementSlots > 0)
      .map(a => slotTarget(a, a.system.usedSlots, a.system.enhancementSlots));
    const weaponTargets = weapons.filter(w => w.system.enhancementSlots > 0)
      .map(w => slotTarget(w, w.system.usedSlots, w.system.enhancementSlots));
    const targetsFor = kind => kind === "crossbow"
      ? crossbowTargets
      : (kind === "glyph" || kind === "glyphword" || kind === "armor") ? armorTargets : weaponTargets;
    enhancements = enhRaw.map(e => ({
      id: e.id, name: e.name, img: e.img, quantity: e.system.quantity, effect: e.system.effect, desc: craftDesc(e),
      bagName: containerOf(e, actor)?.name ?? "",
      kind: e.system.kind, kindLabel: ENHANCEMENT_KINDS[e.system.kind] ?? "",
      goLabel: e.system.kind === "armor" ? "Прикрепить" : e.system.kind === "crossbow" ? "Поставить" : "Нанести",
      magic: !["armor", "crossbow"].includes(e.system.kind), targets: targetsFor(e.system.kind)
    }));
  }

  const toxicity = actor.system.toxicity;
  return {
    loaded,
    alchemy, recipes, components, substances, activeEffects, memorized, memoLimit, memoOver: memorized > memoLimit,
    mutagenCount: taken.length, mutagenLimit: CRAFTING.mutagenLimit, sockets, seals, workTools, otherTools, enhancements,
    implants, implantCount: implanted.length, implantLimit: IMPLANT_LIMIT,
    readyCount: recipes.reduce((n, g) => n + g.items.filter(r => r.ready).length, 0),
    counts: {
      alchemy: visibleAlch.length, recipes: recipesAll.length,
      components: comps.length, enhancements: enhRaw.length
    },
    toxicity: toxicity ? `${toxicity.total ?? toxicity.value} из ${toxicity.max}` : "",
    peEnabled: peOn,
    hpEnabled: hpEnabled(),
    filter: filter ?? "",
    readyOnly: !!readyOnly
  };
}

/* ----------------------------- DOM-фильтры вкладки ----------------------------- */

export function applyRecipeFilter(sheet) {
  const pane = sheet.element?.querySelector(".craft-tab .recipes-pane");
  if (!pane) return;
  const only = !!sheet.craftReadyOnly;
  const btn = pane.querySelector("button.recipe-ready-filter");
  if (btn) {
    btn.classList.toggle("on", only);
    btn.setAttribute("aria-pressed", only ? "true" : "false");
  }
  let shown = 0;
  for (const card of pane.querySelectorAll(".recipe-card")) {
    const hide = only && !card.classList.contains("ready");
    card.hidden = hide;
    if (!hide) shown++;
  }
  for (const group of pane.querySelectorAll(".recipe-group")) {
    group.hidden = only && !group.querySelector(".recipe-card:not([hidden])");
  }
  const empty = pane.querySelector(".recipes-filter-empty");
  if (empty) empty.hidden = !only || shown > 0;
}

export function applyCraftFilter(sheet) {
  const root = sheet.element?.querySelector(".craft-tab");
  const pane = root?.querySelector(".components-pane");
  const f = sheet.craftFilter;
  if (root) {
    for (const btn of root.querySelectorAll("button.sub-filter")) {
      const on = !!f && btn.dataset.substance === f;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
  }
  if (!pane) return;
  pane.dataset.filter = f;
  // Плитки без этой субстанции и опустевшие группы прячутся; ничего не нашлось — подсказка, где взять
  const match = el => el.querySelector(`.gear-tile[data-substance="${f}"]`);
  for (const tile of pane.querySelectorAll(".gear-tile")) tile.hidden = !!f && tile.dataset.substance !== f;
  for (const group of pane.querySelectorAll(".comp-group")) group.hidden = !!f && !match(group);
  const empty = pane.querySelector(".filter-empty");
  if (empty) empty.hidden = !f || !!match(pane);
}

/** Живой DOM-поиск на вкладке «Ремесло» (совместно с фильтрами «Только готовые» и субстанции). */
export function applyCraftSearch(sheet) {
  const section = sheet.element?.querySelector(".craft-tab");
  if (!section) return;
  const q = normName(sheet._tabSearch?.craft ?? "");

  // 1) Алхимия
  const alchPane = section.querySelector(".alchemy-pane");
  if (alchPane) {
    let shownAlch = 0;
    let hasAlch = false;
    for (const grp of alchPane.querySelectorAll(".alch-group")) {
      const grpLabel = normName(grp.querySelector(".group-head .bronze-tag")?.textContent ?? "");
      const wholeGrp = !!q && grpLabel.includes(q);
      let any = false;
      for (const card of grp.querySelectorAll(".alch-card")) {
        hasAlch = true;
        const txt = normName(`${card.querySelector(".item-name")?.textContent ?? ""} ${card.querySelector(".alch-effect")?.textContent ?? ""}`);
        const hit = !q || wholeGrp || txt.includes(q);
        card.hidden = !hit;
        if (hit) { any = true; shownAlch++; }
      }
      grp.hidden = !!q && !any;
    }
    const emptyAlch = alchPane.querySelector('[data-search-empty="craft-alchemy"]');
    if (emptyAlch) emptyAlch.hidden = !q || !hasAlch || shownAlch > 0;
  }

  // 2) Чертежи и формулы (совместно с фильтром «Только готовые»)
  const recPane = section.querySelector(".recipes-pane");
  if (recPane) {
    const only = !!sheet.craftReadyOnly;
    let shownRec = 0;
    let hasRec = false;
    for (const grp of recPane.querySelectorAll(".recipe-group")) {
      const grpLabel = normName(grp.querySelector(".group-head .bronze-tag")?.textContent ?? "");
      const wholeGrp = !!q && grpLabel.includes(q);
      let any = false;
      for (const card of grp.querySelectorAll(".recipe-card")) {
        hasRec = true;
        const txt = normName(
          `${card.querySelector(".item-name")?.textContent ?? ""} ${card.querySelector(".item-sub")?.textContent ?? ""} ${card.querySelector(".needs")?.textContent ?? ""}`
        );
        const hit = (!only || card.classList.contains("ready")) && (!q || wholeGrp || txt.includes(q));
        card.hidden = !hit;
        if (hit) { any = true; shownRec++; }
      }
      grp.hidden = (only || !!q) && !any;
    }
    const readyEmpty = recPane.querySelector(".recipes-filter-empty");
    if (readyEmpty) readyEmpty.hidden = !only || !!q || shownRec > 0;
    const searchEmpty = recPane.querySelector('[data-search-empty="craft-recipes"]');
    if (searchEmpty) searchEmpty.hidden = !q || !hasRec || shownRec > 0;
  }

  // 3) Компоненты (совместно с фильтром по субстанции)
  const compPane = section.querySelector(".components-pane");
  if (compPane) {
    const sub = sheet.craftFilter || "";
    let shownComp = 0;
    let hasComp = false;
    for (const grp of compPane.querySelectorAll(".comp-group")) {
      const grpLabel = normName(grp.querySelector(".group-head .bronze-tag")?.textContent ?? "");
      const wholeGrp = !!q && grpLabel.includes(q);
      let any = false;
      for (const tile of grp.querySelectorAll(".gear-tile")) {
        hasComp = true;
        const subAlt = tile.querySelector(".sub-badge img")?.alt ?? "";
        const txt = normName(`${tile.querySelector(".tile-name")?.textContent ?? ""} ${tile.querySelector(".tile-meta")?.textContent ?? ""} ${subAlt}`);
        const hit = (!sub || tile.dataset.substance === sub) && (!q || wholeGrp || txt.includes(q));
        tile.hidden = !hit;
        if (hit) { any = true; shownComp++; }
      }
      grp.hidden = (!!sub || !!q) && !any;
    }
    const subEmpty = compPane.querySelector(".filter-empty");
    if (subEmpty) subEmpty.hidden = !sub || !!q || shownComp > 0;
    const searchEmpty = compPane.querySelector('[data-search-empty="craft-components"]');
    if (searchEmpty) searchEmpty.hidden = !q || !hasComp || shownComp > 0;
  }

  // 4) Усиления
  const enhPane = section.querySelector(".enh-pane");
  if (enhPane) {
    const grp = enhPane.querySelector(".enh-group");
    if (grp) {
      const cards = grp.querySelectorAll(".enh-card");
      let shownEnh = 0;
      for (const card of cards) {
        const txt = normName(
          `${card.querySelector(".item-name")?.textContent ?? ""} ${card.querySelector(".kind-chip")?.textContent ?? ""} ${card.querySelector(".alch-effect")?.textContent ?? ""}`
        );
        const hit = !q || txt.includes(q);
        card.hidden = !hit;
        if (hit) shownEnh++;
      }
      grp.hidden = !!q && cards.length > 0 && shownEnh === 0;
      const emptyEnh = enhPane.querySelector('[data-search-empty="craft-enhancements"]');
      if (emptyEnh) emptyEnh.hidden = !q || !cards.length || shownEnh > 0;
    }
  }
}

/* ---------------------------- Действия ремесла ---------------------------- */

export async function onCraftRecipe(event, target) {
  const item = itemOf(this.actor, target);
  if (item) await craft(this.actor, item, { skipDialog: event.shiftKey });
}

export async function onToggleMemorized(_event, target) {
  const item = itemOf(this.actor, target);
  if (item) await toggleMemorized(this.actor, item);
}

export async function onUseAlchemical(_event, target) {
  const item = itemOf(this.actor, target);
  if (item) await useAlchemical(this.actor, item);
}

export async function onDrawBlood() {
  await drawBlood(this.actor);
}

export async function onOpenHunting() {
  const [, m] = await Promise.all([ensureRareCss(), import("../../campaign/hunting.mjs")]);
  return m.openHuntingDialog(this.actor);
}

export async function onForage(_event, target) {
  const item = itemOf(this.actor, target);
  if (item) await forage(this.actor, item);
}

export async function onMapForage() {
  const pt = game.vedmakMap?.getPartyPosition?.() ?? {};
  const { openMapForageDialog } = await import("../../map/continent-bridge.mjs");
  await openMapForageDialog({ ...pt, actor: this.actor });
}

export async function onAttachEnhancement(_event, target) {
  const item = itemOf(this.actor, target);
  if (!item) return;
  const { attachEnhancement } = await import("../../crafting/enhancements.mjs");
  await attachEnhancement(this.actor, item);
}

export async function onHandCannon(_event, target) {
  const item = itemOf(this.actor, target);
  if (item) await handCannon(this.actor, item);
}

export async function onRepairItem(_event, target) {
  const item = itemOf(this.actor, target);
  if (item) await repair(this.actor, item);
}

export async function onDisassembleItem(_event, target) {
  const item = itemOf(this.actor, target);
  if (item) await disassemble(this.actor, item);
}

export async function onEndAlchemyEffect(_event, target) {
  const effect = this.actor.effects.get(target.closest("[data-effect-id]")?.dataset.effectId);
  if (effect) await effect.delete();
}

/** Нанести татуировку «Офира и Зеррикании» (плитка снаряжения). */
export async function onApplyTattoo(_event, target) {
  const item = itemOf(this.actor, target);
  if (!item) return;
  const { applyTattoo } = await import("../../crafting/tattoo.mjs");
  await applyTattoo(this.actor, item);
}

export async function onImplant() {
  const { implantDialog } = await import("../../crafting/implant.mjs");
  return implantDialog(this.actor);
}

export async function onTomeProcedure() {
  const { openTomeProcedureDialog } = await import("../../crafting/tome-procedures.mjs");
  return openTomeProcedureDialog(this.actor);
}
