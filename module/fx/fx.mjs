// Анимации и звуки (PLAN 4.66). Всё запускается из хуков, которые срабатывают у каждого клиента: создание карточки
// чата (атака, защита, сотворение, алхимия, испытание), убыль ПЗ, состояние «при смерти», смена хода, трата Удачи.
// Поэтому эффекты не рассылаются — каждый рисует и играет у себя, со своими настройками. Карточки, скрытые от
// игрока, и спрятанные токены у него ничего не показывают и не озвучивают.

import { SYSTEM_ID, setting } from "../util.mjs";
import { playSound, preloadSounds } from "./sounds.mjs";
import { playJB2A, jb2aReady, playSpellFx, preloadCombatFx, playSteps } from "./jb2a.mjs";
import { attackSteps, hitSteps, blockSteps } from "./weapon-fx.mjs";
import { registerZoneLook } from "./zone-look.mjs";
import { docInLevel, tokenLevelId } from "../core/levels.mjs";
import * as S from "./scene.mjs";

let _spellFxMod;
const loadSpellFx = () => (_spellFxMod ??= import("./spell-fx.mjs"));
import { registerVolumeControls, syncVolumeControls } from "./volume.mjs";
import { registerWinFade } from "./win-fade.mjs";

const ELEMENT_COLORS = { fire: 0xff7a2a, air: 0xdcecff, water: 0x6ab0ff, earth: 0xc29a5a, mixed: 0xc9bdf0 };
/** Цвет пузырьков зелья: мутагены — по своему цвету, эликсиры — фиалка, отвары — киноварь. */
const POTION_COLORS = { red: 0xd8341a, green: 0x8fd27a, blue: 0x6ab0ff, violet: 0xb48cff };

const sceneOn = () => setting("fxScene", true) && !!canvas?.ready;
const pendingFxTimers = new Set();

function scheduleFx(fn, delay) {
  const id = setTimeout(() => {
    pendingFxTimers.delete(id);
    fn();
  }, delay);
  pendingFxTimers.add(id);
  return id;
}

function clearPendingFx() {
  for (const id of pendingFxTimers) clearTimeout(id);
  pendingFxTimers.clear();
}

const COLD_RE = /аард|мороз|лёд|лед|холод|северный ветер|стуж|иней/i;
const FIRE_RE = /игни|огн|плам|сон дракона|танцующая звезда|пожар|пепл/i;

/** Виден ли указанный этаж на текущем уровне просмотра клиента. */
function canSeeLevel(lvlId) {
  const scene = canvas?.scene;
  if (!canvas?.ready || !scene || (scene.levels?.size ?? 0) <= 1) return true;
  const curId = canvas?.level?.id;
  if (!curId || !lvlId || lvlId === curId) return true;
  return !!canvas?.level?.visibility?.levels?.has?.(lvlId);
}

/** Виден ли конкретный токен на текущем активном этаже сцены (чтобы вспышки, кровь и цифры с других этажей не рисовались поверх). */
function tokenVisibleOnLevel(token) {
  const scene = canvas?.scene;
  if (!token?.document || !canvas?.ready || !scene) return false;
  if (token.document.parent?.id !== scene.id) return false;
  if ((scene.levels?.size ?? 0) <= 1) return true;
  const curId = canvas?.level?.id;
  if (!curId) return true;
  const lvlId = tokenLevelId(token.document);
  if (lvlId) return canSeeLevel(lvlId);
  if (typeof token.document.includedInLevel === "function") {
    try { return !!token.document.includedInLevel(curId); } catch {}
  }
  return true;
}

/** Токен на открытой сцене и видимом этаже по {tokenUuid, actorUuid}; спрятанный — только ведущему. */
function tokenOf(ref) {
  if (!ref || !canvas?.ready || !canvas?.scene) return null;
  const ok = t => {
    if (!t || t.document?.parent?.id !== canvas?.scene?.id) return false;
    if (t.document.hidden && !game.user?.isGM) return false;
    return tokenVisibleOnLevel(t);
  };
  if (ref.tokenUuid) {
    let td = null;
    try { td = fromUuidSync(ref.tokenUuid); } catch { /* ignore */ }
    const token = td?.object ?? null;
    if (ok(token)) return token;
    // Конкретный токен на этой сцене скрыт или на другом этаже — не подменяем другим токеном того же актёра
    if (td?.parent?.id === canvas?.scene?.id) return null;
  }
  if (ref.actorUuid) {
    let a = null;
    try { a = fromUuidSync(ref.actorUuid); } catch { /* ignore */ }
    const list = a?.getActiveTokens?.(true) ?? [];
    const found = list.find(ok);
    if (found) return found;
  }
  return null;
}

const tokenOfActor = actor => (actor ? tokenOf({ tokenUuid: actor.token?.uuid, actorUuid: actor.uuid }) : null);

/** Виден ли этаж события на текущем уровне просмотра клиента (чтобы взрывы/конусы с другого этажа не рисовались поверх крыши). */
function levelVisibleOnCanvas(ref, zone = null) {
  const scene = canvas?.scene;
  if (!canvas?.ready || !scene || (scene.levels?.size ?? 0) <= 1) return true;
  const curId = canvas?.level?.id;
  if (!curId) return true;
  if (zone?.regionId) {
    const reg = scene.regions?.get(zone.regionId);
    if (reg) return docInLevel(reg, curId, scene);
  }
  if (zone?.level) return canSeeLevel(zone.level);
  if (ref?.tokenUuid) {
    try {
      const td = fromUuidSync(ref.tokenUuid);
      if (td?.parent?.id === scene.id) return canSeeLevel(tokenLevelId(td));
    } catch { /* ignore */ }
  }
  if (ref?.actorUuid) {
    try {
      const a = fromUuidSync(ref.actorUuid);
      const tokens = a?.token ? [a.token] : (scene.tokens?.filter(t => t.actorId === a?.id) ?? []);
      if (tokens.length) return tokens.some(td => td?.parent?.id === scene.id && canSeeLevel(tokenLevelId(td)));
    } catch { /* ignore */ }
  }
  return true;
}

/** Эффект: JB2A, если есть, иначе свой. */
function show(kind, jb, own) {
  if (!sceneOn()) return;
  if (jb && playJB2A(kind, jb)) return;
  own?.();
}

/* ---------------------------------------------------------------- Атака */

const GRAPPLE_ATTACKS = new Set(["grapple", "pin", "choke", "throw"]);

function onAttack(f) {
  const a = f.attack;
  const attacker = tokenOf(a.attacker);
  const targets = (a.targets ?? []).map(tokenOf).filter(Boolean);
  const audible = levelVisibleOnCanvas(a.attacker) || targets.length > 0;
  const sfx = (id, opts) => { if (audible) playSound(id, opts); };
  const from = S.pointOf(attacker);
  if (a.roll?.fumble) {
    sfx("fumble", { delay: 250 });
    if (sceneOn() && from) { S.fizzle(from); S.floatText(from, a.fumbleLabel || "Провал", 0xe0937f); }
    return;
  }
  // JB2A: своё оружие — свой замах или выстрел, вид атаки — свой рисунок (weapon-fx.mjs); без целей — только «на себе»
  let jb = false;
  if (sceneOn() && jb2aReady()) {
    const steps = attackSteps(a);
    jb = targets.length ? targets.map(t => playSteps(steps, { from: attacker, to: t })).some(Boolean)
      : playSteps(steps, { from: attacker });
  }
  const w = a.weapon ?? {};
  if (GRAPPLE_ATTACKS.has(a.attackType)) {
    sfx("grapple");
    return;
  }
  if (w.category === "natural") {
    sfx(naturalSound(w.name));
    return;
  }
  if (a.source?.kind === "ram") {
    sfx("swing-heavy");
    return;
  }
  if (a.isRanged) {
    const bolt = a.skill === "crossbow";
    const thrown = a.skill === "athletics";
    sfx(bolt ? "crossbow" : thrown ? "swing" : "bow");
    if (!from || jb) return;
    for (const t of targets) show(bolt ? "bolt" : thrown ? "thrown" : "arrow", { at: attacker, to: t }, () => S.projectile(from, S.pointOf(t)));
    return;
  }
  sfx(a.attackType === "strong" || a.attackType === "charge" ? "swing-heavy" : "swing");
}

/** Звук естественной атаки чудовища по её названию: укус, когти, рёв, пламя, крылья или тяжёлый удар. */
function naturalSound(name = "") {
  const n = String(name).toLowerCase();
  if (/дыхани|огн|плам|угл|пепл/.test(n)) return "igni";
  if (/кислот|яд|рвот|плевок|паутин/.test(n)) return "spell";
  if (/вопль|вой|рёв|рев|рык|крик|визг/.test(n)) return "monster-roar";
  if (/звуков|психическ/.test(n)) return "axii";
  if (/крыл/.test(n)) return "aard";
  if (/укус|клык|челюст|паст|зуб/.test(n)) return "monster-bite";
  if (/когт|лап|царап/.test(n)) return "monster-claw";
  if (/камн|валун|топот|землетряс|в землю|землекруш|таран|разбег|хвост|щупал/.test(n)) return "swing-heavy";
  return "swing";
}

/* ---------------------------------------------------------------- Защита: попал или нет */

// Последнее попадание по актёру: чтобы списание ПЗ сразу вслед за ударом не дублировало звук урона
const lastHitAt = new Map();

function hitSoundOf(d) {
  if (d.critLevel) return "hit-crit";
  const w = d.attack?.weapon ?? {};
  const types = w.damageTypes ?? [];
  if (w.unarmed || (types.length && types.every(t => t === "bludgeoning"))) return "damage-bashing";
  return "hit";
}

function onDefense(d) {
  const at = tokenOf(d.defender);
  const attacker = tokenOf(d.attack?.attacker);
  const audible = levelVisibleOnCanvas(d.defender) || levelVisibleOnCanvas(d.attack?.attacker);
  const sfx = (id, opts) => { if (audible) playSound(id, opts); };
  const to = S.pointOf(at);
  const from = S.pointOf(attacker);
  const spell = d.attack?.spell;
  if (d.roll?.fumble && !d.hit) sfx("fumble", { delay: 200 });
  if (d.hit) {
    const crit = !!d.critLevel;
    const hitSound = hitSoundOf(d);
    if (d.defender?.actorUuid) lastHitAt.set(d.defender.actorUuid, performance.now());
    if (spell) {
      const color = ELEMENT_COLORS[spell.element] ?? ELEMENT_COLORS.mixed;
      if (!d.attack.noDamage) sfx(hitSound, { volume: 0.85 });
      if (at) show("arcaneBurst", { at, scaleToObject: 1.4 }, () => S.impact(to, { color, scale: crit ? 1.4 : 1 }));
    } else if (at && sceneOn() && jb2aReady() && playSteps(hitSteps(d), { from: attacker, to: at })) {
      // JB2A: удар по типу урона (кровь, укол, дробящий), у чудовищ — когти, укус, удар
      sfx(hitSound);
    } else if (d.attack?.isRanged) {
      sfx(hitSound);
      if (at) show("impact", { at, scaleToObject: 1.3 }, () => S.impact(to, { scale: crit ? 1.4 : 1 }));
    } else {
      sfx(hitSound);
      const heavy = d.attack?.attackType === "strong" || d.attack?.attackType === "charge";
      // Чем ударили: кулак, когти, укус — свои анимации JB2A; клинок и прочее — след удара
      const w = d.attack?.weapon ?? {};
      const name = String(w.name ?? "").toLowerCase();
      const kind = w.unarmed ? "unarmed" : w.category === "natural" ? (name.includes("укус") || name.includes("клык") ? "bite" : "claws")
        : heavy || crit ? "slashHeavy" : "slash";
      if (at) {
        show(kind, { at, rotateTowards: attacker ?? undefined, scaleToObject: kind === "slash" || kind === "slashHeavy" ? 1.6 : 1.2 },
          () => S.slash(to, from, { heavy: heavy || crit }));
      }
    }
    if (crit && sceneOn() && to) S.floatText(to, d.critLabel || "Критическое!", 0xff9a7a);
    // Следы боя на полу: гарь от огня, иней от холода/Аарда, кровь при крите
    if (sceneOn() && to && levelVisibleOnCanvas(d.defender)) {
      if (spell) {
        const sLabel = `${d.attack?.label ?? ""} ${spell.element ?? ""}`;
        if (spell.element === "fire" || FIRE_RE.test(sLabel)) S.addGroundMark(to.x, to.y, "scorch", { scale: crit ? 1.15 : 0.85 });
        else if (COLD_RE.test(sLabel)) S.addGroundMark(to.x, to.y, "frost", { scale: crit ? 1.15 : 0.85 });
      } else if (crit) {
        const angle = from ? Math.atan2(to.y - from.y, to.x - from.x) : undefined;
        S.addGroundMark(to.x, to.y, "blood", { scale: 1.05, angle });
      }
    }
    return;
  }
  const kind = d.defense;
  if (kind === "block" || kind === "parry" || kind === "brawlBlock") {
    sfx(kind === "parry" ? "parry" : "block");
    if (at && !(sceneOn() && jb2aReady() && playSteps(blockSteps(kind), { from: attacker, to: at }))) {
      show("sparks", { at, scaleToObject: 1 }, () => S.sparks(to, from));
    }
    if (sceneOn() && to) S.floatText(to, kind === "parry" ? "Парирование" : "Блок", 0xe8c97a);
    return;
  }
  sfx("miss");
  if (sceneOn() && to) {
    S.whoosh(to, from);
    S.floatText(to, kind === "dodge" ? "Уклонение" : "Промах", 0xdcecff);
  }
}

/* ---------------------------------------------------------------- Магия */

/** Знак по названию; прочее — по стихии. */
function signOf(label = "") {
  const n = label.toLowerCase();
  if (n.includes("аард")) return "aard";
  if (n.includes("игни")) return "igni";
  if (n.includes("квен")) return "quen";
  if (n.includes("акси")) return "axii";
  if (n.includes("ирден")) return "yrden";
  return null;
}

async function onCast(f) {
  const a = f.attack;
  const caster = tokenOf(a.attacker);
  const from = S.pointOf(caster);
  if (!f.cast?.works) {
    if (levelVisibleOnCanvas(a.attacker)) playSound("ui-fail");
    if (sceneOn() && from) S.fizzle(from, 0x9a8ac0);
    return;
  }
  const targets = (a.targets ?? []).map(tokenOf).filter(Boolean);
  const target = targets[0] ?? null;
  const zone = a.config?.zone ?? null;
  const levelVisible = levelVisibleOnCanvas(a.attacker, zone);
  const showHere = (kind, jb, own) => { if (levelVisible) show(kind, jb, own); };
  const sfx = id => { if (levelVisible) playSound(id); };
  const s = canvas?.grid?.size ?? 100;
  // Направление конуса: зона, иначе первая цель, иначе взгляд токена
  const origin = zone ? { x: zone.x, y: zone.y } : from;
  let dir = 0;
  const targetPt = target ? S.pointOf(target) : null;
  if (zone?.type === "cone") dir = Math.toRadians(zone.rotation ?? 0);
  else if (targetPt && from) dir = Math.atan2(targetPt.y - from.y, targetPt.x - from.x);
  else if (caster) dir = Math.toRadians((caster.document.rotation ?? 0) + 90);
  const length = zone ? (zone.radius ?? 4 * s) / s : 4;
  const width = zone?.type === "cone" ? Math.toRadians(zone.angle ?? 53) : 0.9;
  const sign = signOf(a.label);
  const spellKind = a.spell?.kind;
  const element = a.spell?.element;
  const color = ELEMENT_COLORS[element] ?? ELEMENT_COLORS.mixed;
  const toward = target ?? (origin ? { x: origin.x + Math.cos(dir) * length * s, y: origin.y + Math.sin(dir) * length * s } : null);
  const castSound = sign
    ?? (spellKind === "hex" ? "hex" : spellKind === "ritual" ? "ritual"
      : element === "fire" ? "igni" : element === "air" ? "aard" : "spell");

  const markKind = sign === "igni" || element === "fire" || FIRE_RE.test(a.label ?? "")
    ? "scorch"
    : (sign === "aard" || COLD_RE.test(a.label ?? "") ? "frost" : null);
  const placeCastMarks = () => {
    if (!markKind || !sceneOn() || !levelVisible) return;
    if (zone?.type === "cone" && origin) {
      const dist = Math.min(length * 0.55, 2.5) * s;
      S.addGroundMark(origin.x + Math.cos(dir) * dist, origin.y + Math.sin(dir) * dist, markKind, { scale: Math.min(1.5, 0.85 + length * 0.12), angle: dir });
    } else if (zone && Number.isFinite(zone.x) && Number.isFinite(zone.y)) {
      S.addGroundMark(zone.x, zone.y, markKind, { scale: Math.min(1.6, Math.max(0.8, length * 0.75)) });
    } else if (targets.length) {
      for (const t of targets.slice(0, 4)) {
        const p = S.pointOf(t);
        if (p) S.addGroundMark(p.x, p.y, markKind, { scale: 0.9 });
      }
    }
  };

  // Своя анимация JB2A под это заклинание (spell-fx.mjs), если модули стоят; иначе — свои эффекты ниже
  const recipe = sceneOn() && levelVisible ? (await loadSpellFx()).spellFxFor(a.label) : null;
  if (sceneOn() && recipe && playSpellFx(recipe, { caster, targets, zone, origin, dir, length })) {
    const resolved = spellKind === "hex" ? "hex"
      : spellKind === "ritual" ? "ritual"
        : (recipe.sound ?? castSound);
    sfx(resolved);
    placeCastMarks();
    return;
  }

  switch (sign) {
    case "aard":
      sfx("aard");
      showHere("aard", { at: caster ?? origin, to: toward }, () => S.aard(origin, dir, length, width));
      placeCastMarks();
      return;
    case "igni":
      sfx("igni");
      showHere("igni", { at: caster ?? origin, to: toward }, () => S.igni(origin, dir, length, width));
      placeCastMarks();
      return;
    case "quen":
      sfx("quen");
      showHere("quen", { at: caster, scaleToObject: 1.8 }, () => S.quen(from));
      return;
    case "axii":
      sfx("axii");
      for (const t of targets.length ? targets : [caster]) showHere("axii", { at: t, scaleToObject: 1.5 }, () => S.axii(S.pointOf(t)));
      return;
    case "yrden": {
      sfx("yrden");
      const center = zone && zone.type !== "cone" ? { x: zone.x, y: zone.y } : from;
      showHere("yrden", { at: center, size: Math.max(2, length * 2) }, () => S.yrden(center, zone ? length : 1.3));
      return;
    }
  }
  sfx(castSound);
  if (spellKind === "ritual") {
    const center = zone && zone.type !== "cone" ? { x: zone.x, y: zone.y } : from;
    showHere("yrden", { at: center, size: Math.max(2, length * 2) }, () => S.yrden(center, zone ? length : 1.5));
    return;
  }
  if (zone?.type === "cone") {
    if (element === "fire") showHere("igni", { at: caster ?? origin, to: toward }, () => S.igni(origin, dir, length, width));
    else showHere("aard", { at: caster ?? origin, to: toward }, () => S.aard(origin, dir, length, width));
    placeCastMarks();
    return;
  }
  if (zone) {
    showHere("explosion", { at: { x: zone.x, y: zone.y }, size: length * 2 }, () => S.explosion({ x: zone.x, y: zone.y }, length, color));
    placeCastMarks();
    return;
  }
  if (!targets.length) {
    showHere("arcaneBurst", { at: caster, scaleToObject: 1.6 }, () => S.arcane(from, null, color));
    return;
  }
  for (const t of targets) {
    showHere(element === "fire" ? "fire" : "arcane", { at: caster, to: t }, () => S.arcane(from, S.pointOf(t), color));
  }
  placeCastMarks();
}

/* ---------------------------------------------------------------- Алхимия */

function onAlchemy(al) {
  const fx = al.fx;
  if (!fx) return;
  const actor = fromUuidSync(al.actorUuid);
  const token = tokenOfActor(actor);
  const at = S.pointOf(token);
  switch (fx.kind) {
    case "drink":
    case "apply": {
      if (levelVisibleOnCanvas({ actorUuid: al.actorUuid })) playSound(fx.kind === "drink" ? "drink" : "oil");
      const color = POTION_COLORS[fx.color] ?? (fx.kind === "apply" ? 0xe8c97a : 0x8fd27a);
      if (token) show("drink", { at: token, scaleToObject: 1.4 }, () => S.drink(at, color));
      return;
    }
    case "oil":
      if (levelVisibleOnCanvas({ actorUuid: al.actorUuid })) playSound("oil");
      if (token) show("glint", { at: token, scaleToObject: 1.2 }, () => S.glint(at));
      return;
    case "bomb": {
      const z = fx.zone;
      const center = z ? { x: z.x, y: z.y } : at;
      const s = canvas?.grid?.size ?? 100;
      const radius = z?.radius ? z.radius / s : 1;
      const color = ELEMENT_COLORS[fx.element] ?? 0xff8a3a;
      if (!levelVisibleOnCanvas({ actorUuid: al.actorUuid }, z)) return;
      playSound("bomb", { delay: 150 });
      if (at && center && sceneOn()) S.projectile(at, center, { color: 0xc9bdf0 });
      const bombMark = fx.element === "fire" || FIRE_RE.test(al.name ?? "")
        ? "scorch"
        : (fx.element === "water" || COLD_RE.test(al.name ?? "") ? "frost" : null);
      scheduleFx(() => {
        if (!sceneOn() || !levelVisibleOnCanvas({ actorUuid: al.actorUuid }, z)) return;
        show("explosion", { at: center, size: radius * 2 }, () => S.explosion(center, radius, color));
        if (bombMark && center) {
          S.addGroundMark(center.x, center.y, bombMark, { scale: Math.min(1.8, Math.max(0.85, radius * 0.85)) });
        }
      }, 260);
    }
  }
}

/* ---------------------------------------------------------------- Карточки */

let fxReady = false;

function onChatMessage(message) {
  if (!fxReady || !message.visible) return;
  const f = message.flags?.vedmak;
  if (!f) return;
  // Старые сообщения при загрузке чата сюда не попадают — только что созданные
  if (Date.now() - (message.timestamp ?? 0) > 15000) return;
  try {
    if (f.cast) {
      Promise.resolve(onCast(f)).catch(err => console.warn("vedmak | эффект заклинания", err));
      return;
    }
    if (f.attack) return onAttack(f);
    if (f.defense) return onDefense(f.defense);
    if (f.alchemy) return onAlchemy(f.alchemy);
    if (f.save) return playSound(f.save.success ? "ui-success" : "ui-fail", { delay: 550 });
    // Итог проверки (как в VtM20e): после стука костей, у всех, кому виден результат
    if (f.check && message.isContentVisible) {
      const c = f.check;
      if (c.fumble) playSound("ui-fumble", { delay: 650 });
      else if (c.crit) playSound("ui-crit", { delay: 650 });
      else if (c.success === true) playSound("ui-success", { delay: 650 });
      else if (c.success === false) playSound("ui-fail", { delay: 650 });
    }
  } catch (err) {
    console.warn("vedmak | эффект карточки", err);
  }
}

/* ---------------------------------------------------------------- ПЗ, Удача, Кровь, смерть, ход */

// Значение до изменения уходит в опциях запроса — их получают все клиенты; запасной путь — свой кеш
const lastHp = new Map();

function onPreUpdateActor(actor, changes, options) {
  const hp = foundry.utils.getProperty(changes, "system.hp.value");
  if (hp !== undefined) options.vedmakHpBefore = actor.system.hp?.value;
  const luck = foundry.utils.getProperty(changes, "system.luck.value");
  if (luck !== undefined) options.vedmakLuckBefore = actor.system.luck?.value;
  const blood = foundry.utils.getProperty(changes, "system.blood.value");
  if (blood !== undefined) options.vedmakBloodBefore = actor.system.blood?.value;
  const beast = foundry.utils.getProperty(changes, "system.beast.value");
  if (beast !== undefined) options.vedmakBeastBefore = actor.system.beast?.value;
  const focusLost = foundry.utils.getProperty(changes, "system.focus.lost");
  if (focusLost !== undefined) options.vedmakFocusLostBefore = actor.system.focus?.lost;
  const adren = foundry.utils.getProperty(changes, "system.adrenaline.value");
  if (adren !== undefined) options.vedmakAdrenBefore = actor.system.adrenaline?.value;
  const adrenTemp = foundry.utils.getProperty(changes, "system.adrenaline.tempHp");
  if (adrenTemp !== undefined) options.vedmakAdrenTempBefore = actor.system.adrenaline?.tempHp;
}

function onUpdateActor(actor, changes, options, userId) {
  const hp = foundry.utils.getProperty(changes, "system.hp.value");
  if (hp !== undefined) {
    const before = options.vedmakHpBefore ?? lastHp.get(actor.uuid);
    lastHp.set(actor.uuid, hp);
    if (typeof before === "number" && hp < before) {
      const lost = before - hp;
      const maxHp = Math.max(10, actor.system.hp?.max ?? 30);
      const token = tokenOfActor(actor);
      if (token && sceneOn()) {
        const scale = Math.min(1.8, 0.7 + lost / maxHp);
        const pt = S.pointOf(token);
        show("blood", { at: token, scaleToObject: 1.2 }, () => S.blood(pt, null, { scale }));
        if (pt && (lost >= maxHp * 0.25 || hp <= 0)) {
          S.addGroundMark(pt.x, pt.y, "blood", { scale: Math.min(1.4, 0.75 + lost / maxHp) });
        }
      }
      // Ручной урон / кровотечение / правка ПЗ (если не было звука попадания в бою за последние 800 мс)
      const recentHit = performance.now() - (lastHitAt.get(actor.uuid) ?? 0) < 800;
      if (fxReady && !recentHit && (userId === game.user.id || token)) {
        playSound(hp < 0 || lost >= maxHp * 0.4 ? "damage-aggravated" : "damage-bashing");
      }
    } else if (fxReady && typeof before === "number" && hp > before && (userId === game.user.id || actor.isOwner)) {
      playSound("heal");
    }
  }
  if (!fxReady) return;
  const luck = foundry.utils.getProperty(changes, "system.luck.value");
  if (luck !== undefined && actor.isOwner && typeof options.vedmakLuckBefore === "number" && luck < options.vedmakLuckBefore) {
    playSound("will");
  }
  const focusLost = foundry.utils.getProperty(changes, "system.focus.lost");
  if (focusLost !== undefined && actor.isOwner && typeof options.vedmakFocusLostBefore === "number" && focusLost > options.vedmakFocusLostBefore) {
    playSound("will");
  }
  const blood = foundry.utils.getProperty(changes, "system.blood.value");
  if (blood !== undefined && actor.isOwner && typeof options.vedmakBloodBefore === "number" && blood < options.vedmakBloodBefore) {
    playSound("blood");
  }
  const beast = foundry.utils.getProperty(changes, "system.beast.value");
  if (beast !== undefined && actor.isOwner && typeof options.vedmakBeastBefore === "number" && beast > options.vedmakBeastBefore) {
    playSound("fury");
  }
  const adren = foundry.utils.getProperty(changes, "system.adrenaline.value");
  if (adren !== undefined && typeof options.vedmakAdrenBefore === "number" && adren > options.vedmakAdrenBefore) {
    const gain = adren - options.vedmakAdrenBefore;
    const token = tokenOfActor(actor);
    if (actor.isOwner || token) playSound("will");
    if (token && sceneOn()) S.floatText(S.pointOf(token), `+${gain} Адреналин`, 0xf2965c);
  }
  const adrenTemp = foundry.utils.getProperty(changes, "system.adrenaline.tempHp");
  if (adrenTemp !== undefined && typeof options.vedmakAdrenTempBefore === "number" && adrenTemp > options.vedmakAdrenTempBefore) {
    const token = tokenOfActor(actor);
    if (token && sceneOn()) S.floatText(S.pointOf(token), `+${adrenTemp - options.vedmakAdrenTempBefore} врем. ПЗ`, 0xf0c76e);
  }
}

// «При смерти» приходит пачкой эффектов (состояние и его спутники) — один раз на персонажа за 3 с
const lastDeath = new Map();

function onCreateEffect(effect, _options, userId) {
  if (!fxReady) return;
  const actor = effect.parent;
  if (actor?.documentName !== "Actor") return;
  // Истинная форма высшего вампира или медвежья форма берсерка — стук сердца
  if (userId === game.user.id && (effect.flags?.vedmak?.trueForm || effect.flags?.vedmak?.bearForm)) {
    playSound("fury");
    return;
  }
  const isDead = !!effect.statuses?.has?.("dead");
  const isDying = !!effect.statuses?.has?.("dying");
  if (!isDead && !isDying) return;
  const now = Date.now();
  if (now - (lastDeath.get(actor.uuid) ?? 0) < 3000) return;
  lastDeath.set(actor.uuid, now);
  const token = tokenOfActor(actor);
  if (!token && !actor.isOwner) return;
  playSound(isDead ? "death" : "fury");
  if (token) {
    const pt = S.pointOf(token);
    show("death", { at: token, scaleToObject: 1.6 }, () => S.death(pt));
    if (isDead && pt && sceneOn()) S.addGroundMark(pt.x, pt.y, "blood", { scale: 1.25 });
  }
}

function onUpdateCombat(combat, changes) {
  if (!fxReady) return;
  if (!("turn" in changes) && !("round" in changes)) return;
  const c = combat.combatant;
  // Колокол «твой ход» — игроку, чей персонаж ходит (ведущему он звенел бы на каждом ходу чудовищ)
  if (c?.actor?.isOwner && !game.user.isGM) playSound("ui-turn");
}

function onUpdateItem(item, changes, _options, userId) {
  if (!fxReady || userId !== game.user.id) return;
  if (item.parent?.documentName !== "Actor") return;
  if (foundry.utils.getProperty(changes, "system.equipped") !== true) return;
  if (item.type === "weapon") playSound("equip-weapon");
  else if (item.type === "armor") playSound("equip-armor");
}

/* ---------------------------------------------------------------- Интерфейс */

/** Все кнопки и действия системы (листы, окна, HUD, карточки чата) — как в VtM20e. */
const CLICKABLE = [
  ".application.vedmak [data-action]:not([data-action='week'])",
  ".application.vedmak button:not([data-action='week'])",
  ".vedmak-dialog button", ".vedmak-dialog [data-action]",
  ".vedmak-hud button", ".vedmak-hud [data-action]",
  ".vedmak-card button", ".vedmak-card [data-action]",
  ".application.vedmak .rs-seg label", ".application.vedmak select.rs-pick"
].join(", ");

let fxUiEnabled = true;

function onClick(event) {
  if (!fxReady || !fxUiEnabled || event.button !== 0) return;
  const t = event.target;
  if (!(t instanceof Element) || t.tagName === "CANVAS") return;
  // Щелчок по подписи налога щёлкает и по её радиокнопке — второй щелчок без звука
  if (t.matches(".rs-seg input")) return;
  if (t.closest(CLICKABLE)) playSound("ui-click");
}

/** Класс на body: анимации интерфейса выключены (настройка или «меньше движения» в системе). */
function applyUiMotion() {
  fxUiEnabled = !!setting("fxUi", true);
  const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  document.body.classList.toggle("vd-no-anim", !fxUiEnabled || !!reduce);
}

/** Новая карточка — въезжает, кольцо медальона прокручивается. Только у только что созданных. */
function onRenderMessage(message, html) {
  if (!fxUiEnabled || !message.flags?.vedmak) return;
  if (Date.now() - (message.timestamp ?? 0) > 4000) return;
  const el = html instanceof HTMLElement ? html : html?.[0];
  if (!el) return;
  el.classList.add("vd-new");
  // Блик крита кончается на 1,6 с — класс снимается чуть позже
  setTimeout(() => el.classList.remove("vd-new"), 1900);
}

/* ---------------------------------------------------------------- Регистрация */

export function registerFxSettings() {
  game.settings.register(SYSTEM_ID, "fxSound", {
    scope: "client", config: true,
    name: "Звуки", hint: "Удары, лечение, итоги бросков, щелчки, Удача, знаки, зелья и колокол «твой ход» в эхе каменного свода.",
    type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "fxVolume", {
    scope: "client", config: true,
    name: "Громкость звуков", hint: "Доля громкости звуков системы (умножается на громкость интерфейса Foundry). Тот же ползунок — строкой «Ведьмак» на вкладке «Звуки» боковой панели и за динамиком в худе.",
    type: Number, default: 0.7, range: { min: 0, max: 1, step: 0.05 },
    onChange: v => { syncVolumeControls(Number(v)); if (fxReady) playSound("ui-click"); }
  });
  game.settings.register(SYSTEM_ID, "fxScene", {
    scope: "client", config: true,
    name: "Анимации на сцене", hint: "Взмахи, стрелы, искры блока, кровь, знаки, взрывы бомб. Видит каждый у себя.",
    type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "fxJB2A", {
    scope: "client", config: true,
    name: "Анимации JB2A", hint: "Если включены модули Sequencer и JB2A — брать их анимации; чего у них нет, рисуется своим.",
    type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "fxUi", {
    scope: "client", config: true,
    name: "Оживший интерфейс", hint: "Щелчки кнопок, звуки итога проверки, въезд карточек чата и прокрутка медальона.",
    type: Boolean, default: true, onChange: applyUiMotion
  });
  fxUiEnabled = !!setting("fxUi", true);
}

export function registerFx() {
  registerVolumeControls();
  registerZoneLook();
  registerWinFade();
  Hooks.on("createChatMessage", onChatMessage);
  Hooks.on("preUpdateActor", onPreUpdateActor);
  Hooks.on("updateActor", onUpdateActor);
  Hooks.on("createActiveEffect", onCreateEffect);
  Hooks.on("updateCombat", onUpdateCombat);
  Hooks.on("updateItem", onUpdateItem);
  Hooks.on("renderChatMessageHTML", onRenderMessage);
  // Видео боя JB2A подгружаются к первому бою, а не при входе в мир (10.10): в сессии без боя они не нужны, а при входе
  // мешали загрузке сцены. База JB2A в Sequencer появляется к его собственному событию готовности
  let fxPreloaded = false;
  const preloadForCombat = () => { if (!fxPreloaded) fxPreloaded = preloadCombatFx(); };
  Hooks.once("sequencerReady", () => { if (game.combats?.some(c => c.started || c.combatants.size)) preloadForCombat(); });
  Hooks.on("createCombatant", preloadForCombat);
  Hooks.on("combatStart", preloadForCombat);
  Hooks.once("ready", () => {
    applyUiMotion();
    document.addEventListener("click", onClick, true);
    for (const actor of game.actors) if (actor.system?.hp) lastHp.set(actor.uuid, actor.system.hp.value);
    // Аудит R3 (PERF-3): кэши по UUID не копятся — чистим при удалении актёров и жетонов и при смене сцены
    const forget = uuid => { lastHp.delete(uuid); lastHitAt.delete(uuid); lastDeath.delete(uuid); };
    Hooks.on("deleteActor", actor => forget(actor.uuid));
    Hooks.on("deleteToken", token => { if (token.actor && !token.actorLink) forget(token.actor.uuid); });
    Hooks.on("canvasTearDown", () => {
      clearPendingFx();
      for (const map of [lastHp, lastHitAt, lastDeath]) for (const k of map.keys()) if (k.startsWith("Scene.")) map.delete(k);
    });
    setTimeout(() => { fxReady = true; preloadSounds(); }, 2500);
    if (game.user.isGM && setting("fxJB2A", true) && game.modules.get("sequencer")?.active && !jb2aReady()) {
      console.info("vedmak | Sequencer включён, но JB2A нет — анимации системы рисуются своими.");
    }
  });
}
