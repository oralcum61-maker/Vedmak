// Синхронные проверки состояния и тонкие хуки трёх форм превращения (Истинная форма вампира, Медвежья форма берсерка,
// Драконья форма золотого дракона). Тяжёлая логика превращений/диалогов подгружается лениво только при использовании.

import { registerLazyGMHandler } from "../core/sockets.mjs";
import { registerCombatHook } from "../combat/combat-hooks.mjs";
import { abilityLevel, countNamed } from "../crafting/craft.mjs";

const SYS = "vedmak";

/* -------------------------------------------------------------------------- */
/*  1. Истинная форма высшего вампира                                         */
/* -------------------------------------------------------------------------- */

const TF_FLAG = "trueForm";
const DAY = 86400;
export const TRUE_FORM_KEY = "trueForm";
export const TRUE_FORM_WEAPONS = ["Укус (Истинная форма)", "Когти (Истинная форма)"];
export const NATURAL_WEAPONS = { bite: "Укус высшего вампира", claws: "Когти высшего вампира" };
export const REGAIN_DC = 14;

export function trueFormEffect(actor) {
  return actor?.effects?.find(e => e.flags?.[SYS]?.[TF_FLAG]) ?? null;
}
export const inTrueForm = actor => !!trueFormEffect(actor)?.active;

const tfStep = level => (level >= 9 ? 4 : level >= 7 ? 3 : level >= 5 ? 2 : level >= 3 ? 1 : 0);

export function formTier(level) {
  const t = tfStep(level);
  const perks = ["полёт по горизонтали и вертикали (сбить — критическим ранением или Дезориентацией)"];
  if (t >= 1) perks.push("вертикальный рывок до 6 м без проверки, раз в раунд; Укус по кровоточащей цели — ещё +1d6 ОК (в пределах 10 ОК за сцену)");
  if (t >= 2) perks.push("+2 м к движению (учтено); первая атака после вертикального рывка +2; страх формы +2");
  if (t >= 3) perks.push("Укус +2 по напуганной, раненой или кровоточащей цели; Когти одним действием по двум целям рядом; раз в сцену — не учитывать критический эффект (кроме магического огня, сильной магии и полного разрушения тела) и стабилизировать лёгкое критическое ранение; после убийства Укусом — проверка Жажды, чтобы не получить пункт Шкалы");
  if (t >= 4) perks.push("страх формы — на всех врагов в 6 м; раз за превращение — ужасающий рывок на 10 м и сразу атака; раз за превращение — переброс одной проваленной проверки Жажды");
  return {
    step: t,
    stat: [2, 3, 3, 4, 5][t],
    tempHp: [10, 15, 20, 30, 40][t],
    armor: [4, 5, 6, 8, 10][t],
    regen: ["2", "3", "1d6", "1d6+2", "2d6"][t],
    regenFed: [null, null, "2d6", "2d6", "3d6"][t],
    regenText: ["2 ПЗ", "3 ПЗ", "1d6 ПЗ, 2d6 — если в этом раунде ранили существо с кровью", "1d6+2 ПЗ, 2d6 — если ранили существо с кровью",
      "2d6 ПЗ, 3d6 — в раунде после урона Укусом"][t],
    move: t >= 2 ? 2 : 0,
    beastBonus: [0, 0, 1, 2, 3][t],
    controlDc: t >= 2 ? 12 : 14,
    fearBonus: t >= 2 ? 2 : 0,
    fearArea: t >= 4,
    exitTired: level <= 4,
    cooldownDays: [7, 5, 3, 1, 0.5][t],
    cooldownText: ["7 дней", "5 дней", "3 дня", "1 день", "до следующего рассвета"][t],
    perks
  };
}

function timeLeft(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const d = Math.floor(s / DAY), h = Math.floor((s % DAY) / 3600), m = Math.ceil((s % 3600) / 60);
  if (d) return `${d} дн.${h ? ` ${h} ч` : ""}`;
  if (h) return `${h} ч${m ? ` ${m} мин` : ""}`;
  return `${m} мин`;
}

function isTfBlocked(actor) {
  const b = actor.getFlag(SYS, "trueFormBlocked");
  if (!b) return false;
  if (b.combat) return game.combat?.id === b.combat;
  return game.time.worldTime < (b.until ?? 0);
}

export function trueFormState(actor) {
  const eff = trueFormEffect(actor);
  const now = game.time.worldTime;
  const ready = actor.getFlag(SYS, "trueFormReady") ?? 0;
  const f = eff?.flags[SYS][TF_FLAG];
  let rounds = null;
  if (eff && !f?.frenzy) {
    const t = eff.flags[SYS].timed?.rounds;
    if (t > 0) rounds = t;
    else if (eff.duration?.value) {
      const rem = eff.updateDuration?.().remaining;
      if (Number.isFinite(rem)) rounds = Math.max(0, Math.ceil(rem / (CONFIG.time.roundTime || 3)));
    }
  }
  return {
    active: !!eff, rounds, forced: !!f?.forced, frenzy: !!f?.frenzy, streak: f?.streak ?? 0, extended: !!f?.extended,
    cooldown: now < ready ? timeLeft(ready - now) : "",
    blocked: isTfBlocked(actor)
  };
}

/* -------------------------------------------------------------------------- */
/*  2. Медвежья форма берсерка                                                */
/* -------------------------------------------------------------------------- */

const BF_FLAG = "bearForm";
export const BEAR_SKILL = "Больше зверь, чем человек";
export const MARDREM = "Мардрём";
export const BEAR_FORM_WEAPONS = ["Удар когтями (Медвежья форма)", "Укус (Медвежья форма)"];
export const BEAR_HUMAN_ABILITIES = ["Медвежьи чувства", "Спячка", "Медвежья шкура"];

export function bearFormEffect(actor) {
  return actor?.effects?.find(e => e.flags?.[SYS]?.[BF_FLAG]) ?? null;
}
export const inBearForm = actor => !!bearFormEffect(actor)?.active;
export function isBerserk(actor) {
  return actor?.system?.profession?.system?.definingSkill?.name === BEAR_SKILL;
}

export function controlDc(actor) {
  const s = actor.system.stats;
  const raw = k => (s[k]?.base ?? 0) + (s[k]?.mod ?? 0);
  const meditated = actor.getFlag(SYS, "bearMeditation") === Math.floor(game.time.worldTime / 86400);
  const med = meditated ? Math.floor(abilityLevel(actor, "Медитация") / 2) : 0;
  return Math.max(1, 28 - Math.floor((raw("will") + raw("int")) / 2) - med);
}

export function bearFormState(actor) {
  const eff = bearFormEffect(actor);
  const rem = eff?.updateDuration?.().remaining;
  return {
    active: !!eff, available: isBerserk(actor), mardrem: countNamed(actor, MARDREM),
    hours: Number.isFinite(rem) ? Math.max(0, Math.ceil(rem / 3600)) : null, dc: controlDc(actor)
  };
}

/* -------------------------------------------------------------------------- */
/*  3. Драконья форма золотого дракона                                        */
/* -------------------------------------------------------------------------- */

export const GOLDEN_DRAGON = "goldenDragon";
const DRAGON_DC = 12;
const DRAGON_STAT_MODS = { ref: 4, dex: 6, body: 6, emp: -2, will: 2, spd: 4 };
const DRAGON_SKILL_MODS = { wilderness: 5, brawling: 4, melee: 5, stealth: -4, resistMagic: 5 };

export const isGoldenDragon = actor => actor?.type === "character" && actor.system.raceKey === GOLDEN_DRAGON;
export const dragonFormEffect = actor => actor?.effects.find(e => e.flags?.[SYS]?.dragonForm);

function dragonBiggerLevel(actor) {
  const prof = actor.system.profession?.system;
  for (const b of prof?.branches ?? []) {
    for (const a of b.abilities ?? []) if (/^Чем они больше/i.test(a.name)) return Number(a.value) || 0;
  }
  return 0;
}

const dgSigned = v => (v < 0 ? `−${-v}` : `+${v}`);

export function dragonFormContext(actor) {
  if (!isGoldenDragon(actor)) return null;
  const level = dragonBiggerLevel(actor);
  const s = { ...DRAGON_STAT_MODS };
  if (level >= 5) s.body += 1;
  if (level >= 10) { s.ref += 1; s.dex += 1; }
  const k = { ...DRAGON_SKILL_MODS, stealth: DRAGON_SKILL_MODS.stealth - level };
  const mods = `Реа ${dgSigned(s.ref)}, Лвк ${dgSigned(s.dex)}, Тел ${dgSigned(s.body)}, Эмп ${dgSigned(s.emp)}, Воля ${dgSigned(s.will)}, Скор ${dgSigned(s.spd)}; `
    + `Выживание ${dgSigned(k.wilderness)}, Борьба ${dgSigned(k.brawling)}, Ближний бой ${dgSigned(k.melee)}, Скрытность ${dgSigned(k.stealth)}, `
    + `Сопротивление магии ${dgSigned(k.resistMagic)}`;
  const lv = n => level >= n;
  const biteDice = 6 + (lv(2) ? 1 : 0) + (lv(9) ? 1 : 0);
  const clawDice = 4 + (lv(1) ? 1 : 0) + (lv(7) ? 1 : 0);
  const weapons = `Укус ${biteDice}d6, Когти ${clawDice}d6, Хвост 6d6`;
  return { active: !!dragonFormEffect(actor), level, dc: DRAGON_DC, mods, weapons };
}

/* -------------------------------------------------------------------------- */
/*  Тонкие ленивые хуки для всех трёх форм                                    */
/* -------------------------------------------------------------------------- */

let tfPromise = null;
const loadTrueForm = () => (tfPromise ??= import("./true-form.mjs"));

let bfPromise = null;
const loadBearForm = () => (bfPromise ??= import("./bear-form.mjs"));

export function registerFormsHooksLazy() {
  // Истинная форма: ленивые сокет и боевые хуки
  registerLazyGMHandler("trueFormFear", loadTrueForm);
  registerCombatHook("sceneDebuff", (...args) => loadTrueForm().then(m => m.sceneDebuff(...args)));
  registerCombatHook("markFed", (...args) => loadTrueForm().then(m => m.markFed(...args)));
  registerCombatHook("drainAfterHit", (...args) => loadTrueForm().then(m => m.drainAfterHit(...args)));

  Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
    if (userId !== game.user.id || effect.parent?.documentName !== "Actor") return;
    if (effect.flags?.[SYS]?.[TF_FLAG]) {
      loadTrueForm().then(m => m.formEnded(effect)).catch(err => console.error("vedmak | конец Истинной формы", err));
    }
    if (effect.flags?.[SYS]?.dragonForm) {
      const actor = effect.parent;
      const items = actor.items.filter(i => i.flags?.[SYS]?.dragonForm).map(i => i.id);
      if (items.length) actor.deleteEmbeddedDocuments("Item", items).catch(err => console.error("vedmak | конец драконьей формы", err));
      // Аудит R3 (MECH-5): +Тел и +Воля формы ушли — ПЗ и Вын не выше человеческого максимума
      const { hp, sta } = actor.system;
      const patch = {};
      if (hp && hp.value > hp.max) patch["system.hp.value"] = hp.max;
      if (sta && sta.value > sta.max) patch["system.sta.value"] = sta.max;
      if (Object.keys(patch).length) actor.update(patch, { vedmakNoSirenHeal: true }).catch(err => console.error("vedmak | конец драконьей формы", err));
    }
  });
  Hooks.on("updateActor", (actor, changes, options, userId) => {
    if (userId !== game.user.id || options?.vedmakBeastHandled) return;
    const v = foundry.utils.getProperty(changes, "system.beast.value");
    if (v === undefined || v < 10 || !actor.system.race?.system.power?.("trueForm")) return;
    loadTrueForm().then(m => m.beastFull(actor)).catch(err => console.error("vedmak | Шкала Зверя", err));
  });
  Hooks.on("updateItem", (item, changes, _options, userId) => {
    if (userId !== game.user.id || item.type !== "race" || !item.parent || !foundry.utils.hasProperty(changes, "system.powers")) return;
    if (!item.parent.system?.race?.system?.power?.("trueForm")) return;
    loadTrueForm().then(m => m.syncNaturalWeapons(item.parent)).catch(err => console.error("vedmak | естественное оружие", err));
  });
  Hooks.on("createItem", (item, _options, userId) => {
    if (userId !== game.user.id || !item.parent) return;
    const isNat = Object.values(NATURAL_WEAPONS).includes(item.name);
    if (!(item.type === "race" || isNat)) return;
    if (item.type === "race" && !item.system?.power?.("trueForm")) return;
    loadTrueForm().then(m => m.syncNaturalWeapons(item.parent)).catch(err => console.error("vedmak | естественное оружие", err));
  });

  // Медвежья форма: O(1) реестр UUID актёров в форме
  const bearActors = new Set();
  let bearHydrated = false;
  const syncBearActor = actor => {
    if (!actor?.uuid) return;
    if (bearFormEffect(actor)) bearActors.add(actor.uuid);
    else bearActors.delete(actor.uuid);
  };
  const hydrateBearActors = () => {
    bearActors.clear();
    for (const actor of game.actors ?? []) syncBearActor(actor);
    bearHydrated = true;
  };
  if (game?.ready) hydrateBearActors();
  else Hooks.once("ready", hydrateBearActors);

  Hooks.on("deleteActor", actor => { if (actor?.uuid) bearActors.delete(actor.uuid); });
  Hooks.on("updateActiveEffect", effect => {
    if (!bearHydrated || effect.parent?.documentName !== "Actor") return;
    if (effect.flags?.[SYS]?.[BF_FLAG] || bearActors.has(effect.parent.uuid)) syncBearActor(effect.parent);
  });
  Hooks.on("deleteActiveEffect", (effect, options, userId) => {
    if (bearHydrated && effect.flags?.[SYS]?.[BF_FLAG] && effect.parent?.documentName === "Actor") syncBearActor(effect.parent);
    if (userId !== game.user.id || !effect.flags?.[SYS]?.[BF_FLAG] || effect.parent?.documentName !== "Actor") return;
    loadBearForm().then(m => m.formEnded(effect, options?.vedmakBearReason ?? "")).catch(err => console.error("vedmak | конец медвежьей формы", err));
  });
  Hooks.on("createActiveEffect", (effect, _options, userId) => {
    if (bearHydrated && effect.flags?.[SYS]?.[BF_FLAG] && effect.parent?.documentName === "Actor") bearActors.add(effect.parent.uuid);
    if (userId !== game.user.id || !effect.statuses?.has("unconscious")) return;
    const actor = effect.parent;
    if (actor?.documentName !== "Actor" || !bearFormEffect(actor)) return;
    loadBearForm().then(m => m.bearRevert(actor, { reason: "Без сознания." })).catch(err => console.error("vedmak | медвежья форма", err));
  });
  Hooks.on("updateWorldTime", () => {
    if (!game.users.activeGM?.isSelf) return;
    if (!bearHydrated) hydrateBearActors();
    if (!bearActors.size) return;
    for (const uuid of [...bearActors]) {
      const actor = fromUuidSync(uuid);
      if (!actor) { bearActors.delete(uuid); continue; }
      const eff = bearFormEffect(actor);
      if (!eff) { bearActors.delete(uuid); continue; }
      const rem = eff.updateDuration?.().remaining;
      if (eff.duration?.expired || (Number.isFinite(rem) && rem <= 0)) {
        loadBearForm().then(m => m.bearRevert(actor, { reason: "Срок вышел." })).catch(() => {});
      }
    }
  });
}
