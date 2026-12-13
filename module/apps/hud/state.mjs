// Состояние, геометрия медальона, эффекты и боевые индикаторы худа «Медальон на цепи».
// Листовой модуль подсистемы apps/hud/: не импортирует другие файлы из apps/hud/ и combat-hud.mjs.

import { SYSTEM_ID, setting, esc, plural } from "../../util.mjs";
import { isAway } from "../../config/containers.mjs";
import { STATUS_EFFECTS } from "../../combat/statuses.mjs";
import { isWeaponUnloaded } from "../../combat/attack.mjs";
import { adrenalineState } from "../../combat/adrenaline-state.mjs";
import { combatantFor, isReadyWeapon, resolveActor, actorToken, doneKey } from "../../combat/common.mjs";
import { aimBonus } from "../../combat/aim.mjs";
import { reactionState, hasTechnique } from "../../combat/combat-techniques.mjs";
import { equippedProstheses, prostheticStrike, weaponMount } from "../../combat/prosthetics.mjs";
import { trueFormState, bearFormState, MARDREM } from "../../character/forms-state.mjs";
import { isSnail, igniSlime } from "../../character/snail-school.mjs";
import { hudMotion } from "../../fx/hud-motion.mjs";

/* ------------------------------ Константы ------------------------------ */

/** Словесные действия на худе — самые ходовые; остальные — на вкладке «Социальный бой» листа. */
export const VERBAL_QUICK = ["persuade", "seduce", "deceive", "intimidate", "ignore", "changeSubject"];

/** Защиты (стр. 151–153): что делает и каким навыком — так же, как в окне защиты (DEFENSE_TYPES). */
export const HUD_DEFENSES = [
  { key: "dodge", skill: "dodge", label: "Уклонение", sub: "от удара и выстрела", hint: "Уклонение/Изворотливость: уйти от удара или выстрела" },
  { key: "reposition", skill: "athletics", label: "Смена позиции", sub: "Атлетика · ½ Скор", hint: "При успехе можно сместиться на ½ Скор" },
  { key: "block", skill: "melee", label: "Блок оружием", sub: "Ближний бой · парир. −3", hint: "Блок оружием тратит 1 надёжности; парирование −3, атакующий ошеломлён" },
  { key: "brawlBlock", skill: "brawling", label: "Блок рукой", sub: "Борьба · урон в руку", hint: "Удар приходится в подставленную руку, броня работает" }
];

const isBrokenDefenseItem = i => { const r = i.system.reliability; return r?.max > 0 && r.value <= 0; };

/** Лучший предмет в руках для блока/парирования (щит, оружие ближнего боя или протез) и его навык. */
export function bestHudBlockItem(actor) {
  if (!actor) return null;
  const candidates = [];
  for (const s of actor.itemTypes?.armor ?? []) {
    if (!s.system.isShield || !s.system.equipped || isBrokenDefenseItem(s)) continue;
    const useSword = s.system.weightClass === "light" && hasTechnique(actor, "swordAndBuckler")
      && (actor.system.skills?.swordsmanship?.base ?? 0) >= (actor.system.skills?.melee?.base ?? 0);
    const skill = useSword ? "swordsmanship" : "melee";
    candidates.push({ item: s, skill, shield: true, base: actor.system.skills?.[skill]?.base ?? 0 });
  }
  for (const w of actor.itemTypes?.weapon ?? []) {
    if (w.system.isRanged || !isReadyWeapon(actor, w) || isBrokenDefenseItem(w)) continue;
    const skill = w.system.skill || "melee";
    candidates.push({ item: w, skill, shield: false, base: actor.system.skills?.[skill]?.base ?? 0 });
  }
  for (const p of equippedProstheses(actor)) {
    const rel = prostheticStrike(actor, p.id)?.reliability;
    if (rel?.value > 0) {
      candidates.push({ item: p, skill: "brawling", shield: false, prosthetic: true, base: actor.system.skills?.brawling?.base ?? 0 });
    }
  }
  candidates.sort((a, b) => b.base - a.base);
  return candidates[0] ?? null;
}

/** Глагол флакона: что сделает щелчок. */
export const ALCH_VERB = {
  drink: "выпить",
  apply: "применить",
  mutagen: "принять",
  oil: "нанести",
  throw: "бросить",
  trap: "поставить"
};

/** Группы списка «Алхимия». */
export const ALCH_GROUPS = [
  { id: "drink", label: "Эликсиры и отвары", match: f => ["elixir", "decoction", "mutagen"].includes(f.kind) || ["drink", "mutagen"].includes(f.action) },
  { id: "oil", label: "Масла", match: f => f.kind === "oil" || f.action === "oil" },
  { id: "throw", label: "Бомбы, яды и прочее", match: f => !(["elixir", "decoction", "mutagen", "oil"].includes(f.kind) || ["drink", "mutagen", "oil"].includes(f.action)) }
];

/** Карта статусов по id для O(1) поиска в худе и подсказках. */
export const STATUS_BY_ID = new Map(STATUS_EFFECTS.map(s => [s.id, s]));

/** Полезные состояния — зелёная эмаль, остальные — киноварь. */
export const GOOD_STATUSES = ["activeDodge", "invisible"];

/** Порядок тонов в полосе активных эффектов: формы/щиты → магия → алхимия → позитив → негатив. */
export const TONE_ORDER = { gold: 0, arcane: 1, alch: 2, good: 3, bad: 4 };

/** Виды магии в гримуаре — порядок и подписи; уровни — порядок внутри вида. */
export const MAGIC_ORDER = ["sign", "spell", "invocation", "ritual", "hex", "gift", "vampire"];
export const MAGIC_GROUP_LABELS = {
  sign: "Знаки",
  spell: "Заклинания",
  invocation: "Инвокации",
  ritual: "Ритуалы",
  hex: "Порчи",
  gift: "Дары",
  vampire: "Вампирская"
};
export const LEVEL_ORDER = ["novice", "journeyman", "master", "archPriest"];
export const ELEMENT_ORDER = ["fire", "water", "air", "earth", "mixed"];

/** Наименьший масштаб худа на узком экране: меньше — бирки и числа уже не читаются. */
export const MIN_SCALE = 0.6;

/** Поля актора, которые худ умеет обновить на месте, без полной перерисовки. */
export const LIGHT_VITAL_FIELDS = new Set(["system.hp.value", "system.sta.value", "system.luck.value"]);

/* ------------------------------ Геометрия медальона ------------------------------ */

/* SVG 240×210, центр кольца (75, 75) в координатах рисунка = (120, 105) в пикселях */
export const CX = 120;
export const CY = 105;
export const R_GROOVE = 57;

export const polarPoint = (r, a) => [
  CX + r * Math.sin(a * Math.PI / 180),
  CY - r * Math.cos(a * Math.PI / 180)
];

const arcPath = (r, a1, a2, sweep) => {
  const [x1, y1] = polarPoint(r, a1);
  const [x2, y2] = polarPoint(r, a2);
  const large = Math.abs(a2 - a1) > 180 ? 1 : 0;
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
};

/** Пути дуг: ПЗ — слева снизу вверх, Вын — справа снизу вверх, Энергия — внутри, через верх. */
export const ARCS = {
  hp: arcPath(R_GROOVE, 205, 358, 1),
  sta: arcPath(R_GROOVE, 155, 2, 0),
  en: arcPath(49.6, 208, 512, 1)
};

/** Насечки обода: каждые 10°, у сторон света длиннее. */
export const TICKS = Array.from({ length: 36 }, (_, i) => {
  const a = i * 10;
  const long = a % 90 === 0;
  const [x1, y1] = polarPoint(long ? 63 : 67.5, a);
  const [x2, y2] = polarPoint(71, a);
  return { x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1), w: long ? 1.3 : 0.8 };
});

/** Места камешков на ободе: сначала ближе к верху, потом ниже. */
export const STONE_ANGLES = [-40, 40, -57, 57, -73, 73];

export const frac = (v, m) => (m > 0 ? Math.max(0, Math.min(1, v / m)) : 0);
export const pct = (v, m) => +(100 * frac(v, m)).toFixed(2);

/** Ключ удара для гнезда: «вид:предмет». */
export const attackKey = src => `attack:${src.kind}:${src.item?.id ?? ""}`;

/* ------------------------------ Актор, масштаб и быстрый патч ------------------------------ */

/** Актор, чьи кнопки показывать (только боевые типы: персонажи и чудовища). */
export function resolveHudActor(hud = null) {
  if (game.user.isGM && hud?.pinnedActorUuid) {
    const pinned = resolveActor(hud.pinnedActorUuid);
    if (pinned && (pinned.type === "character" || pinned.type === "monster")) return pinned;
    hud.pinnedActorUuid = null;
  }
  const first = canvas?.tokens?.controlled?.[0]?.actor ?? null;
  const controlled = (first?.type === "character" || first?.type === "monster") ? first : null;
  if (!game.combat?.started) {
    return setting("hudOutOfCombat", true) && controlled?.isOwner ? controlled : null;
  }
  const currentRaw = game.combat.combatant?.actor ?? null;
  const current = (currentRaw?.type === "character" || currentRaw?.type === "monster") ? currentRaw : null;
  if (game.user.isGM) {
    if (hud?.gmFollowTurn && current) return current;
    return controlled ?? current;
  }
  // Игроку нужен свой лист и на чужом ходу — он защищается
  if (controlled?.isOwner) return controlled;
  if (game.user.character?.isOwner) return game.user.character;
  return current?.isOwner ? current : null;
}

/**
 * Найти очередь свежих непрореагированных атак, направленных на этого актора (PLAN 4.363).
 */
export function findIncomingAttacks(actor, limit = 24, maxCount = 3) {
  if (!actor || !actor.isOwner) return [];
  const all = game.messages?.contents ?? [];
  if (!all.length) return [];
  const msgs = limit > 0 ? all.slice(-limit) : all;
  const actorTokUuid = actor.token?.uuid ?? actorToken(actor)?.document?.uuid ?? null;
  const matchesTarget = t => (actorTokUuid && t?.tokenUuid ? t.tokenUuid === actorTokUuid : t?.actorUuid === actor.uuid);
  const defendedIds = new Set();
  const seenAtk = new Set();
  const out = [];

  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    const f = m?.flags?.vedmak;
    if (!f) continue;
    if (f.defense?.kind === "defense" && !f.defense.reverted && matchesTarget(f.defense.defender) && f.defense.attackMessageId) {
      defendedIds.add(f.defense.attackMessageId);
      continue;
    }
    if (f.attack?.kind === "attack") {
      if (m.visible === false || f.attack.reverted) continue;
      const atkId = f.defensePrompt?.attackMessageId ?? m.id;
      if (defendedIds.has(atkId) || seenAtk.has(atkId)) continue;
      if (f.attack.spell && !f.attack.spell.works) continue;
      const hitTarget = (f.attack.targets ?? []).find(matchesTarget);
      if (!hitTarget) continue;
      const dk = doneKey(hitTarget.tokenUuid ?? hitTarget.actorUuid);
      if (f.defended?.[dk] && game.messages.has(f.defended[dk])) continue;
      if (atkId !== m.id) {
        const realMsg = game.messages.get(atkId);
        if (realMsg?.flags?.vedmak?.defended?.[dk] && game.messages.has(realMsg.flags.vedmak.defended[dk])) continue;
      }
      seenAtk.add(atkId);
      const attackerName = f.attack.attacker?.name || "Противник";
      const attackLabel = f.attack.label || "Атака";
      const total = f.attack.hidden ? "?" : (f.attack.roll?.total ?? "");
      const aimLabel = f.attack.aimLabel || "";
      const subParts = [attackLabel, total !== "" ? `итог ${total}` : "", aimLabel ? `в ${aimLabel}` : ""].filter(Boolean);
      out.push({
        message: m,
        messageId: m.id,
        target: hitTarget,
        attackerName,
        attackLabel,
        total,
        isSpell: !!f.attack.spell,
        isRanged: !!f.attack.isRanged,
        aimLabel,
        sub: subParts.join(" · "),
        tip: `Входящая атака от ${attackerName} (${subParts.join(" · ")}) — нажмите, чтобы выбрать защиту (Shift — лучшая защита сразу)`
      });
      if (out.length >= maxCount) break;
    }
  }
  return out;
}

/** Последняя свежая непрореагированная атака, направленная на актора (с числом остальных в очереди). */
export function findIncomingAttack(actor, limit = 24) {
  const q = findIncomingAttacks(actor, limit, 3);
  if (!q.length) return null;
  const top = q[0];
  if (q.length > 1) {
    top.queueCount = q.length;
    top.extraCount = q.length - 1;
    top.sub = `${top.sub} · ещё ${q.length - 1}`;
  }
  return top;
}

const dismissedToastIds = new Set();
let lastToastTopId = "";

/**
 * Всплывающее окно входящей атаки для игрока (PLAN 4.363): работает даже если Combat HUD свёрнут или закрыт!
 * Показывает кнопки быстрой защиты (Уклон / Позиция / Блок / Парир.) без поиска карточки в чате.
 */
export function syncIncomingToast() {
  if (!game?.ready || game.user?.isGM) {
    document.getElementById("vd-incoming-toast")?.remove();
    return;
  }
  const candidates = [];
  const ctrl = canvas?.tokens?.controlled?.[0]?.actor;
  if (ctrl?.isOwner) candidates.push(ctrl);
  if (game.user.character?.isOwner && !candidates.includes(game.user.character)) candidates.push(game.user.character);
  let queue = [];
  let ownerActor = null;
  for (const a of candidates) {
    const q = findIncomingAttacks(a, 24, 3).filter(x => !dismissedToastIds.has(x.messageId));
    if (q.length) { queue = q; ownerActor = a; break; }
  }
  const existing = document.getElementById("vd-incoming-toast");
  if (!queue.length || !ownerActor) {
    existing?.remove();
    lastToastTopId = "";
    return;
  }
  const top = queue[0];
  if (top.messageId !== lastToastTopId) {
    lastToastTopId = top.messageId;
    import("../../fx/sounds.mjs").then(m => m.playSound?.("ui-turn")).catch(() => {});
  }
  const el = existing ?? Object.assign(document.createElement("aside"), { id: "vd-incoming-toast", className: "vd-incoming-toast" });
  const parryKey = top.isRanged ? "deflect" : "parry";
  const parryLbl = top.isRanged ? "Отбить" : "Парир.";
  el.innerHTML = `
    <div class="vd-it-head">
      <i class="fa-solid fa-shield-halved" aria-hidden="true"></i>
      <div class="vd-it-txt">
        <b>Атака на ${esc(ownerActor.name)}</b>
        <small>${esc(top.attackerName)}: ${esc(top.sub)}${queue.length > 1 ? ` (+${queue.length - 1} в очереди)` : ""}</small>
      </div>
      <button type="button" class="vd-it-x" data-act="dismiss" title="Скрыть уведомление"><i class="fa-solid fa-xmark"></i></button>
    </div>
    <div class="vd-it-acts">
      <button type="button" data-def="dodge">Уклон</button>
      <button type="button" data-def="reposition">Позиция</button>
      <button type="button" data-def="block">Блок</button>
      <button type="button" data-def="${parryKey}">${parryLbl}</button>
    </div>`;
  el.onclick = async ev => {
    const xBtn = ev.target.closest('[data-act="dismiss"]');
    if (xBtn) {
      dismissedToastIds.add(top.messageId);
      syncIncomingToast();
      return;
    }
    const defBtn = ev.target.closest("button[data-def]");
    if (!defBtn) return;
    const msg = game.messages.get(top.messageId);
    if (!msg) return syncIncomingToast();
    const { defend } = await import("../../combat/defense.mjs");
    await defend(msg, top.target, defBtn.dataset.def, { skipDialog: ev.shiftKey });
    syncIncomingToast();
  };
  if (!existing) document.body.append(el);
}

/** Легковесная подписка на сообщения чата с атаками/защитами для мгновенного обновления баннера в HUD. */
let hudChatHooksRegistered = false;
export function registerHudChatHooks(onRelevant) {
  if (hudChatHooksRegistered || typeof onRelevant !== "function") return;
  hudChatHooksRegistered = true;
  const relevant = msg => {
    const vf = msg?.flags?.vedmak;
    return !!(vf && (vf.attack || vf.defense || vf.defended));
  };
  const notifyAll = () => {
    onRelevant();
    syncIncomingToast();
  };
  Hooks.on("createChatMessage", msg => {
    if (relevant(msg)) notifyAll();
  });
  Hooks.on("updateChatMessage", (msg, changes) => {
    const cf = changes?.flags?.vedmak;
    const vf = msg?.flags?.vedmak;
    if (cf?.defended || cf?.attack || vf?.defended || vf?.attack) notifyAll();
  });
  Hooks.on("deleteChatMessage", msg => {
    if (relevant(msg)) notifyAll();
  });
}

/** Список носимого оружия и щитов персонажа для быстрой смены прямо из HUD. */
export function buildWeaponSwapList(actor) {
  if (!actor || actor.type !== "character" || actor.system.derived?.bearForm) {
    return { equipped: [], sheathed: [], hasWeaponSwap: false, sheathedCount: 0 };
  }
  const mapEntry = (item, isShield) => {
    const sy = item.system;
    const hands = isShield ? 1 : Math.max(0, Number(sy.hands ?? 1));
    const rel = sy.reliability;
    const broken = !!(rel?.max > 0 && rel.value <= 0);
    const unloaded = !isShield && isWeaponUnloaded(item);
    const oil = !isShield ? (sy.activeOil?.name ?? "") : "";
    const handsLabel = isShield ? "Щит" : hands >= 2 ? "2Р" : hands === 1 ? "1Р" : "0Р";
    const subBits = [
      handsLabel,
      isShield ? (rel?.max ? `над. ${rel.value}/${rel.max}` : "") : sy.damage,
      oil ? `масло: ${oil}` : "",
      unloaded ? "разряжен" : "",
      broken ? "сломано" : ""
    ].filter(Boolean);
    return {
      id: item.id,
      name: item.name,
      img: item.img,
      equipped: !!sy.equipped,
      isShield,
      hands,
      handsLabel,
      sub: subBits.join(" · "),
      unloaded,
      broken,
      tip: `${esc(item.name)} (${subBits.join(" · ")}) — ${sy.equipped ? "щелчок, чтобы убрать в ножны" : "щелчок — взять в руки · Shift — добавить без снятия"}`
    };
  };

  const weapons = (actor.itemTypes?.weapon ?? [])
    .filter(w => !isAway(w, actor) && w.system.category !== "natural" && !weaponMount(actor, w))
    .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name, "ru"))
    .map(w => mapEntry(w, false));
  const shields = (actor.itemTypes?.armor ?? [])
    .filter(a => a.system.isShield && !isAway(a, actor))
    .sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name, "ru"))
    .map(s => mapEntry(s, true));

  const all = [...weapons, ...shields];
  const equipped = all.filter(x => x.equipped);
  const sheathed = all.filter(x => !x.equipped);
  return {
    equipped,
    sheathed,
    hasWeaponSwap: sheathed.length > 0,
    sheathedCount: sheathed.length
  };
}

/** Найти актора-владельца вверх по цепочке родителей (для предмета или эффекта на предмете). */
export function resolveOwnerActor(doc) {
  let actor = doc;
  while (actor && actor.documentName !== "Actor") actor = actor.parent;
  return actor ?? null;
}

/** Свёрнут ли худ до одного медальона (клиентская настройка). */
export const isHudCollapsed = () => !!setting("combatHudCollapsed", false);

/** Кэш доступной ширины для худа между панелями интерфейса (сбрасывается при resize / collapseSidebar / ResizeObserver). */
let cachedHudRoom = null;
export function invalidateHudRoom() { cachedHudRoom = null; }

function measureHudRoom() {
  if (cachedHudRoom !== null) return cachedHudRoom;
  const center = window.innerWidth / 2;
  let leftEdge = 0;
  for (const id of ["scene-controls", "players"]) {
    const r = document.getElementById(id)?.getBoundingClientRect().right ?? 0;
    if (r > leftEdge) leftEdge = r;
  }
  const sidebar = document.getElementById("sidebar")?.getBoundingClientRect();
  const rightEdge = sidebar?.width ? sidebar.left : window.innerWidth;
  cachedHudRoom = 2 * (Math.min(center - leftEdge, rightEdge - center) - 12);
  return cachedHudRoom;
}

/**
 * Уместить худ между панелями интерфейса. Он стоит по центру экрана, поэтому места хватает на два одинаковых
 * полукрыла: до правого края инструментов сцены и списка игроков слева и до левого края боковой панели справа.
 * Не хватает — весь худ уменьшается (zoom: вместе с ним сжимается и его место), но не меньше minScale.
 */
export function fitHudElement(element, minScale = MIN_SCALE) {
  const hm = element?.querySelector(".hm");
  if (!hm) return;
  const room = measureHudRoom();
  // Используем сохранённые ширины текущего элемента .hm, чтобы избежать серии принудительных перекладок
  let fullW = hm._vdFullWidth;
  if (!Number.isFinite(fullW) || fullW <= 0) {
    if (hm.style.zoom) hm.style.zoom = "";
    if (hm.classList.contains("hm-squeezed")) hm.classList.remove("hm-squeezed");
    fullW = hm.offsetWidth;
    if (fullW > 0) hm._vdFullWidth = fullW;
  }
  if (fullW <= room) {
    if (hm.classList.contains("hm-squeezed")) hm.classList.remove("hm-squeezed");
    if (hm.style.zoom) hm.style.zoom = "";
    return;
  }
  if (!hm.classList.contains("hm-squeezed")) hm.classList.add("hm-squeezed");
  let sqW = hm._vdSqueezedWidth;
  if (!Number.isFinite(sqW) || sqW <= 0) {
    if (hm.style.zoom) hm.style.zoom = "";
    sqW = hm.offsetWidth;
    if (sqW > 0) hm._vdSqueezedWidth = sqW;
  }
  const scale = sqW > 0 ? Math.max(minScale, Math.min(1, room / sqW)) : 1;
  const nextZoom = scale < 0.999 ? scale.toFixed(3) : "";
  if (hm.style.zoom !== nextZoom) hm.style.zoom = nextZoom;
}

/**
 * Числа, дуги и монеты — прямо в готовом худе (PLAN 4.163): полная перерисовка на каждый удар стоила ~80 мс
 * пересчёта стилей. Возвращает false, если изменилось что-то ещё — тогда худ перерисуется целиком.
 */
export function patchHudVitals(hud, changes) {
  const keys = Object.keys(foundry.utils.flattenObject(changes)).filter(k => !k.startsWith("_stats"));
  if (!keys.length || !keys.every(k => LIGHT_VITAL_FIELDS.has(k))) return false;
  // В открытом гримуаре и алхимии от Выносливости зависят пометки «не хватает» — там честная перерисовка
  if (hud.pop === "magic" || hud.pop === "alc") return false;
  const root = hud.element;
  const actor = hud.actor;
  const sys = actor.system;
  const medal = root?.querySelector(".hm-medal");
  if (!medal) return false;
  // Переход через порог ранения (×½) или порог смерти (< 0, ×⅓) меняет все базы оружия/защит/навыков — нужна полная перерисовка
  const prevHp = (hud._hmPrev?.id === actor.uuid && Number.isFinite(hud._hmPrev?.hp))
    ? hud._hmPrev.hp
    : Number(medal.querySelector(".hm-num.hp b")?.textContent);
  const thr = sys.derived?.woundThreshold ?? 0;
  if (Number.isFinite(prevHp)) {
    const wasDying = prevHp < 0;
    const isDying = sys.hp.value < 0;
    const canWound = !(sys.fx?.ignoreWound > 0);
    const wasWounded = !wasDying && prevHp < thr && canWound;
    const isWounded = !isDying && sys.hp.value < thr && canWound;
    if (wasWounded !== isWounded || wasDying !== isDying) return false;
    if (actor.type === "monster" && (prevHp <= 0) !== (sys.hp.value <= 0)) return false;
  }
  // Если герой с адреналином перешёл границу 0 ПЗ, нужна полная перерисовка: загорается «Второе дыхание»
  if (actor.type === "character" && (sys.adrenaline?.value ?? 0) > 0) {
    const wasBad = medal.querySelector(".hm-num.hp")?.classList.contains("bad");
    if ((sys.hp.value <= 0) !== !!wasBad) return false;
  }
  const hp = { value: sys.hp.value, pct: pct(sys.hp.value, sys.hp.max) };
  const sta = { value: sys.sta.value, pct: pct(sys.sta.value, sys.sta.max) };
  for (const path of medal.querySelectorAll(".hm-arc.hp, .hm-trail")) path.style.strokeDasharray = `${hp.pct} 100`;
  for (const path of medal.querySelectorAll(".hm-arc.sta")) path.style.strokeDasharray = `${sta.pct} 100`;
  const hpNum = medal.querySelector(".hm-num.hp");
  hpNum.querySelector("b").textContent = String(hp.value);
  hpNum.classList.toggle("hurt", hp.value < sys.hp.max);
  hpNum.classList.toggle("bad", hp.value <= 0);
  medal.querySelector(".hm-num.sta b").textContent = String(sta.value);
  const luck = sys.luck?.value ?? null;
  medal.querySelectorAll(".hm-coin").forEach((c, k, all) => {
    if (all.length > 1 || !medal.querySelector(".hm-coins em")) c.classList.toggle("spent", k >= luck);
  });
  const em = medal.querySelector(".hm-coins em");
  if (em) em.textContent = String(luck);
  const prev = hud._hmPrev;
  hudMotion(hud, root, {
    ...prev,
    hp: hp.value,
    hpPct: hp.pct,
    sta: sta.value,
    staPct: sta.pct,
    luck: medal.querySelector(".hm-coins") ? luck : null,
    popIn: null
  });
  return true;
}

/* ------------------------------ Эффекты и подсказки ------------------------------ */

/** Срок действия эффекта: короткий бейдж (3 р. / 15 м / ∞) и полная подпись для тултипа. */
export function effectTimer(effect, combat = null) {
  const f = effect.flags?.vedmak ?? {};
  if (f.maintain || f.spellBuff?.maintain || f.spellLink?.maintain || f.trueForm?.frenzy) {
    return { badge: "∞", long: f.trueForm?.frenzy ? "до возврата разума" : "поддерживается" };
  }
  const rounds = f.timed?.rounds > 0 ? f.timed.rounds : (f.statusRounds > 0 ? f.statusRounds : 0);
  if (rounds > 0) return { badge: `${rounds} р.`, long: `${rounds} р.` };
  // Аура зоны на цели (Ирден): срок берём у самой области сцены, если она активна
  if (f.zoneAura) {
    const z = canvas?.scene?.regions?.get(f.zoneAura)?.flags?.vedmak?.zone;
    if (z?.maintain) return { badge: "∞", long: "пока поддерживается" };
    if (z?.until && combat) {
      const left = Math.max(0, z.until - combat.round);
      if (left > 0) return { badge: `${left} р.`, long: `${left} р.` };
    }
    if (z?.expiresAt > (game.time.worldTime ?? 0)) {
      const sec = z.expiresAt - game.time.worldTime;
      if (sec < 60) {
        const r = Math.max(1, Math.ceil(sec / (CONFIG.time.roundTime || 3)));
        return { badge: `${r} р.`, long: `${r} р.` };
      }
      const mins = Math.ceil(sec / 60);
      return { badge: `${mins} м`, long: `${mins} мин.` };
    }
  }
  const raw = Number.isFinite(effect.duration?.secondsRemaining)
    ? effect.duration.secondsRemaining
    : (effect.isTemporary ? effect.updateDuration?.().remaining : null);
  if (Number.isFinite(raw) && raw > 0) {
    if (raw < 60) {
      const r = Math.max(1, Math.ceil(raw / (CONFIG.time.roundTime || 3)));
      return { badge: `${r} р.`, long: `${r} р.` };
    }
    const mins = Math.ceil(raw / 60);
    if (mins < 60) return { badge: `${mins} м`, long: `${mins} мин.` };
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return { badge: `${hrs} ч`, long: mins % 60 ? `${hrs} ч ${mins % 60} мин.` : `${hrs} ч` };
    const days = Math.ceil(hrs / 24);
    return { badge: `${days} д`, long: `${days} дн.` };
  }
  return { badge: "", long: "" };
}

/** Убрать HTML-теги из короткого описания эффекта для тултипа. */
export const plainText = html => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** Тон подсветки значка в полосе активных эффектов: gold | arcane | alch | good | bad. */
export function effectTone(effect, statusId) {
  const f = effect.flags?.vedmak ?? {};
  if (f.trueForm || f.bearForm || f.timed?.key === "shield" || f.maintain?.shield || /^Щит:/i.test(effect.name)) return "gold";
  if (f.alchemy || f.disinfected) return "alch";
  if (f.maintain || f.zoneAura || f.spellBuff || f.spellLink || f.snailSlime || String(f.timed?.key ?? "").startsWith("regen:")) return "arcane";
  if (statusId) return GOOD_STATUSES.includes(statusId) ? "good" : "bad";
  if (f.toxicPoison || f.berserk || f.glue || (f.rollMods?.all ?? 0) < 0) return "bad";
  const changes = effect.system?.changes ?? effect.changes ?? [];
  if (changes.length && changes.every(c => Number(c.value) < 0)) return "bad";
  return "arcane";
}

/** Описание модификаторов бросков (rollMods) одной строкой. */
export function rollModsText(mods) {
  if (!mods) return "";
  if (mods.all) return `${mods.all > 0 ? `+${mods.all}` : `−${Math.abs(mods.all)}`} ко всем броскам`;
  return [["attack", "атаке"], ["defense", "защите"], ["skill", "проверкам"]]
    .filter(([k]) => mods[k])
    .map(([k, l]) => `${mods[k] > 0 ? `+${mods[k]}` : `−${Math.abs(mods[k])}`} к ${l}`)
    .join(" · ");
}

/** Иконка по умолчанию, если у эффекта пустой img. */
export function fallbackIcon(tone, statusId) {
  if (statusId) return STATUS_BY_ID.get(statusId)?.img || "systems/vedmak/assets/icons/fx-hazard.svg";
  if (tone === "gold") return "systems/vedmak/assets/icons/fx-shield.svg";
  if (tone === "alch") return "systems/vedmak/assets/icons/fx-alchemy.svg";
  if (tone === "bad") return "systems/vedmak/assets/icons/fx-hazard.svg";
  return "systems/vedmak/assets/icons/fx-aura.svg";
}

/** Собрать тултип для значка полосы активных эффектов. */
export function buildBuffTip(name, { timer = "", lines = [], hint = "" } = {}) {
  const out = [`<b>${esc(name)}</b>${timer ? ` — ${esc(timer)}` : ""}`];
  for (const l of lines) if (l) out.push(esc(l));
  if (hint) out.push(`<i>${esc(hint)}</i>`);
  return out.join("<br>");
}

/* ------------------------------ Индикаторы боя и особые формы ------------------------------ */

/** Компактные индикаторы над худом: защиты, Энергия, прицел, перезарядка, Щит, ОК/Зверь, захват, Адреналин, Реакция. */
export function buildHudMeters(actor, system, { combat, energy, used, sources, isCharacter }) {
  const combatant = combat ? combatantFor(actor) : null;
  const defFlag = combatant?.getFlag(SYSTEM_ID, "defenses") ?? {};
  const defensesUsed = combat && defFlag.round === combat.round ? (defFlag.count ?? 0) : 0;
  const defenseMeter = combat ? {
    count: defensesUsed,
    warn: defensesUsed >= 1,
    hot: defensesUsed >= 2,
    tip: defensesUsed === 0
      ? "Защиты в этом раунде: 0 — первая защита бесплатна"
      : `Защиты в этом раунде: ${defensesUsed} — следующая защита стоит 1 Вын`
  } : null;

  const vigorMeter = combat && energy ? {
    left: energy.left, max: energy.max, used,
    warn: energy.left <= 0,
    tip: `Энергия раунда: осталось ${energy.left} из ${energy.max} (влито ${used})`
  } : null;

  const aimNow = aimBonus(actor, null);
  const aimMeter = aimNow > 0 ? {
    value: aimNow,
    tip: `Прицеливание: +${aimNow} к следующей атаке (сбросится после атаки)`
  } : null;

  const unloadedWeapons = sources
    .filter(s => s.kind === "weapon" && isWeaponUnloaded(s.item))
    .map(s => ({
      id: s.item.id, name: s.item.name,
      short: s.item.name.length > 14 ? `${s.item.name.slice(0, 13)}…` : s.item.name
    }));

  const shieldVal = system.shield?.value ?? 0;
  const shieldMax = system.shield?.max ?? 0;
  const shieldMeter = shieldVal > 0 ? {
    value: shieldVal, max: shieldMax,
    tip: `Магический щит (Квен): ${shieldVal}${shieldMax ? ` из ${shieldMax}` : ""} ПЗ`
  } : null;

  let vampireMeter = null;
  if (isCharacter && system.blood?.enabled) {
    const bv = system.blood?.value ?? 0;
    const bm = system.blood?.max ?? 0;
    const beast = system.beast?.value ?? 0;
    const tf = !!system.derived?.trueForm;
    vampireMeter = {
      blood: bv, bloodMax: bm, beast, trueForm: tf, warn: beast >= 8, hungry: beast >= 5 && beast < 8,
      bloodTip: `Очки Крови: ${bv} из ${bm}${system.blood?.threshold ? ` (порог ${system.blood.threshold})` : ""}`,
      beastTip: `Шкала Зверя: ${beast} из 10${tf ? " · Истинная форма активна" : beast >= 8 ? " · на грани Срыва (−2 соц.)" : beast >= 5 ? " · голод (−1 Харизма/Убеждение/Соблазнение)" : ""}`
    };
  }

  const isGrappled = !!(actor.statuses?.has("grappled") || actor.statuses?.has("immobilized"));
  const grappledMeter = isGrappled ? {
    tip: "Персонаж в захвате — нажмите, чтобы вырваться (Борьба или Атлетика)"
  } : null;

  const adren = adrenalineState(actor);
  const adrenalineMeter = adren.enabled && (combat || adren.value > 0 || adren.tempHp > 0) ? {
    value: adren.value,
    max: adren.max,
    tempHp: adren.tempHp,
    hot: adren.value > 0,
    urgent: adren.canSurvive,
    canSpend: adren.canSpend,
    tip: adren.canSurvive
      ? `Адреналин: ${adren.value} из ${adren.max} — нажмите для «Второго дыхания» (+1d6 ПЗ за кость, −10 Вын; Shift — сразу 1 кость)`
      : `Адреналин: ${adren.value} из ${adren.max} кост. d6${adren.tempHp ? ` · Врем. ПЗ +${adren.tempHp}` : ""}${adren.doubled ? " · Лес Марибора ×2" : ""}${adren.canSpend ? " — нажмите, чтобы потратить (−10 Вын/кость; Shift — сразу 1 кость)" : " (копится за критические попадания)"}`
  } : null;

  const reactSt = reactionState(actor);
  const reactionMeter = reactSt.enabled && combat ? {
    ready: reactSt.freeAvailable,
    used: reactSt.used,
    canReact: reactSt.canReact,
    refSpent: reactSt.refSpent,
    tip: reactSt.freeAvailable
      ? "Реакция раунда: доступна (1/1) — нажмите, чтобы потратить или оплатить доп. реакцию"
      : `Реакция раунда потрачена (${reactSt.used})${reactSt.canReact ? " — нажмите для оплаты доп. реакции (Реа / Адреналин / Удача)" : " — нет доступных ресурсов"}`
  } : null;

  const hasMeters = !!(defenseMeter || vigorMeter || aimMeter || unloadedWeapons.length
    || shieldMeter || vampireMeter || grappledMeter || adrenalineMeter || reactionMeter);

  return {
    defenseMeter, vigorMeter, aimMeter, unloadedWeapons, shieldMeter,
    vampireMeter, isGrappled, grappledMeter, adren, adrenalineMeter, reactionMeter, hasMeters
  };
}

/** Состояния особых форм и умений (Высший вампир, Берсерк, Школа Улитки). */
export function buildFormStates(actor, isCharacter) {
  let trueForm = null;
  if (actor.system.race?.system.power?.("trueForm")) {
    const st = trueFormState(actor);
    if (!st.active) {
      trueForm = {
        action: "go",
        label: "Истинная форма",
        hint: st.cooldown ? `Откат: ещё ${st.cooldown}` : st.blocked
          ? "Провал — до следующей сцены" : "Превращение: Воля + Превращение + d10 против СЛ 14, 20 ОК",
        off: !!st.cooldown || st.blocked
      };
    } else if (st.frenzy) {
      trueForm = {
        action: "regain",
        label: `Вернуть разум ${st.streak}/3`,
        hint: "Сопротивление Жажде крови СЛ 14: 3 успеха, не обязательно подряд",
        bad: true
      };
    } else {
      trueForm = {
        action: "end",
        label: `Выйти из формы${st.rounds ? ` · ${st.rounds} р.` : ""}`,
        hint: st.extended ? "Форму уже продлевали" : "Shift — продлить на 1d6 раундов за 10 ОК (один раз)"
      };
    }
  }

  let bearForm = null;
  if (isCharacter) {
    const st = bearFormState(actor);
    if (st.available) {
      bearForm = st.active
        ? { action: "end", label: `Снова человек${st.hours ? ` · ${st.hours} ч` : ""}`, hint: `Самоконтроль в бою — СЛ ${st.dc}. ПЗ при возврате вдвое меньше` }
        : { action: "go", label: "Медвежья форма", hint: st.mardrem ? `Съесть ${MARDREM} (есть ${st.mardrem})` : `Нет грибов «${MARDREM}»`, off: !st.mardrem };
    }
  }

  const snailSlime = isSnail(actor) ? { on: !!igniSlime(actor) } : null;
  return { trueForm, bearForm, snailSlime };
}
