// Сотворение магии: Энергия и перегрузка, фокус, места силы и двимерит, провалы, поддержание,
// щиты и карточка, совместимая с боевыми защитами (стр. 99–123, 166–168).

import { SKILLS } from "../config/skills.mjs";
import {
  SPELL_DEFENSES, MAGIC_SKILL, ELEMENTAL_FUMBLE, magicFumble, targetingFor, levelLabel, zoneAuraFor
} from "../config/magic.mjs";
import { performCheck } from "../dice/check.mjs";
import { bindDialog, commonFields, readCommon } from "../dice/dialog-ui.mjs";
import { renderTemplate, inCombat, roundsAsTime } from "../util.mjs";
import { statusRollMods } from "../combat/statuses.mjs";
import { currentTargets, actorToken, combatantFor, postCard, targetInfo, resolveActor, asGM, registerGMHandler, userOwnsAny } from "../combat/common.mjs";
import { parseArea, parseZoneDuration, zonesAvailable, placeZone, createZone, zoneTokens, removeZones, zonesOf, pointInZone, ZONE_COLORS } from "../combat/zones.mjs";
import { spellAuto, spellAutomation } from "../config/spell-auto.mjs";
import { buffDuration, buffData, applyBuff, buffLine, allyChoices, allyTarget } from "./buffs.mjs";
import { spellGlyph } from "../crafting/glyphs.mjs";
import { activeLeyLine, applyLeyLinePenalty, isNecromancySpell, hasNecroGateway, rollUnrestSpirits } from "./tome-of-chaos.mjs";

/** Сколько Энергии уже израсходовано в текущем раунде боя. */
export function vigorUsed(actor) {
  const combatant = combatantFor(actor);
  if (!combatant) return { combatant: null, used: 0 };
  const flag = combatant.getFlag("vedmak", "vigor") ?? {};
  return { combatant, used: flag.round === game.combat.round ? flag.used ?? 0 : 0 };
}

export async function addVigorUsed(actor, amount) {
  const { combatant, used } = vigorUsed(actor);
  if (combatant && amount) await combatant.setFlag("vedmak", "vigor", { round: game.combat.round, used: used + amount });
}

/**
 * Потолок переменной стоимости: свой у заклинания, иначе 7 — но не ниже базовой Вын: у ступенчатых заклинаний
 * («потратив 14 Вын, вы можете…») базовая стоимость — старшая ступень, и до неё должно хватать выбора.
 */
function variableMax(s) {
  return s.maxCost || Math.max(7, s.staCost || 0);
}

/** Поддерживаемые заклинания актора (эффекты с флагом maintain). */
export function maintainedSpells(actor) {
  return actor.effects.filter(e => e.flags?.vedmak?.maintain);
}

/** Подставить @sta в формулу; @margin остаётся до броска урона. */
function resolveSta(formula, sta) {
  return String(formula ?? "").replaceAll("@sta", String(sta));
}

/** Шанс статуса: число или формула с @sta. */
function resolveChance(chance, sta) {
  try {
    const expr = Roll.replaceFormulaData(String(chance ?? "100"), { sta });
    return Math.max(0, Math.min(100, Math.round(Roll.safeEval(expr))));
  } catch {
    return 100;
  }
}

/**
 * Сотворить заклинание, инвокацию, знак, ритуал или порчу.
 * @param {Actor} actor
 * @param {Item} item — предмет типа spell
 * @param {object} [opts] — {skipDialog, cost, targets, ...}
 */
export async function castSpell(actor, item, opts = {}) {
  const s = item.system;
  const d = actor.system.derived;
  let targets = opts.targets ?? currentTargets();

  // Драконья магия «Офира и Зеррикании» (стр. 120): творится только в Драконьей форме
  if (item.flags?.vedmak?.dragonMagic && !actor.effects.some(e => e.active && e.flags?.vedmak?.dragonForm)) {
    ui.notifications.warn(`«${item.name}» — драконья магия: она творится только в Драконьей форме.`);
    return null;
  }

  // Облако двимеритовой бомбы: в нём магию творить нельзя (корник, бомбы)
  const caster = actorToken(actor);
  const cloud = caster && zonesOf(canvas.scene).find(r => r.flags.vedmak.zone.noMagic && pointInZone(r, caster.center));
  if (cloud) {
    ui.notifications.warn(`${actor.name} в облаке «${cloud.name}» — магию творить нельзя.`);
    return null;
  }

  // Квен и другие знаки со щитом: «нельзя сотворить снова, пока действует предыдущий» (стр. 114–115)
  if (s.kind === "sign" && spellAutomation(item).shieldPerSta && actor.effects.some(e => e.flags?.vedmak?.timed?.key === "shield" && e.name === `Щит: ${item.name}`)) {
    ui.notifications.warn(`${item.name} ещё действует — снова сотворить нельзя, пока не кончится прежний.`);
    return null;
  }

  // Вампирская магия — только своих ролей: основной и второй (после полной прокачки основной)
  if (s.isVampire && actor.type === "character") {
    const roles = actor.system.race?.system.activeRoles ?? [];
    if (!roles.length) { ui.notifications.warn(`${actor.name}: сначала выберите роль высшего вампира (вкладка «Навыки»).`); return null; }
    if (!roles.includes(s.branch)) {
      ui.notifications.warn(`«${item.name}» — магия роли «${CONFIG.VEDMAK.MAGIC_BRANCHES[s.branch]}», а у ${actor.name} — `
        + roles.map(r => `«${CONFIG.VEDMAK.MAGIC_BRANCHES[r]}»`).join(" и ") + ".");
      return null;
    }
    const why = vampireLevelLock(actor, s);
    if (why) { ui.notifications.warn(`«${item.name}»: ${why}`); return null; }
  }
  if (!s.isVampire && !d.vigor && actor.type === "character") {
    ui.notifications.warn(`${actor.name}: Энергия 0 — магия недоступна.`);
    return null;
  }

  // «Том Хаоса» (стр. 8): подключённый к стихийной Лей-линии маг может творить только заклинания её стихии
  const ley = activeLeyLine(actor);
  if (ley?.cfg.restrictElement && s.kind === "spell" && s.element && s.element !== ley.cfg.restrictElement && !opts.ignoreLeyRestriction) {
    ui.notifications.warn(`${actor.name} подключён к Лей-линии «${ley.cfg.label}» — пока связь активна, можно творить только заклинания этой стихии (отключитесь от Лей-линии на вкладке «Магия»).`);
    return null;
  }

  let cfg = {
    payWith: opts.payWith ?? vampirePay(actor, s),
    cost: opts.cost ?? (s.variableCost ? Math.min(variableMax(s), Math.max(1, d.vigor)) : s.staCost),
    useFocus: d.focus > 0,
    placeOfPower: false,
    dimeritium: 0,
    dc: opts.dc ?? (s.dc || ""),
    helpers: 0,
    mod: opts.mod ?? 0,
    damageMod: opts.damageMod ?? 0,
    luck: 0,
    messageMode: opts.messageMode,
    // Глиф стихии на надетой броне (PLAN 4.179): «dc» — СЛ +3, «damage» — урон +1d6
    glyph: opts.glyph ?? (s.defense && s.defense !== "none" ? "dc" : "damage")
  };
  if (!opts.skipDialog) {
    cfg = await castDialog(actor, item, cfg, targets);
    if (!cfg) return null;
    // Союзники, выбранные в окне, заменяют свою часть списка целей (чужие/вражеские цели сохраняются)
    if (cfg.hasAllyPicker) {
      const pool = new Set([...(cfg.allyPool ?? []), ...(cfg.allyActorPool ?? [])]);
      const nonAllies = targets.filter(t => !pool.has(t.tokenUuid) && !pool.has(t.actorUuid));
      targets = [...nonAllies, ...(cfg.allies ?? []).map(allyTarget).filter(Boolean)];
    }
  }

  // Зоны этого же поддерживаемого заклинания от прошлого сотворения: запоминаем до постановки новой
  const previousZones = maintainedZonesOf(actor, item);

  // Зона на сцене: конус или круг ставится мышью, цели — все, кто в неё попал; отмена — отмена сотворения
  const area = opts.targets ? null : parseArea(s.range);
  let region = null;
  const zoneColor = ZONE_COLORS[s.element] ?? ZONE_COLORS.mixed;
  const placed = area && zonesAvailable() ? await placeZone(area, { name: item.name, color: zoneColor }) : null;
  if (placed?.cancelled) return null;
  if (placed?.shape) {
    const duration = await parseZoneDuration(s.duration, { cost: cfg.cost });
    // Долгая зона с уроном или статусами бьёт всех внутри в начале каждого хода заклинателя
    const auto = spellAutomation(item);
    const lasting = !!(duration?.rounds || duration?.maintain);
    const repeat = lasting && !!(auto.damage || auto.staDamage || auto.statuses?.some(x => x.status));
    // Аура (Ирден): штраф всем внутри, кроме заклинателя, — ставит и снимает ведущий (magic/zone-effects.mjs)
    const auraDef = zoneAuraFor(item.name);
    const aura = auraDef ? { ...auraDef, value: auraDef.valueFrom === "vigor" ? (d.vigor ?? 0) : cfg.cost, img: item.img } : null;
    region = await createZone(placed.shape, { name: item.name, color: zoneColor, actor, itemName: item.name, duration, maintainItemId: item.id,
      extra: { itemId: item.id, repeat, aura } });
    targets = zoneTokens(placed.shape, { region, exclude: actorToken(actor) }).map(targetInfo);
  }

  // Зона уходит в карточку (config.zone): по ней эффект знает, куда бить конусом или где вспыхнуть кругу
  if (placed?.shape) {
    const z = placed.shape;
    cfg = { ...cfg, zone: { type: z.type, x: z.x, y: z.y, radius: z.radius, rotation: z.rotation ?? 0, angle: z.angle ?? null } };
  }
  const message = await performCast(actor, item, cfg, targets);
  // Заклинание не сработало — зона не нужна
  const works = !!message?.flags?.vedmak?.cast?.works;
  if (region && !works) await removeZones([region]);
  // Повторное сотворение поддерживаемого заклинания заменяет поддержание (см. performCast), а вместе с ним —
  // и прежние зоны: иначе повтор зоны бил бы с обеих
  if (works && previousZones.length) await removeZones(previousZones);
  return message;
}

/** Зоны поддерживаемого заклинания этого заклинателя на всех сценах (флаг `zone.maintain` — id предмета). */
function maintainedZonesOf(actor, item) {
  return game.scenes.contents.flatMap(scene => zonesOf(scene).filter(r => {
    const z = r.flags.vedmak.zone;
    return z.maintain === item.id && z.actorUuid === actor.uuid;
  }));
}

/**
 * Вампирская магия («Высший вампир. Вторая редакция»): проверка — базовый навык роли заклинания
 * (уровень + d10, без параметра), у чудовища без расы — 0.
 */
export function vampireBase(actor, s) {
  const power = actor.system.race?.system.roleBase?.(s.branch);
  const name = power?.name ?? (CONFIG.VEDMAK.MAGIC_BRANCHES[s.branch] ?? "Навык роли");
  // Персонаж (homebrew v3): Воля + навык роли + d10; чудовище бестиария — как записано у него
  const will = actor.type === "character" ? (actor.system.stats.will?.effective ?? 0) : 0;
  return { name, skill: power?.value ?? 0, will, value: will + (power?.value ?? 0) };
}

/**
 * Допуск к уровням вампирских инвокаций (homebrew v3): Подмастерье — навык роли 4 и пробуждённый навык древа I,
 * Мастер — навык роли 8 и навык древа II. Новичок — без условий. Возвращает причину отказа или "".
 */
export function vampireLevelLock(actor, s) {
  if (actor.type !== "character" || !s.isVampire) return "";
  const need = { journeyman: [4, 1], master: [8, 2] }[s.level];
  if (!need) return "";
  const rs = actor.system.race?.system;
  const skill = rs?.roleBase?.(s.branch);
  const tree = (rs?.powers ?? []).filter(p => p.group === s.branch && p.kind === "tree");
  const lacks = [];
  if ((skill?.value ?? 0) < need[0]) lacks.push(`${skill?.name ?? "навык роли"} ${need[0]}`);
  const t = tree[need[1] - 1];
  if (t && !(t.value > 0)) lacks.push(`пробуждённый навык древа «${t.name}»`);
  return lacks.length ? `для уровня «${s.level === "master" ? "Мастер" : "Подмастерье"}» нужно: ${lacks.join(" и ")}.` : "";
}

/** Сколько ОК вампир уже пропустил через себя в этом раунде (для Порога крови): в бою — по раунду, вне боя — 0. */
function bloodSpentThisRound(actor) {
  const r = actor.getFlag("vedmak", "bloodRound");
  const key = game.combat?.started ? `${game.combat.id}:${game.combat.round}` : null;
  return key && r?.key === key ? (r.spent ?? 0) : 0;
}
async function addBloodSpent(actor, n) {
  if (!n || !game.combat?.started) return;
  const key = `${game.combat.id}:${game.combat.round}`;
  await actor.setFlag("vedmak", "bloodRound", { key, spent: bloodSpentThisRound(actor) + n });
}

/** «Кровавый провал» (homebrew v3) по величине 1d10. */
function bloodFumble(value) {
  if (value <= 6) return { works: true, hp: value, beast: 0, text: `Кровавый провал ${value}: кровь вскипает — −${value} ПЗ сквозь броню, инвокация срабатывает.` };
  if (value <= 9) return { works: false, hp: 0, beast: 1, text: `Кровавый провал ${value}: сила уходит в пустоту — инвокация не срабатывает, ОК потрачены, +1 пункт Шкалы Зверя.` };
  return { works: false, hp: 0, beast: 1, bleed: true, text: `Кровавый провал ${value}: кровь рвётся наружу — инвокация не срабатывает, +1 пункт Шкалы Зверя, Кровотечение; все в 2 м видят истинную природу вампира.` };
}

/** Чем платить вампирское заклинание по умолчанию: ОК, если хватает, иначе Выносливостью. */
function vampirePay(actor, s) {
  if (!s.isVampire) return "";
  if (s.resource === "sta") return "sta";
  // Есть хоть немного ОК — платим ими, остаток доберётся Выносливостью
  return (actor.system.blood?.value ?? 0) > 0 ? "blood" : "sta";
}

/** Основа проверки сотворения: Воля + навык магии со всеми постоянными правками. */
function castBase(actor, skillKey) {
  const skill = actor.system.skills[skillKey];
  const will = actor.system.stats.will;
  const sum = will.effective + skill.total + skill.penalty;
  let base = sum;
  if (skill.base !== Math.max(0, sum)) base += skill.base - sum;
  for (const m of statusRollMods(actor, "skill", { skill: skillKey })) base += Number(m.value) || 0;
  return Math.max(0, base);
}

/** Что даёт вложенная Выносливость: урон и шансы статусов. */
export function costNote(a, cost) {
  const bits = [];
  const damage = resolveSta(a.damage, cost);
  if (damage) bits.push(`урон ${damage}`);
  const staDamage = resolveSta(a.staDamage, cost);
  if (staDamage) bits.push(`Вын цели ${staDamage}`);
  for (const st of a.statuses.filter(x => x.status)) {
    const chance = resolveChance(st.chance, cost);
    bits.push(`${CONFIG.statusEffects.find(e => e.id === st.status)?.name ?? st.status}${chance < 100 ? ` ${chance}%` : ""}`);
  }
  return bits.join(" · ");
}

async function castDialog(actor, item, cfg, targets) {
  const s = item.system;
  const d = actor.system.derived;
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
  const content = await renderTemplate("systems/vedmak/templates/dialog/cast.hbs", {
    item, s, cfg, targets: shownTargets, allies, glyph,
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
    vigor: d.vigor, used, focus: d.focus, focusItem: d.focusItem,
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
      bindDialog(dialog, { extra: form => {
        const f = form.elements;
        const cost = s.variableCost ? Math.max(1, Number(f.cost?.value) || 1) : s.staCost;
        const focus = f.useFocus?.checked ? d.focus : 0;
        const paid = focus && cost ? Math.max(1, cost - focus) : cost;
        const vigor = Math.max(0, d.vigor + (f.placeOfPower?.checked ? 5 : 0) - (Number(f.dimeritium?.value) || 0));
        const spent = used + paid;
        const over = Math.max(0, spent - vigor);
        const scale = Math.max(vigor, spent) || 1;

        const box = dialog.element.querySelector("[data-energy]");
        if (box) {
          box.querySelector("[data-energy-text]").textContent =
            `${spent} из ${vigor}${over ? ` — перегрузка на ${over}` : ""} · Вын: ${paid} (есть ${actor.system.sta.value})`;
          box.querySelector("[data-energy-fill]").style.width = `${Math.min(spent, vigor) / scale * 100}%`;
          box.querySelector("[data-energy-over]").style.width = `${over / scale * 100}%`;
          const warn = box.querySelector("[data-energy-warn]");
          warn.textContent = over ? `−${over * 5} ПЗ и стихийный откат за перебор`
            : actor.system.sta.value < paid ? `Не хватает Вын: нужно ${paid}` : "";
          box.classList.toggle("is-over", !!over || actor.system.sta.value < paid);
        }
        const value = dialog.element.querySelector("[data-cost-value]");
        if (value) value.textContent = String(cost);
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
          useFocus: !!f.useFocus?.checked,
          placeOfPower: !!f.placeOfPower?.checked,
          dimeritium: Math.max(0, Number(f.dimeritium?.value) || 0),
          dc: f.dc?.value ?? cfg.dc,
          helpers: Math.max(0, Math.min(4, Number(f.helpers?.value) || 0)),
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

/** Бросок, оплата, провал, эффекты на себя и карточка. */
export async function performCast(actor, item, cfg, targets) {
  const s = item.system;
  const a = spellAutomation(item);
  const reg = spellAuto(item.name);
  const buffTime = reg?.self || reg?.target ? await buffDuration(s.duration) : {};
  const d = actor.system.derived;
  const skillKey = MAGIC_SKILL[s.kind] ?? "spellCasting";
  const skill = actor.system.skills[skillKey];
  const will = actor.system.stats.will;
  const notes = [];
  const selfLines = [];

  // Затраты и перегрузка. Вампирская магия — Очками Крови или Выносливостью, без Энергии и фокуса
  const vamp = s.isVampire;
  const cost = cfg.cost;
  const focus = cfg.useFocus && !vamp ? d.focus : 0;
  const paid = focus && cost ? Math.max(1, cost - focus) : cost;
  const vigor = Math.max(0, d.vigor + (cfg.placeOfPower ? 5 : 0) - (cfg.dimeritium || 0));
  const { used } = vigorUsed(actor);
  const overload = vamp ? 0 : Math.max(0, used + paid - vigor);
  // Вампирская магия (homebrew v3): ОК, а если их не хватает — остаток Выносливостью, 2 Вын за 1 ОК; «за Вын» —
  // только Выносливостью. Цена «Теневого рывка» и других заклинаний с ценой в Вын — как написано.
  const wantBlood = vamp && cfg.payWith === "blood" && s.resource !== "sta";
  const bloodPaid = wantBlood ? Math.min(actor.system.blood?.value ?? 0, paid) : 0;
  const payBlood = bloodPaid > 0;
  const staPaid = !vamp ? paid : s.resource === "sta" ? paid : (paid - bloodPaid) * 2;
  if (staPaid > 0 && actor.system.sta.value < staPaid) {
    ui.notifications.warn(`${actor.name}: не хватает Вын (${actor.system.sta.value} из ${staPaid}).`);
    return null;
  }
  // Порог крови: сколько ОК за раунд вампир пропускает без вреда; сверх — 5 ПЗ сквозь броню за каждое и «Кровавый провал»
  const threshold = vamp && actor.type === "character" ? (actor.system.blood?.threshold ?? 0) : 0;
  const bloodOver = threshold ? Math.max(0, bloodSpentThisRound(actor) + bloodPaid - threshold) : 0;
  const staAfter = actor.system.sta.value - staPaid;
  const update = { "system.sta.value": staAfter };
  if (payBlood) update["system.blood.value"] = actor.system.blood.value - bloodPaid;
  const hpCost = overload * 5 + bloodOver * 5;
  if (hpCost) update["system.hp.value"] = actor.system.hp.value - hpCost;
  await actor.update(update);
  if (!vamp) await addVigorUsed(actor, paid);
  if (vamp) {
    await addBloodSpent(actor, bloodPaid);
    const bits = [bloodPaid ? `${bloodPaid} ОК` : "", staPaid ? `${staPaid} Вын${s.resource !== "sta" ? " (2 Вын за 1 ОК)" : ""}` : ""].filter(Boolean);
    notes.push(`Оплачено: ${bits.join(" + ") || "0"}.`);
    if (staPaid && s.resource !== "sta") notes.push("Оплачено и Выносливостью — эта инвокация ОК не возвращает.");
  }
  if (focus) notes.push(`Фокус «${d.focusItem}»: −${focus} к затратам.`);
  if (overload) selfLines.push(`Перегрузка на ${overload}: −${overload * 5} ПЗ.`);
  let overFumble = null;
  if (bloodOver) {
    const r = await new Roll("1d10").evaluate();
    overFumble = bloodFumble(r.total);
    selfLines.push(`Перегрузка Порога крови (${threshold}) на ${bloodOver} ОК: −${bloodOver * 5} ПЗ сквозь броню.`);
  }

  // Проверка: Воля + навык магии; вампирская — уровень базового навыка роли
  const parts = [];
  if (vamp) {
    const vb = vampireBase(actor, s);
    if (vb.will) parts.push({ label: will.label, value: vb.will, always: true });
    parts.push({ label: vb.name, value: vb.skill, always: true });
    if (d?.actionMod) parts.push({ label: "Ранения: ко всем действиям", value: d.actionMod });
  } else {
    parts.push(
      { label: will.label, value: will.effective, always: true },
      { label: SKILLS[skillKey].label, value: skill.total, always: true }
    );
    const sum = will.effective + skill.total + skill.penalty;
    if (skill.penalty) parts.push({ label: "Ранения и скованность", value: skill.penalty });
    if (skill.base !== Math.max(0, sum)) parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  }
  if (cfg.placeOfPower) parts.push({ label: "Место силы", value: 2 });
  // «Том Хаоса»: Лей-линия Воды (+2 к Сотворению воды, стр. 9) и Врата духов (+2 к некромантии, стр. 130)
  const ley = activeLeyLine(actor);
  const necro = isNecromancySpell(item);
  const necroGate = necro && hasNecroGateway(actor);
  if (ley?.element === "water" && s.element === "water") parts.push({ label: "Лей-линия Воды", value: 2 });
  if (necroGate) parts.push({ label: "Врата духов (некромантия)", value: 2 });
  parts.push(...statusRollMods(actor, "skill", { skill: skillKey }));
  if (cfg.mod) parts.push({ label: "Модификатор", value: cfg.mod });

  let dc = cfg.dc === "" || cfg.dc === null || cfg.dc === undefined ? null : Number(cfg.dc);
  if (dc !== null && cfg.helpers) {
    dc = Math.max(0, dc - cfg.helpers);
    notes.push(`Помощники ритуала: СЛ −${cfg.helpers}.`);
  }
  const roll = await performCheck({ actor, title: item.name, parts, dc, luck: cfg.luck, toChat: false });

  // Провал
  let works = dc === null ? true : roll.success;
  let fumble = null;
  const element = s.kind === "invocation" ? "mixed" : (s.element || "mixed");
  if (roll.fumble || overFumble) {
    if (vamp) {
      // «Кровавый провал»: 1 на кубе проверки или перегрузка Порога крови
      const bf = roll.fumble ? bloodFumble(Math.max(1, roll.fumbleValue || 1)) : overFumble;
      works = works && bf.works;
      fumble = { text: bf.text, damage: bf.hp, beast: bf.beast, bleed: bf.bleed };
    } else if (!roll.fumble) {
      fumble = null;
    } else if (s.kind === "ritual") {
      works = false;
      fumble = { text: `Критический провал ритуала: ${paid} урона (1 за каждое очко Вын).`, damage: paid };
    } else if (s.kind === "hex") {
      works = false;
      const r = await new Roll("1d100").evaluate();
      fumble = { text: r.total <= 50 ? `Порча обращается на заклинателя (d100 = ${r.total}).` : `Порча не срабатывает (d100 = ${r.total}).`, backfire: r.total <= 50, damage: 0 };
    } else {
      const f = magicFumble(roll.fumbleValue);
      works = works && f.works;
      fumble = { text: f.text, damage: roll.fumbleValue, elemental: f.elemental, focusExplodes: f.focusExplodes };
    }
  }

  // Последствия для заклинателя: урон провала, стихийный эффект провала или перегрузки
  const hpLoss = fumble?.damage ?? 0;
  if (hpLoss) {
    await actor.update({ "system.hp.value": actor.system.hp.value - hpLoss });
    selfLines.push(`Провал: −${hpLoss} ПЗ.`);
  }
  if (vamp && fumble) {
    if (fumble.beast && actor.system.beast) await actor.update({ "system.beast.value": Math.min(10, (actor.system.beast.value ?? 0) + fumble.beast) });
    if (fumble.bleed) await actor.toggleStatusEffect("bleeding", { active: true });
  }
  if ((fumble?.elemental || overload) && s.kind !== "ritual" && s.kind !== "hex" && !vamp && !necro) {
    const eff = ELEMENTAL_FUMBLE[element] ?? ELEMENTAL_FUMBLE.mixed;
    selfLines.push(`Стихийный эффект (${eff.label.toLowerCase()}): ${eff.text}`);
    if (eff.status) await actor.toggleStatusEffect(eff.status, { active: true });
  }
  // «Том Хаоса» (стр. 130): провал/перегрузка некромантии (или 1–3 на d10 при «Вратах») → таблица «Неупокоенные духи»
  if (necro && !vamp && (roll.fumble || overload > 0 || (necroGate && roll.natural <= 3))) {
    const unrest = await rollUnrestSpirits(actor, s.level, { reason: item.name });
    if (unrest) selfLines.push(`Неупокоенные духи (d10 = ${unrest.roll}): ${unrest.entries.map(e => e.name).join(", ")}.`);
  }
  // «Том Хаоса» (стр. 9): дополнительный откат Лей-линии при провале или перегрузке
  if (ley && !vamp && (roll.fumble || overload > 0)) {
    const leyPen = await applyLeyLinePenalty(actor, ley.element);
    selfLines.push(...leyPen);
  }
  if (fumble?.focusExplodes && focus) selfLines.push(`«${d.focusItem}» взрывается: 1d10 урона всем в радиусе 2 м.`);
  if (fumble?.backfire) {
    await applyHex(actor, item);
    selfLines.push(`На заклинателя наложена порча «${item.name}».`);
  }
  // Дезориентация — если в этот ход тратилась Вын и она упала до 0 (в т. ч. при смешанной оплате ОК + Вын)
  if (staPaid > 0 && staAfter <= 0) {
    await actor.toggleStatusEffect("disoriented", { active: true });
    selfLines.push("Вын исчерпана: дезориентация, испытание Уст и отдых до 20 Вын.");
  }

  // Регенерация: срок — свой у автоматизации, иначе из «Длительности»; у поддерживаемого заклинания —
  // пока его поддерживают (снимается вместе с поддержанием)
  const regen = a.regen.hp ? await regenData(actor, item, a.regen, cost) : null;

  // Эффекты на себя при успехе
  const dispelJobs = [];
  if (works) {
    if (a.shieldPerSta) {
      const value = a.shieldPerSta * cost;
      // Сначала метка (старая снимается без обнуления щита), потом новый щит
      await setTimedEffect(actor, { name: `Щит: ${item.name}`, img: item.img, key: "shield", rounds: a.shieldRounds || 0 });
      await actor.update({ "system.shield.value": value, "system.shield.max": value });
      selfLines.push(`${item.name}: щит ${value} ПЗ${a.shieldRounds ? ` на ${a.shieldRounds} раундов` : ""}.`);
    }
    const maintain = s.maintainFor(cost);
    if (maintain > 0) {
      const data = {
        name: `Поддержание: ${item.name}`, img: item.img,
        description: `Каждый раунд ${maintain} Вын. Пока поддерживается, нельзя творить другие заклинания.`,
        flags: { vedmak: { maintain: { cost: maintain, itemId: item.id, shield: !!a.shieldPerSta } } }
      };
      // То же заклинание сотворено снова — поддержание заменяется, а не добавляется второе (иначе Вын
      // списывается дважды). Обновлением, а не удалением: удаление поддержания снимает баффы, регенерацию
      // и зону этого заклинания — в том числе только что поставленные
      const existing = maintainedSpells(actor).find(e => e.flags.vedmak.maintain.itemId === item.id);
      if (existing) await existing.update(data);
      else await actor.createEmbeddedDocuments("ActiveEffect", [{ ...data, transfer: false }]);
      selfLines.push(`Поддержание: ${maintain} Вын за раунд.`);
    } else if (s.maintainOptional) {
      selfLines.push(`Действует ${s.duration}; продлить можно за ${s.maintainCost} Вын в раунд — списывается вручную.`);
    }
    // Бафф на себя из справочника (config/spell-auto.mjs)
    if (reg?.self) {
      const buff = { ...buffData(item, actor, reg.self, buffTime), cast: { total: roll.total, cost } };
      await applyBuff(actor, buff);
      selfLines.push(buffLine(buff));
    }
    if (reg?.note) notes.push(reg.note);
    // Рассеивание: собрать цели и строки сейчас, а само снятие отправить сразу после создания карточки (с её messageId)
    if (reg?.dispel) {
      if (!targets.length) notes.push("Рассеивание: выделите цель — с неё снимается магия слабее этого броска.");
      for (const t of targets) {
        const res = dispelPlan(t, roll.total, paid);
        notes.push(...res.lines);
        if (res.ids.length) dispelJobs.push({ uuid: t.tokenUuid ?? t.actorUuid, ids: res.ids });
      }
    }
    if (s.kind === "ritual" && regen && !targets.length) {
      const { term } = await applyRegen(actor, { ...regen, name: item.name, img: item.img, cast: { total: roll.total, cost } });
      selfLines.push(`${item.name}: +${regen.hp} ПЗ за ход${term}.`);
    }
  }

  // Глиф стихии на надетой броне: СЛ +3 (против неё защищаются цели) или урон +1d6 (PLAN 4.179)
  const castTotal = roll.total;
  const glyphName = works ? spellGlyph(actor, s) : "";
  const glyphPick = glyphName ? (a.damage ? cfg.glyph : "dc") : "";
  if (glyphPick === "dc") {
    roll.total += 3;
    if (Array.isArray(roll.parts)) roll.parts.push({ label: glyphName, value: 3 });
    notes.push(`${glyphName}: СЛ заклинания +3 — защищаться против ${roll.total}.`);
  }

  // Урон по целям с учётом ручной правки из окна и Лей-линии Огня (+2d6, стр. 9)
  let damageFormula = resolveSta(a.damage, cost);
  const fireLeyActive = ley?.element === "fire" && s.element === "fire";
  if (damageFormula && fireLeyActive) {
    damageFormula = `${damageFormula} + 2d6`;
    notes.push("Лей-линия Огня: +2d6 урона и 100% шанс Горения.");
  }
  if (damageFormula && glyphPick === "damage") {
    damageFormula = `${damageFormula} + 1d6`;
    notes.push(`${glyphName}: урон +1d6.`);
  }
  if (damageFormula && cfg.damageMod) {
    damageFormula = `${damageFormula} ${cfg.damageMod > 0 ? "+" : "-"} ${Math.abs(cfg.damageMod)}`;
    notes.push(`Правка урона: ${cfg.damageMod > 0 ? "+" : "−"}${Math.abs(cfg.damageMod)}.`);
  }

  // Эффект по целям
  const targeting = targetingFor(s.range);
  const statusesByCost = Object.entries(a.statusesByCost ?? {})
    .map(([c, st]) => [Number(c), st]).sort((x, y) => y[0] - x[0]).find(([c]) => cost >= c)?.[1];
  const spellStatuses = [
    ...a.statuses.filter(x => x.status).map(x => ({ status: x.status, chance: resolveChance(x.chance, cost) })),
    ...(statusesByCost ? [{ status: statusesByCost, chance: 100 }] : [])
  ];
  if (fireLeyActive) {
    let hadBurn = false;
    for (const st of spellStatuses) {
      if (st.status === "burning") { st.chance = 100; hadBurn = true; }
    }
    if (!hadBurn && damageFormula) spellStatuses.push({ status: "burning", chance: 100 });
  }
  const earthLeyDefMod = ley?.element === "earth" && s.element === "earth" ? -4 : 0;
  if (earthLeyDefMod) notes.push("Лей-линия Земли: защита цели −4 (независимо от вида защиты).");
  const spellData = {
    itemId: item.id, kind: s.kind, element, cost, paid, defense: s.defense,
    defenses: SPELL_DEFENSES[s.defense]?.defenses ?? ["auto"],
    canCrit: a.canCrit, ignoreArmor: a.ignoreArmor, staDamage: resolveSta(a.staDamage, cost),
    statuses: spellStatuses,
    statusRounds: a.statusRounds,
    regen,
    hex: s.kind === "hex",
    buff: reg?.target ? { ...buffData(item, actor, reg.target, buffTime), cast: { total: castTotal, cost } } : null,
    allLocations: a.location === "all",
    works, targeting
  };
  const hasTargetEffect = !!(a.damage || spellData.staDamage || spellData.statuses.length || spellData.regen || spellData.hex || spellData.buff);
  // «На себя» с уроном или состояниями (ауры: «Шокирующий удар», «Огни смерти») — по выбранным целям, если они есть
  const showTargets = works && (targeting !== "self" || (hasTargetEffect && targets.length > 0))
    && (hasTargetEffect || s.defense !== "none");
  // «На себя» без урона и без целей («Невидимость», «Природный камуфляж»): состояния ложатся на заклинателя
  if (works && targeting === "self" && !showTargets && !a.damage && !spellData.staDamage && spellData.statuses.length) {
    const { applyStatus } = await import("../combat/damage.mjs");
    for (const st of spellData.statuses) {
      if (st.chance < 100 && Math.ceil(CONFIG.Dice.randomUniform() * 100) > st.chance) continue;
      await applyStatus(actor, st.status, a.statusRounds || "");
      selfLines.push(`${item.name}: ${game.i18n.localize(CONFIG.statusEffects.find(e => e.id === st.status)?.name ?? st.status)} на заклинателе.`);
    }
  }

  const data = {
    kind: "attack",
    attacker: { actorUuid: actor.uuid, tokenUuid: actor.token?.uuid ?? actorToken(actor)?.document.uuid ?? null, name: actor.name },
    source: { kind: "spell", itemId: item.id },
    label: item.name, img: item.img,
    weapon: { name: item.name, damageTypes: [a.damageType || "elemental"], effects: [], silverDamage: "", isRanged: true, spell: true },
    skill: skillKey,
    attackType: "spell", typeLabel: CONFIG.VEDMAK.MAGIC_KINDS[s.kind], typeHint: "",
    aim: "", aimLabel: "", band: "", bandLabel: "",
    isRanged: true,
    damageFormula, damageMult: 1, nonLethal: false,
    noDamage: !a.damage && !spellData.staDamage,
    // Своя часть тела у заклинания («в голову», «в туловище»); «all» — по всему телу (computeDamage)
    fixedLocation: a.location && a.location !== "all" ? a.location : "",
    hitText: "", hitStatus: "", stunSaveMod: null,
    leyDefenseMod: earthLeyDefMod,
    roll, targets: showTargets ? targets : [],
    spell: spellData,
    notes,
    config: cfg
  };

  const card = {
    ...data,
    hasTargets: data.targets.length > 0,
    showDefense: showTargets,
    defenseButtons: spellDefenseButtons(spellData.defenses),
    kindLabel: CONFIG.VEDMAK.MAGIC_KINDS[s.kind], levelLabel: levelLabel(s.kind, s.level),
    elementLabel: s.kind === "spell" || s.kind === "sign" ? CONFIG.VEDMAK.MAGIC_ELEMENTS[s.element] : "",
    range: s.range, duration: s.duration,
    defenseLabel: s.kind === "ritual" ? "" : s.defenseText || SPELL_DEFENSES[s.defense]?.label,
    cost, paid, overload, fumble, selfLines, works, dc, payLabel: payBlood ? "ОК" : "Вын",
    isRitual: s.kind === "ritual", description: s.description,
    ingredients: s.kind === "ritual" ? s.ingredients : ""
  };
  const msg = await postCard({
    template: "systems/vedmak/templates/chat/cast.hbs", data: card, actor,
    flags: { attack: data, cast: { itemId: item.id, works } },
    rolls: roll.rolls ?? [], messageMode: cfg.messageMode
  });
  for (const job of dispelJobs) {
    await asGM("dispelEffects", { ...job, casterUuid: actor.uuid, messageId: msg.id });
  }
  return msg;
}

/** Кнопки защиты в карточке магии; `short` — подпись под иконкой, `label` — подсказка. */
const DEFENSE_BUTTONS = {
  dodge:       { label: "Уклонение", short: "Уклон" },
  reposition:  { label: "Изменение позиции", short: "Позиция" },
  block:       { label: "Блокирование щитом", short: "Щит" },
  resistMagic: { label: "Сопротивление магии", short: "Магия" },
  willx3:      { label: "Против Воли ×3", short: "Воля ×3" },
  auto:        { label: "Эффект без защиты", short: "Сразу" },
  none:        { label: "Без защиты: против СЛ", short: "СЛ" },
  dispel:      { label: "Рассеивание: Сотворение заклинаний против броска заклинателя, половина Вын заклинания (нужно знать заклинание)", short: "Рассеять" }
};

export function spellDefenseButtons(keys) {
  // Рассеиванием можно защититься от любой магической атаки (стр. 102)
  return [...keys, "dispel"].map(key => ({ key, ...DEFENSE_BUTTONS[key] }));
}

/* -------------------------------------------------------------------------- */
/*  Эффекты с длительностью                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Эффект-метка со сроком. В бою — отсчёт раундов в начале хода носителя, вне боя раунды считать некому:
 * срок ставится временем мира (после боя остаток переводит timed.mjs). Ни раундов, ни минут — без срока
 * (щит до исчерпания, поддерживаемое заклинание).
 */
export async function setTimedEffect(actor, { name, img, key, rounds = 0, minutes = 0, extra = {} }) {
  const existing = actor.effects.find(e => e.flags?.vedmak?.timed?.key === key);
  // Замена: новый щит ставится следом — снятие старой метки его не обнуляет (timed.mjs)
  if (existing) await existing.delete({ vedmakKeepShield: true });
  const combat = inCombat(actor);
  const data = {
    name, img, transfer: false,
    flags: { vedmak: { timed: { key, rounds: combat && !minutes ? rounds : 0 }, ...extra } }
  };
  // `expiry: null`: схема v14 для числового срока ставит «turnStart», и эффект участника боя по времени не снимается
  if (minutes) data.duration = { value: minutes, units: "minutes", expiry: null };
  else if (rounds && !combat) data.duration = roundsAsTime(rounds);
  const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [data]);
  return effect;
}

/**
 * Данные регенерации заклинания для карточки: {hp, rounds, minutes, maintain, casterUuid, itemId}.
 * rounds — число или формула из автоматизации; пусто — срок из «Длительности» или поддержание.
 */
async function regenData(actor, item, auto, cost) {
  const regen = { hp: auto.hp, rounds: auto.rounds || "", casterUuid: actor.uuid, itemId: item.id };
  if (regen.rounds) return regen;
  if (item.system.maintainFor(cost) > 0) return { ...regen, maintain: true };
  const time = await buffDuration(item.system.duration);
  if (time.rounds) regen.rounds = String(time.rounds);
  else if (time.minutes) regen.minutes = time.minutes;
  return regen;
}

/**
 * Регенерация: +N ПЗ в начале каждого хода. rounds — число или формула, minutes — срок временем,
 * maintain — пока заклинатель поддерживает заклинание (снимает buffs.mjs вместе с поддержанием).
 * @returns {Promise<{effect: ActiveEffect, term: string}>} term — срок для карточки: « (5 раундов)»
 */
export async function applyRegen(actor, { hp, rounds, minutes = 0, maintain = false, casterUuid, itemId, name, img, cast = null }) {
  let n = 0;
  if (rounds) n = Number.isFinite(Number(rounds)) ? Number(rounds) : (await new Roll(String(rounds)).evaluate()).total;
  const extra = { regen: hp };
  if (cast) extra.cast = cast;
  if (casterUuid) extra.spellLink = { casterUuid, itemId, maintain: !!maintain };
  const effect = await setTimedEffect(actor, { name: `Регенерация: ${name}`, img, key: `regen:${name}`, rounds: n, minutes, extra });
  const term = n ? ` (${n} раундов)` : minutes ? ` (${minutes} мин)` : maintain ? ", пока поддерживается" : "";
  return { effect, term };
}

/** Порча как эффект на жертве: описание и условия снятия. */
export async function applyHex(actor, item, cast = null) {
  return actor.createEmbeddedDocuments("ActiveEffect", [{
    name: `Порча: ${item.name}`, img: item.img, transfer: false,
    description: item.system.description,
    flags: { vedmak: { hex: item.name, ...(cast ? { cast } : {}) } }
  }]);
}

/* -------------------------------------------------------------------------- */
/*  Рассеивание действующей магии (стр. 102)                                   */
/* -------------------------------------------------------------------------- */

/** Магические эффекты актора: баффы, регенерация, порча и всё, где записан бросок заклинателя. */
const magicEffectsOf = actor => (actor?.effects ?? []).filter(e => {
  const v = e.flags?.vedmak;
  return v?.cast || v?.spellBuff || v?.hex || v?.spellLink;
});

/**
 * План Рассеивания по цели: снимается эффект, чей бросок заклинателя меньше броска Рассеивания (ничья — в пользу
 * магии); цена — половина Вын снятого. Эффект без записанного броска (поставлен до 4.100) сравнивает ведущий.
 * @returns {{lines: string[], ids: string[]}}
 */
function dispelPlan(t, total, paid) {
  const target = resolveActor(t.tokenUuid) ?? resolveActor(t.actorUuid);
  if (!target) return { lines: [], ids: [] };
  const magic = magicEffectsOf(target);
  if (!magic.length) return { lines: [`${target.name}: действующей магии нет.`], ids: [] };
  const beaten = [], held = [], unknown = [];
  for (const e of magic) {
    const c = e.flags.vedmak.cast;
    if (!c) unknown.push(e);
    else if (total > c.total) beaten.push(e);
    else held.push(e);
  }
  const lines = [];
  if (beaten.length) {
    const need = beaten.reduce((sum, e) => sum + Math.floor((e.flags.vedmak.cast.cost ?? 0) / 2), 0);
    lines.push(`${target.name}: рассеяно — ${beaten.map(e => `«${e.name}» (${e.flags.vedmak.cast.total})`).join(", ")}.`
      + ` Цена — половина Вын: ${need}${paid < need ? ` (потрачено ${paid} — доплатите вручную)` : ""}.`);
  }
  if (held.length) lines.push(`${target.name}: устояло — ${held.map(e => `«${e.name}» (${e.flags.vedmak.cast.total})`).join(", ")}.`);
  if (unknown.length) lines.push(`${target.name}: бросок не записан, сравнивает ведущий — ${unknown.map(e => `«${e.name}»`).join(", ")}.`);
  return { lines, ids: beaten.map(e => e.id) };
}

registerGMHandler("dispelEffects", async ({ uuid, ids, casterUuid, messageId }, userId) => {
  const isGM = !!game.users.get(userId)?.isGM;
  const caster = resolveActor(casterUuid);
  const target = resolveActor(uuid);
  if (!target || !Array.isArray(ids) || !ids.length) return;
  let castTotal = Infinity;
  let msg = null;
  if (!isGM) {
    msg = game.messages.get(messageId);
    const att = msg?.flags?.vedmak?.attack;
    const cast = msg?.flags?.vedmak?.cast;
    const spell = caster?.items?.get(cast?.itemId);
    const casterOk = userOwnsAny(userId, caster) && msg?.author?.id === userId && cast?.works
      && !cast?.dispelDone
      && spell?.type === "spell" && spellAuto(spell.name)?.dispel
      && (att?.attacker?.actorUuid === caster.uuid || resolveActor(att?.attacker?.tokenUuid) === caster);
    if (!casterOk) return console.warn(`vedmak | отклонено Рассеивание от ${game.users.get(userId)?.name ?? userId}`);
    castTotal = Number(msg.rolls?.[0]?.total ?? att?.roll?.total);
    if (!Number.isFinite(castTotal)) return;
  }
  const allowed = new Set(magicEffectsOf(target)
    .filter(e => isGM || (e.flags.vedmak?.cast && castTotal > e.flags.vedmak.cast.total))
    .map(e => e.id));
  const del = ids.filter(id => allowed.has(id));
  if (del.length) {
    if (msg && !isGM) await msg.update({ "flags.vedmak.cast.dispelDone": true });
    await target.deleteEmbeddedDocuments("ActiveEffect", del);
  }
});

/* -------------------------------------------------------------------------- */
/*  Долгие зоны: удар каждый раунд                                            */
/* -------------------------------------------------------------------------- */

/** Последняя карточка сотворения этого заклинания этим заклинателем. */
function lastCastMessage(actor, itemId) {
  return game.messages.contents.findLast(m => {
    const a = m.flags?.vedmak?.attack;
    return a?.spell?.itemId === itemId && !m.flags.vedmak.cast?.repeat
      && (a.attacker.actorUuid === actor.uuid || resolveActor(a.attacker.tokenUuid) === actor);
  }) ?? null;
}

/**
 * Начало хода заклинателя: каждая его долгая зона с уроном или статусами снова бьёт всех, кто в ней.
 * Карточка — та же, что при сотворении, с новыми целями; защита — против исходного результата.
 */
export async function repeatZonesForTurn(actor, combat) {
  const scene = combat?.scene ?? canvas?.scene;
  const lines = [];
  for (const region of zonesOf(scene)) {
    const z = region.flags.vedmak.zone;
    if (!z.repeat || z.actorUuid !== actor.uuid) continue;
    // Поддержание уже прекращено — зону снимет обработчик конца поддержания
    if (z.maintain && !actor.effects.some(e => e.flags?.vedmak?.maintain?.itemId === z.maintain)) continue;
    const shape = region.shapes?.[0];
    const onScene = canvas?.scene?.id === scene?.id;
    const tokens = shape && onScene ? zoneTokens(shape, { region, exclude: actorToken(actor), showHidden: !actor.hasPlayerOwner }) : [];
    if (await postZoneRepeat(actor, region, tokens, { round: combat?.round ?? 1 })) {
      lines.push(`${actor.items.get(z.itemId)?.name ?? region.name}: зона бьёт снова — целей ${tokens.length}.`);
    }
  }
  return lines;
}

/**
 * Карточка повторного удара долгой зоны по токенам: в начале хода заклинателя или когда кто-то вошёл в зону
 * посреди раунда (magic/zone-effects.mjs). Защита — против исходного результата сотворения.
 * @param {Array<Token|TokenDocument>} tokens
 * @returns {Promise<boolean>} была ли карточка
 */
export async function postZoneRepeat(actor, region, tokens, { round = 1, note = "" } = {}) {
  const z = region.flags.vedmak.zone;
  const message = lastCastMessage(actor, z.itemId);
  const atk = message?.flags.vedmak.attack;
  const item = actor.items.get(z.itemId);
  if (!atk || !item) return false;
  const targets = tokens.map(targetInfo);
  // Скрытый токен в зоне: имя и портрет в общей карточке выдали бы его — карточка уходит только ведущим
  const hiddenIn = tokens.some(t => (t.document ?? t).hidden);
  const s = item.system;
  const data = { ...atk, targets, notes: [note, "Защита — против того же результата сотворения."].filter(Boolean) };
  await postCard({
    template: "systems/vedmak/templates/chat/cast.hbs", actor,
    data: {
      ...data, repeat: round, hasTargets: targets.length > 0, showDefense: true,
      defenseButtons: spellDefenseButtons(atk.spell.defenses),
      kindLabel: CONFIG.VEDMAK.MAGIC_KINDS[s.kind], levelLabel: levelLabel(s.kind, s.level),
      elementLabel: s.kind === "spell" || s.kind === "sign" ? CONFIG.VEDMAK.MAGIC_ELEMENTS[s.element] : "",
      range: s.range, duration: s.duration,
      defenseLabel: s.defenseText || SPELL_DEFENSES[s.defense]?.label,
      cost: atk.spell.cost, paid: atk.spell.paid, works: true, selfLines: []
    },
    flags: { attack: data, cast: { itemId: item.id, works: true, repeat: true } },
    messageMode: hiddenIn ? "gm" : undefined
  });
  return true;
}
