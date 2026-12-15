// Свойства чудовищ, записанные в книгах способностями (PLAN 5): регенерация, бесплотность, полёт.
// Числа берутся из текста способности («восстанавливает 5 ПЗ за раунд», «сбить, нанеся более 10 урона одной атакой»),
// поэтому работают и у бестиария BS & Tobi, и у существ из книг, и у существ, которых ведущий завёл сам.

import { plainText } from "../util.mjs";
import { rollFormula, proxyMessageMode } from "./common.mjs";
import { getCombatHook } from "./combat-hooks.mjs";
import { levelBaseElevation, tokenElevation, tokenHeightAboveFloor, tokenLevelId, hasFloorUnderToken, findLowerLevelForToken } from "../core/levels.mjs";
// Обратные вызовы manual.mjs и damage.mjs регистрируются через combat-hooks.mjs (без циклов импорта)

const SYS = "vedmak";

/** Условная регенерация («находясь под водой») автоматически не идёт — только напоминание. */
const CONDITIONAL = /находясь|только|если|пока|в воде|под водой|в болот|ночью|днём|при свете/i;

/** «5 ПЗ», «20 пунктов полученного урона», «10 пунктов здоровья». */
const HEAL_AMOUNT = /(\d+)\s*(?:пз|пункт[а-яё]*\s+(?:полученного\s+)?(?:урона|здоровья))/i;

/** Статус временной бесплотности: «Ускользание» призрака, дымная форма Скрытого, хим во тьме — ставит ведущий. */
export const INCORPOREAL = "incorporeal";

/** Статус «В полёте» — кого из летающих сбивают урон и дезориентация. */
export const FLYING = "flying";

/** Состояния, от которых летящий падает: дезориентация (способность «Полёт»), сбит с ног («Сметающий Аард»), без сознания. */
const FALL_STATUSES = ["disoriented", "prone", "unconscious"];

const CACHE = new WeakMap();

/** Предложение текста, в котором нашлось совпадение, — условие ищется только в нём. */
function sentenceOf(text, re) {
  return text.split(/(?<=[.!?])\s+/).find(s => re.test(s)) ?? "";
}

/**
 * Свойства чудовища из его способностей (с запоминанием до правки списка способностей).
 * Регенерация — из «Регенерации» и из «Бессмертия» высших вампиров и рыцарей смерти (берётся бóльшая).
 * Порог полёта: число — сбивает урон больше него, 0 — любой урон (птицы), null — урон не сбивает (Наблюдатель).
 * @param {Actor} actor
 * @returns {{regen: {amount: number, conditional: boolean, crits: boolean, text: string}|null, incorporeal: boolean,
 *   flight: {threshold: number|null, dc: number, text: string}|null, invisibility: "superior"|"basic"|null,
 *   crushing: {fists: boolean, noBlock: boolean}|null}}
 */
export function monsterTraits(actor) {
  const list = actor?.type === "monster" ? actor.system.abilities : null;
  if (!list) return { regen: null, incorporeal: false, flight: null, invisibility: null, crushing: null };
  let out = CACHE.get(list);
  if (out) return out;
  out = { regen: null, incorporeal: false, flight: null, invisibility: null, crushing: null };
  for (const a of list) {
    const name = String(a.name ?? "").trim().toLowerCase();
    const text = plainText(a.description);
    // «Бессмертный» высшего демона — про возвращение после смерти, не про лечение: нужен глагол исцеления
    const immortal = name.startsWith("бессмерт") && /исцел|восстанавл|регенер/i.test(text);
    if (name.startsWith("регенерац") || immortal) {
      const m = text.match(HEAL_AMOUNT) ?? (immortal ? null : text.match(/(\d+)/));
      const regen = {
        amount: m ? Number(m[1]) : 0,
        // У «Бессмертия» без числа («исцеляет ПЗ») — только напоминание
        conditional: !m || CONDITIONAL.test(sentenceOf(text, m ? new RegExp(m[0]) : /./)),
        crits: immortal, text
      };
      const better = !out.regen || (out.regen.conditional && !regen.conditional)
        || (regen.conditional === out.regen.conditional && regen.amount > out.regen.amount);
      if (better) out.regen = { ...regen, crits: regen.crits || !!out.regen?.crits };
      else if (immortal) out.regen.crits = true;
    }
    if (name.startsWith("бесплотн")) out.incorporeal = true;
    // «Превосходная невидимость» (брукса, высший вампир) — как «Покров»; «Невидимость», «Постоянная невидимость»
    // (катакан, носферат, амарок) — обычная. «Невидимость для магии» — другое (медальон не чует)
    const inv = name.match(/^(превосходная |постоянная )?невидимость$/);
    if (inv && out.invisibility !== "superior") out.invisibility = inv[1]?.startsWith("превосход") ? "superior" : "basic";
    // «Сокрушающая сила» (голем, тролли, древни; стр. 299, 305): удары нельзя парировать, двойной разрушающий урон
    // оружию, щиту и броне. «Ударами кулаков» — только кулаками; у сильвана в тексте «блокировать» вместо «парировать»
    if (!out.crushing && /^сокруш/.test(name)) {
      out.crushing = { fists: /кулак/i.test(text), noBlock: /блокиров/i.test(text) && !/парир/i.test(text) };
    }
    if (!out.flight && /^пол[её]т/.test(name)) {
      // «более 10 урона одной атакой», «более 5 пунктов урона» — порог; «нанеся ей урон» — любой урон;
      // ни того ни другого («только дезориентировав или заставив потерять сознание») — урон не сбивает
      const m = text.match(/более\s+(\d+)\s+(?:пункт[а-яё]*\s+)?урона/i);
      const threshold = m ? Number(m[1]) : (/нанеся[^.]*урон/i.test(text) ? 0 : null);
      const dc = Number(text.match(/СЛ\s*(\d+)/i)?.[1]) || 16;
      out.flight = { threshold, dc, text };
    }
  }
  CACHE.set(list, out);
  return out;
}

/**
 * «Сокрушающая сила» этой атаки: ближний удар чудовища с такой способностью (если она про кулаки — только удар
 * кулаками, у безоружного без имени оружия — тоже). null — обычная атака.
 * @param {Actor} actor
 * @param {{isRanged?: boolean, label?: string, item?: Item}} src
 * @returns {{noParry: boolean, noBlock: boolean}|null}
 */
export function crushingAttack(actor, src) {
  const c = monsterTraits(actor).crushing;
  if (!c || src?.isRanged) return null;
  const name = String(src?.item?.name ?? src?.label ?? "");
  if (c.fists && name && !/кулак|^удар$/i.test(name)) return null;
  return { noParry: !c.noBlock, noBlock: c.noBlock };
}

/** Стоит в круге Ирдена или облаке лунной пыли: эффект ауры зоны с `reveals` (magic/zone-effects.mjs). */
export const isRevealed = actor => (actor?.effects ?? []).some(e => e.active && e.flags?.[SYS]?.reveals);

/** Временно материализован «Отваром из кающегося» (до начала следующего хода существа). */
export const isPenitentMaterialized = actor => (actor?.effects ?? []).some(e => e.active && e.flags?.[SYS]?.penitentMaterialized);

/** Бесплотен сейчас: всегда (полуденница) или статусом (ускользание), если Ирден, лунная пыль или Отвар из кающегося не проявили. */
export function isIncorporeal(actor) {
  if (!actor) return false;
  const always = actor.type === "monster" && monsterTraits(actor).incorporeal;
  return (always || actor.statuses?.has(INCORPOREAL)) && !isRevealed(actor) && !isPenitentMaterialized(actor);
}

/**
 * Невидимость чудовища сейчас: статус «Невидимость» у существа с такой способностью. Ирден и лунная пыль
 * проявляют: превосходная — лишь частично, обычная — полностью.
 * @returns {{kind: "superior"|"basic", revealed: boolean}|null}
 */
export function monsterInvisibility(actor) {
  if (actor?.type !== "monster" || !actor.statuses?.has("invisible")) return null;
  const kind = monsterTraits(actor).invisibility;
  return kind ? { kind, revealed: isRevealed(actor) } : null;
}

/**
 * Поправки к броскам невидимого чудовища: превосходная — +5 к атаке и защите, +10 к Скрытности (проявлена или
 * замечена — +3 и +5); обычная — +5 к атаке и +10 к Скрытности, проявленная — ничего.
 * @param {Actor} actor
 * @param {"attack"|"defense"|"skill"} kind
 * @param {string} [skill]
 */
export function invisibilityParts(actor, kind, skill) {
  const inv = monsterInvisibility(actor);
  if (!inv || (inv.kind === "basic" && inv.revealed)) return [];
  const partial = inv.kind === "superior" && inv.revealed;
  const label = inv.kind === "superior" ? (partial ? "Превосходная невидимость: частично видим" : "Превосходная невидимость") : "Невидимость";
  const value = kind === "attack" ? (partial ? 3 : 5)
    : kind === "defense" ? (inv.kind === "superior" ? (partial ? 3 : 5) : 0)
    : skill === "stealth" ? (partial ? 5 : 10) : 0;
  return value ? [{ label, value }] : [];
}

/** Против обычной невидимости даже заметившему: −3 к атаке по существу и к защите от его атак. */
export function invisibleOpponentPart(opponent) {
  const inv = monsterInvisibility(opponent);
  return inv?.kind === "basic" && !inv.revealed ? [{ label: `${opponent.name}: невидим`, value: -3 }] : [];
}

/** Обычная невидимость спадает, когда существо атакует; превосходная — когда по нему попали. */
export async function dropInvisibility(actor, reason) {
  const inv = monsterInvisibility(actor);
  if (!inv || (reason === "attack" ? inv.kind !== "basic" : inv.kind !== "superior")) return [];
  await actor.toggleStatusEffect("invisible", { active: false });
  return [reason === "attack" ? `${actor.name} атакует и становится видимым.` : `По ${actor.name} попали — невидимость спала.`];
}

/** Лунная пыль не даёт регенерировать (котолак, чёрт, териантроп…): аура облака или эффект с флагом noRegen. */
export const regenBlocked = actor => (actor?.effects ?? []).some(e => e.active
  && (e.flags?.[SYS]?.noRegen || (e.flags?.[SYS]?.zoneAura && /лунн/i.test(e.name))));

/**
 * Регенерация в начале хода чудовища: ПЗ до максимума, пока жив. Возвращает строки для карточки хода.
 * @param {Actor} actor
 */
export async function regenStartOfTurn(actor) {
  const regen = monsterTraits(actor).regen;
  if (!regen || actor.statuses.has("dead")) return [];
  if (regen.conditional) return [`Регенерация (по условию — проверьте): ${regen.text}`];
  if (regenBlocked(actor)) return ["Регенерация: не действует — лунная пыль."];
  const hp = actor.system.hp;
  if (hp.value >= hp.max) return [];
  const heal = Math.min(regen.amount, hp.max - hp.value);
  const nextHp = hp.value + heal;
  const maxHp = hp.max;
  await actor.update({ "system.hp.value": nextHp });
  return [`Регенерация: +${heal} ПЗ (${nextHp}/${maxHp}).`];
}

/** Высота токена над полом своего этажа (учитывает elevation.base в v14). */
const heightOf = t => tokenHeightAboveFloor(t);

/** Найти токены актора для сбивания в полёте (работает и когда activeGM смотрит другую сцену). */
function resolveFlightTokens(target, token = null) {
  if (token?.documentName === "Token") return [token];
  if (token?.document?.documentName === "Token") return [token.document];
  if (target?.isToken && target.token) return [target.token];
  const active = target?.getActiveTokens?.(false, true) ?? [];
  if (active.length) return active;
  if (typeof target?.getDependentTokens === "function") {
    const dep = target.getDependentTokens({ concreteOnly: true });
    if (dep.length) {
      const elevated = dep.filter(t => heightOf(t) > 0);
      return elevated.length ? elevated : dep;
    }
  }
  return [];
}

/**
 * После урона: летящее существо сбито, если урон одной атакой больше порога из способности «Полёт»
 * (у птиц — любой) либо если оно дезориентировано или без сознания. Токен опускается на землю.
 * Возвращает строки для карточки урона.
 * @param {Actor} target
 * @param {number} dealt — урон, снятый этой атакой
 */
const fallingActors = new Set();
const deferringFlight = new Set();

/** Подавить хук падения на время применения урона (урон сам вызовет flightAfterDamage и впишет отчёт в карточку). */
export async function withDeferredFlight(actor, fn) {
  if (!actor) return fn();
  deferringFlight.add(actor.uuid);
  try { return await fn(); } finally { deferringFlight.delete(actor.uuid); }
}

export async function flightAfterDamage(target, dealt, { forced = false, reason = "", token = null } = {}) {
  if (!target?.statuses?.has(FLYING) || fallingActors.has(target.uuid)) return [];
  const flight = monsterTraits(target).flight;
  // Статус поставлен руками существу без «Полёта» — порог как у большинства крылатых
  const threshold = flight ? flight.threshold : 10;
  const dc = flight?.dc ?? 16;
  const status = FALL_STATUSES.find(s => target.statuses.has(s));
  const byDamage = threshold !== null && dealt > threshold;
  if (!forced && !byDamage && !status) return [];
  fallingActors.add(target.uuid);
  try {
    await target.toggleStatusEffect(FLYING, { active: false });
    if (!target.statuses.has("prone")) await target.toggleStatusEffect("prone", { active: true });
    const tokens = resolveFlightTokens(target, token);
    let height = 0;
    const dropTasks = [];
    for (const t of tokens) {
      const fromElev = tokenElevation(t);
      const curFloor = levelBaseElevation(t.parent, tokenLevelId(t));
      // Если под сбитым летуном нет твёрдого перекрытия defineSurface (пролёт/атриум) — падает на этаж ниже!
      const fallThrough = !hasFloorUnderToken(t);
      const destLvl = fallThrough ? findLowerLevelForToken(t) : null;
      const destFloor = destLvl ? levelBaseElevation(t.parent, destLvl) : curFloor;
      const h = Math.max(0, Math.round((fromElev - destFloor) * 10) / 10);
      height = Math.max(height, h);
      if (destLvl && t.parent) {
        dropTasks.push(
          typeof t.parent.moveTokens === "function"
            ? t.parent.moveTokens({ [t.id]: { destination: { level: destLvl.id, elevation: destFloor } } }, { animate: false, constrainOptions: { ignoreWalls: true } })
            : t.update({ level: destLvl.id, elevation: destFloor }, { animate: false })
        );
      } else if (fromElev > curFloor) {
        dropTasks.push(t.update({ elevation: curFloor }));
      }
    }
    if (dropTasks.length) await Promise.all(dropTasks);
    const why = forced
      ? (reason || "критическое ранение крыла")
      : byDamage
        ? `урон ${dealt} > ${threshold}`
        : CONFIG.statusEffects.find(s => s.id === status)?.name?.toLowerCase();
    const from = height > 0 ? ` с высоты ${height} м` : "";
    return [`${target.name} сбит в полёте (${why}): падает${from} и сбит с ног.`, ...await fallDamage(target, height, dc)];
  } finally {
    fallingActors.delete(target.uuid);
  }
}

/**
 * Падение сбитого летуна: Атлетика против СЛ из «Полёта» (без сознания — не проходит), при провале — урон
 * от падения по корнику: высота в метрах / 2 костей d6 по туловищу, броня поглощает.
 * @param {Actor} actor
 * @param {number} height — высота в метрах
 * @param {number} dc
 * @returns {Promise<string[]>} строки для карточки
 */
export async function fallDamage(actor, height, dc) {
  const dice = Math.floor(height / 2);
  if (!dice || actor.statuses.has("dead")) return [];
  let saved = false;
  if (!actor.statuses.has("unconscious")) {
    const check = await actor.rollSkill("athletics", {
      title: "Атлетика: падение",
      subtitle: `С высоты ${height} м`,
      dc,
      skipDialog: true,
      messageMode: proxyMessageMode(actor)
    });
    saved = !!check?.success;
  }
  if (saved) return [`Атлетика СЛ ${dc} — удержался, урона от падения нет.`];
  const computeManual = getCombatHook("computeManual");
  const applyDamageToActor = getCombatHook("applyDamageToActor");
  const serialByActor = getCombatHook("serialByActor");
  if (!computeManual || !applyDamageToActor || !serialByActor) return [];
  const { total } = await rollFormula(`${dice}d6`);
  const data = await computeManual(actor, { total, damageType: "bludgeoning", where: "torso" });
  // Через очередь урона актора: удар, пришедший одновременно с падением, не перезапишет ПЗ
  const report = await serialByActor(actor, () => applyDamageToActor(actor, data));
  const why = actor.statuses.has("unconscious") ? "без сознания" : `Атлетика СЛ ${dc} провалена`;
  return [`Падение (${why}): ${dice}d6 = ${total}, по туловищу ${data.final}.`, ...(report?.lines ?? [])];
}

/** Сообщение в чат от имени актора (для сбивания не уроном). */
function post(actor, lines) {
  if (!lines.length) return;
  const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
  const content = `<div class="vedmak-card"><header class="card-head"><span class="card-glyph"><i class="fa-solid fa-feather"></i></span>`
    + `<div class="card-ident"><span class="card-name">Полёт: падение</span><span class="card-sub">${esc(actor?.name ?? "")}</span></div></header>`
    + `<div class="card-body"><p>${lines.map(esc).join("</p><p>")}</p></div></div>`;
  return ChatMessage.create({ content, speaker: ChatMessage.getSpeaker({ actor }) });
}

/**
 * Хуки полёта (делает активный ведущий):
 * — летящего дезориентировали, сбили с ног или лишили сознания не уроном (знак, бомба, руками) — падает;
 * — токен существа с «Полётом» подняли над землёй — оно в полёте, опустили — нет.
 */
export function registerMonsterTraitHooks() {
  Hooks.on("createActiveEffect", effect => {
    const actor = effect.parent;
    if (!game.users.activeGM?.isSelf || actor?.documentName !== "Actor" || !actor.statuses.has(FLYING)) return;
    if (deferringFlight.has(actor.uuid)) return;
    if (!FALL_STATUSES.some(s => effect.statuses?.has(s))) return;
    flightAfterDamage(actor, 0).then(lines => post(actor, lines)).catch(err => console.error("vedmak | полёт", err));
  });

  Hooks.on("updateToken", (token, changes) => {
    if (!game.users.activeGM?.isSelf || !("elevation" in changes || "level" in changes)) return;
    const actor = token.actor;
    if (!actor || !monsterTraits(actor).flight) return;
    const base = levelBaseElevation(token.parent, changes.level ?? tokenLevelId(token));
    const elev = "elevation" in changes ? (Number(changes.elevation) || 0) : tokenElevation(token);
    const up = elev > base;
    if (up === actor.statuses.has(FLYING)) return;
    actor.toggleStatusEffect(FLYING, { active: up }).catch(err => console.error("vedmak | полёт", err));
  });
}

/** Строка «что система делает сама» для листа чудовища. */
export function traitSummary(actor) {
  const t = monsterTraits(actor);
  const out = [];
  if (t.regen) {
    out.push(t.regen.conditional ? "регенерация — напоминание в начале хода (есть условие)"
      : `регенерация ${t.regen.amount} ПЗ в начале хода`);
    if (t.regen.crits) out.push("заживление критов — само, по раундам");
  }
  if (t.incorporeal) out.push("бесплотен — оружие не ранит вне Ирдена и лунной пыли");
  if (t.invisibility) out.push(t.invisibility === "superior" ? "превосходная невидимость по статусу «Невидимость» (+5 к атаке и защите, спадает от попадания)"
    : "невидимость по статусу «Невидимость» (+5 к атаке, противникам −3, спадает при атаке)");
  if (t.flight) {
    const thr = t.flight.threshold;
    out.push(`полёт по высоте токена — сбивает ${thr === null ? "только дезориентация" : thr ? `урон больше ${thr}` : "любой урон"}, Атлетика СЛ ${t.flight.dc}`);
  }
  return out;
}
