// Общий стол (PLAN 4.199): окно битвы отрядов и игр в таверне видят и ведут сразу несколько участников. Окно того, кто
// ведёт игру (таверна — кто открыл, битва — ведущий), после каждой перерисовки рассылает снимок своего контекста; у
// остальных — такое же окно из снимка. Участники (владельцы участвующих актёров и ведущий) жмут кнопки и правят поля в
// своём окне: щелчок и правка уходят хозяину окна, у него выполняются как его собственные, и снимок расходится снова.
// Зрители по «Показать всем» только смотрят. Зритель закрыл окно — до новой игры (новой «сессии») оно не всплывает.

import { broadcast, registerBroadcast, resolveActor, userOwnsAny } from "../core/sockets.mjs";

const KINDS = {};
const viewers = new Map();
const viewerLoading = new Map();
const hosts = new Map();
const dismissed = new Set();
/** Последний разосланный снимок окна каждого вида и прошлый состав зрителей. */
const sent = new Map();
const lastAudience = new Map();
/** Атрибуты, по которым ищется элемент у хозяина окна. */
const KEYS = ["action", "id", "uuid", "side", "i", "node", "track", "game", "seat", "index", "level", "list", "kind", "path", "mode",
  "delta", "die", "face", "bet", "mod", "spectatorBet", "gwentSkill", "gwentFaction", "knivesSkill",
  "brawlBet", "brawlBetSide", "cardId", "row", "stance", "faction", "amount", "choiceId", "cheater",
  "player", "spectator", "tab", "squadId", "heroId", "heroAct"];

/**
 * Зарегистрировать окно для общего стола.
 * @param {string} kind — «battle», «tavern»
 * @param {Function} AppClass — класс окна; зритель создаётся как new AppClass({ viewer: true, id })
 */
export function registerSharedView(kind, AppClass) {
  KINDS[kind] = AppClass;
}

/** Снимок только из данных (без документов и функций) — его можно переслать. */
const plain = context => JSON.parse(JSON.stringify(context, (k, v) => (typeof v === "function" ? undefined : v)));

/**
 * Хозяин окна: разослать снимок.
 * Поддерживает опциональную проекцию контекста на каждого зрителя (`projectContext(context, userId)` или `privateByUser`),
 * чтобы скрытые данные (рука Гвинта, тайное шулерство, выбранный приём ринга) никогда не попадали в DOM чужого клиента.
 * @param {string} kind
 * @param {Application} app — окно хозяина
 * @param {{context: object, actors: Actor[], showAll: boolean, title?: string, projectContext?: Function, privateByUser?: object}} snap
 */
export function shareView(kind, app, { context, actors, showAll = false, title = "", projectContext = null, privateByUser = null }) {
  if (!game.ready) return;
  hosts.set(kind, app);
  const participants = game.users.filter(u => u.active && !u.isSelf
    && (u.isGM || actors.some(a => a?.testUserPermission?.(u, "OWNER")))).map(u => u.id);
  app.participants = participants;
  const audience = showAll ? game.users.filter(u => u.active && !u.isSelf).map(u => u.id) : participants;
  const audienceSet = new Set(audience);
  const prev = lastAudience.get(kind) ?? new Set();
  const dropped = [...prev].filter(id => !audienceSet.has(id));
  lastAudience.set(kind, audienceSet);
  if (dropped.length) broadcast("sharedViewClose", { kind, session: app.session, targets: dropped }, { recipients: dropped });
  if (!audience.length) {
    sent.delete(kind);
    return;
  }
  const hasPerUser = typeof projectContext === "function" || (privateByUser && typeof privateByUser === "object");
  if (hasPerUser) {
    let perUserSent = sent.get(kind);
    if (!(perUserSent instanceof Map)) {
      perUserSent = new Map();
      sent.set(kind, perUserSent);
    }
    for (const oldUid of [...perUserSent.keys()]) {
      if (!audienceSet.has(oldUid)) perUserSent.delete(oldUid);
    }
    const participantSet = new Set(participants);
    for (const uid of audience) {
      let projected = typeof projectContext === "function" ? projectContext(context, uid) : context;
      if (privateByUser && Object.prototype.hasOwnProperty.call(privateByUser, uid) && privateByUser[uid]) {
        projected = { ...projected, ...privateByUser[uid] };
      }
      const isPart = participantSet.has(uid);
      const userCtx = plain(projected);
      const uKey = JSON.stringify({ title, host: game.user.name, session: app.session, isPart, context: userCtx });
      if (perUserSent.get(uid) === uKey) continue;
      perUserSent.set(uid, uKey);
      // Адресная рассылка персонального контекста конкретному игроку (0 лишнего трафика и 0 чужих секретов)
      broadcast("sharedView", {
        kind,
        session: app.session,
        title,
        host: game.user.name,
        targetUserId: uid,
        audience: [uid],
        participants,
        context: userCtx
      }, { recipients: [uid] });
    }
    return;
  }
  const payload = { kind, session: app.session, title, host: game.user.name, audience, participants, context: plain(context) };
  // Перерисовка без перемен (наведение, тот же ход) — снимок не рассылается повторно
  const key = JSON.stringify(payload);
  if (sent.get(kind) === key) return;
  sent.set(kind, key);
  broadcast("sharedView", payload, { recipients: audience });
}

/** Хозяин окна закрыл его — у остальных окно тоже закрывается. */
export function closeView(kind, app) {
  if (hosts.get(kind) === app) hosts.delete(kind);
  sent.delete(kind);
  lastAudience.delete(kind);
  if (game.ready) broadcast("sharedViewClose", { kind, session: app.session });
}

/** Контекст окна из снимка хозяина. */
export function viewerContext(app) {
  return {
    ...(app.snapshot ?? {}),
    viewer: true,
    gm: false,
    isGM: false,
    canSuddenCheck: false,
    viewHost: app.viewHost ?? "",
    viewCanAct: !!app.canAct
  };
}

/** Как найти элемент у хозяина: его data-атрибуты и data-атрибуты предков (кто в каком месте стола). */
function locate(el, root) {
  const attrs = node => Object.fromEntries(Object.entries(node.dataset ?? {}).filter(([k]) => KEYS.includes(k)));
  const chain = [];
  for (let n = el.parentElement; n && n !== root; n = n.parentElement) {
    const a = attrs(n);
    if (Object.keys(a).length) chain.unshift(a);
  }
  return { self: { ...attrs(el), tag: el.tagName.toLowerCase(), name: el.getAttribute("name") ?? "" }, chain };
}

/** Разрешённые теги, локальные действия зрителя и строгие белые списки удалённых кликов/правок по виду окна. */
const ALLOWED_TAGS = new Set(["button", "a", "input", "select", "textarea", "span", "div", "li"]);
const LOCAL_VIEWER_ACTIONS = new Set(["open", "openActor", "openUnit", "openRules", "brawlNotes"]);
const HOST_LOCAL_ACTIONS = new Set(["showAll", "close"]);
const ALLOWED_ACTIONS_BY_KIND = {
  battle: new Set(),
  siege: new Set(["heroRoleAct"]),
  tavern: new Set([
    "turn",
    "pokerDie", "pokerReroll", "pokerStand", "pokerCheat", "pokerCheatFace", "pokerShow",
    "pokerRaise", "pokerCall", "pokerFold", "pokerExposeCheat", "pokerNextHand",
    "gwentPlayCard", "gwentPass", "gwentPickChoice", "gwentCancelChoice",
    "brawlStance", "brawlResolve", "brawlYield",
    "filletSpeed", "filletStop",
    "knivesDouble"
  ])
};
const TAVERN_ACTOR_ACTIONS = new Set([
  "pokerDie", "pokerReroll", "pokerStand", "pokerCheat", "pokerCheatFace",
  "pokerRaise", "pokerCall", "pokerFold", "pokerExposeCheat",
  "gwentPlayCard", "gwentPass", "gwentPickChoice", "gwentCancelChoice",
  "brawlStance", "brawlYield",
  "knivesDouble"
]);
const ALLOWED_CHANGE_NAMES_BY_KIND = {
  battle: new Set(),
  siege: new Set(),
  tavern: new Set()
};
const ALLOWED_CHANGE_DATA_BY_KIND = {
  battle: new Set(),
  siege: new Set(),
  tavern: new Set(["bet", "spectatorBet", "gwentSkill", "gwentFaction", "brawlBet", "brawlBetSide", "knivesSkill"])
};
const KEY_SET = new Set(KEYS);

/** Найти у хозяина элемент по описанию locate (строго внутри .window-content и по белому списку тегов). */
function find(root, { self, chain } = {}) {
  if (!root || !self || typeof self !== "object") return null;
  const tag = String(self.tag ?? "").toLowerCase();
  if (!ALLOWED_TAGS.has(tag)) return null;
  if (self.action) {
    const act = String(self.action);
    if (LOCAL_VIEWER_ACTIONS.has(act) || HOST_LOCAL_ACTIONS.has(act)) return null;
  }
  const sel = a => {
    if (!a || typeof a !== "object") return "";
    return Object.entries(a)
      .filter(([k]) => KEY_SET.has(k))
      .map(([k, v]) => `[data-${k.replace(/[A-Z]/g, c => "-" + c.toLowerCase())}="${CSS.escape(String(v))}"]`)
      .join("");
  };
  const own = tag + sel(self) + (self.name ? `[name="${CSS.escape(String(self.name))}"]` : "");
  const steps = Array.isArray(chain) ? chain.slice(0, 12).map(sel).filter(Boolean) : [];
  const path = [...steps, own].join(" ");
  const el = path ? root.querySelector(path) : null;
  if (!el || el.disabled || el.closest(".window-header")) return null;
  const elAct = el.dataset?.action;
  if (elAct && (LOCAL_VIEWER_ACTIONS.has(elAct) || HOST_LOCAL_ACTIONS.has(elAct))) return null;
  return el;
}

/** Извлечь UUID актёра из клика/элемента таверны (элемент, self, предок, chain). */
function extractClickUuid(el, click) {
  const fromEl = el?.dataset?.uuid || el?.closest?.("[data-uuid]")?.dataset?.uuid || "";
  if (fromEl) return fromEl;
  if (click?.self?.uuid) return String(click.self.uuid);
  if (Array.isArray(click?.chain)) {
    for (let i = click.chain.length - 1; i >= 0; i--) {
      if (click.chain[i]?.uuid) return String(click.chain[i].uuid);
    }
  }
  return "";
}

/** Проверка прав на удалённый клик по элементу в общем окне хозяина. */
function canRemoteClick({ kind, app, el, click, sender, userId }) {
  const action = String(el?.dataset?.action ?? "");
  if (!action || LOCAL_VIEWER_ACTIONS.has(action) || HOST_LOCAL_ACTIONS.has(action)) return false;
  if (sender.isGM) return true;
  const allowed = ALLOWED_ACTIONS_BY_KIND[kind];
  if (!allowed?.has(action)) return false;

  if (kind === "siege") {
    const actKey = String(el.dataset?.heroAct ?? "");
    if (!actKey || actKey === "duel") return false;
    const heroId = el.closest("[data-hero-id]")?.dataset?.heroId ?? "";
    const hero = heroId ? game.actors.get(heroId) : null;
    return !!hero && userOwnsAny(userId, hero);
  }

  if (kind === "tavern") {
    if (TAVERN_ACTOR_ACTIONS.has(action)) {
      const uuid = extractClickUuid(el, click);
      if (click?.self?.uuid && String(click.self.uuid) !== uuid) return false;
      const actor = resolveActor(uuid);
      return !!actor && userOwnsAny(userId, actor);
    }
    if (action === "filletSpeed" || action === "filletStop" || (action === "turn" && app.game === "fillet")) {
      const solo = resolveActor(app.players?.[0]?.uuid);
      return !!solo && userOwnsAny(userId, solo);
    }
    if (action === "pokerShow") {
      if (app.game !== "poker") return false;
      if (app.tavernState?.pendingRaise) return false;
      const players = Array.isArray(app.players) ? app.players : [];
      const active = players.filter(p => !p.out);
      const allActed = active.length >= 2 && active.every(p => p.acted);
      if (!allActed) return false;
      return players.some(p => userOwnsAny(userId, resolveActor(p.uuid)));
    }
    if (action === "pokerNextHand") {
      if (app.game !== "poker" || !app.tavernState?.handDone || app.tavernState?.done) return false;
      const players = Array.isArray(app.players) ? app.players : [];
      return players.some(p => userOwnsAny(userId, resolveActor(p.uuid)));
    }
    if (action === "brawlResolve") {
      if (app.game !== "brawl" || !app.tavernState?.ringActive || app.tavernState?.done) return false;
      const fighters = Array.isArray(app.players) ? app.players.slice(0, 2) : [];
      if (fighters.length < 2 || !fighters.every(f => f.stance)) return false;
      return fighters.some(f => userOwnsAny(userId, resolveActor(f.uuid)));
    }
    if (action === "turn") {
      if (app.game === "knives" && app.tavernState?.started) {
        const curUuid = app.tavernState?.turnQueue?.[app.tavernState?.turnPos ?? 0];
        const cur = curUuid ? resolveActor(curUuid) : null;
        return !!cur && userOwnsAny(userId, cur);
      }
      return Array.isArray(app.players) && app.players.some(p => userOwnsAny(userId, resolveActor(p.uuid)));
    }
    return false;
  }

  return false;
}

/** Проверка прав на удалённое изменение input/select/textarea в общем окне хозяина. */
function canRemoteChange({ kind, el, sender, userId }) {
  if (!el?.matches?.("input, select, textarea")) return false;
  if (sender.isGM) return true;
  const name = el.getAttribute("name") ?? "";
  if (name) {
    return !!ALLOWED_CHANGE_NAMES_BY_KIND[kind]?.has(name);
  }
  const allowedData = ALLOWED_CHANGE_DATA_BY_KIND[kind];
  if (!allowedData?.size) return false;
  const matchedKey = [...allowedData].find(k => el.dataset?.[k] !== undefined);
  if (!matchedKey) return false;
  if (kind === "tavern") {
    const actor = resolveActor(el.dataset[matchedKey]);
    return !!actor && userOwnsAny(userId, actor);
  }
  return false;
}

/**
 * Окно зрителя после отрисовки. Участник — щелчки по кнопкам и правки полей уходят хозяину; зритель — только смотрит
 * (открыть лист актёра можно).
 */
export function wireViewer(app) {
  const el = app.element;
  if (!el) return;
  const body = el.querySelector(".window-content") ?? el;
  el.classList.add("vd-viewer");
  // Зритель мог стать участником (его актёр вошёл в битву) — пометку «только смотрит» снять: корень окна тот же
  el.classList.toggle("vd-viewer-only", !app.canAct);
  // Только внутри .window-content: кнопку закрытия в .window-header и локальную справку не трогаем
  if (!app.canAct) {
    for (const x of body.querySelectorAll("input, select, textarea, button")) {
      if (LOCAL_VIEWER_ACTIONS.has(x.dataset?.action)) continue;
      x.disabled = true;
    }
  }
  if (body._vdWired) return;
  body._vdWired = true;
  body.addEventListener("click", ev => {
    const t = ev.target.closest("[data-action]");
    if (!t || !body.contains(t) || LOCAL_VIEWER_ACTIONS.has(t.dataset.action)) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (!app.canAct || t.disabled || t.getAttribute("aria-disabled") === "true") return;
    const hostRecip = app.hostId ? { recipients: [app.hostId] } : null;
    broadcast("sharedViewAction", { kind: app.viewKind, session: app.session, click: locate(t, el) }, hostRecip);
  }, true);
  body.addEventListener("change", ev => {
    const t = ev.target;
    if (!t.matches?.("input, select, textarea")) return;
    ev.stopImmediatePropagation();
    if (!app.canAct || t.disabled) return;
    const hostRecip = app.hostId ? { recipients: [app.hostId] } : null;
    broadcast("sharedViewAction", { kind: app.viewKind, session: app.session, change: { ...locate(t, el),
      value: t.type === "checkbox" ? t.checked : t.value } }, hostRecip);
  }, true);
}

async function getOrCreateViewer(kind) {
  const existing = viewers.get(kind);
  if (existing) return existing;
  if (viewerLoading.has(kind)) return viewerLoading.get(kind);
  const entry = KINDS[kind];
  if (!entry) return null;
  const loading = (async () => {
    const AppClass = typeof entry === "function" && !entry.prototype ? await entry() : entry;
    if (!AppClass) return null;
    let app = viewers.get(kind);
    if (!app) {
      app = new AppClass({ viewer: true, id: `vedmak-${kind}-view` });
      viewers.set(kind, app);
    }
    return app;
  })().finally(() => viewerLoading.delete(kind));
  viewerLoading.set(kind, loading);
  return loading;
}

export function registerSharedViews() {
  const sanitize = s => (foundry.utils.cleanHTML ?? foundry.utils.escapeHTML)(String(s ?? ""));
  const sanitizeLogValue = (val, depth = 0) => {
    if (typeof val === "string") return sanitize(val);
    if (depth >= 6 || !val || typeof val !== "object") return val;
    if (Array.isArray(val)) return val.map(v => sanitizeLogValue(v, depth + 1));
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = sanitizeLogValue(v, depth + 1);
    return out;
  };
  registerBroadcast("sharedView", async ({ kind, session, title, targetUserId, audience, participants, context, byUser } = {}, userId) => {
    if (targetUserId && targetUserId !== game.user.id) return;
    const sender = game.users.get(userId);
    if (!sender || !Array.isArray(audience) || !audience.includes(game.user.id) || dismissed.has(session)) return;
    if ((kind === "battle" || kind === "siege") && !sender.isGM) return;
    // Не-ГМ не может открывать sharedView у ведущего (защита от поддельного хоста таверны и GM-прокси)
    if (game.user.isGM && !sender.isGM) return;
    const rawCtx = byUser && typeof byUser === "object"
      ? (Object.prototype.hasOwnProperty.call(byUser, game.user.id) ? byUser[game.user.id] : null)
      : context;
    if (!rawCtx || typeof rawCtx !== "object") return;
    const app = await getOrCreateViewer(kind);
    if (!app || dismissed.has(session)) return;
    const safeCtx = { ...rawCtx };
    delete safeCtx.byUser;
    if (Array.isArray(safeCtx.log)) safeCtx.log = safeCtx.log.map(item => sanitizeLogValue(item));
    const isParticipant = Array.isArray(participants) && participants.includes(game.user.id);
    const canAct = kind === "battle" ? (game.user.isGM && isParticipant) : isParticipant;
    Object.assign(app, { viewKind: kind, session, snapshot: safeCtx, hostId: userId, viewHost: sender.name,
      viewTitle: String(title ?? ""), canAct });
    await app.render({ force: true });
  });
  registerBroadcast("sharedViewClose", ({ kind, session, targets }, userId) => {
    if (Array.isArray(targets) && !targets.includes(game.user.id)) return;
    const app = viewers.get(kind);
    const sender = game.users.get(userId);
    if (app?.session === session && (app.hostId === userId || sender?.isGM)) app.close({ fromHost: true });
  });
  // У хозяина: щелчок или правка участника — строго по белому списку вида окна и проверке владения
  registerBroadcast("sharedViewAction", async ({ kind, session, click, change }, userId) => {
    const sender = game.users.get(userId);
    if (!sender?.active) return;
    const app = hosts.get(kind);
    if (!app?.rendered || app.session !== session || !app.participants?.includes(userId)) return;
    const root = app.element?.querySelector(".window-content");
    if (!root) return;
    if (click) {
      const el = find(root, click);
      if (el && canRemoteClick({ kind, app, el, click, sender, userId })) {
        el.dataset.vdRemote = "1";
        try { el.click(); } finally { delete el.dataset.vdRemote; }
      }
    }
    if (change) {
      const input = find(root, change);
      if (!input || !canRemoteChange({ kind, el: input, sender, userId })) return;
      if (input.type === "checkbox") input.checked = !!change.value;
      else input.value = change.value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      // Правка без перерисовки (ставка, выбор навыка) — снимок всё равно разойтись должен
      setTimeout(() => app.rendered && app.render(), 50);
    }
  });
}

/** Зритель закрыл окно сам — эта игра больше не открывается у него сама. */
export function viewerClosed(app, options = {}) {
  if (!options.fromHost && app.session) {
    dismissed.add(app.session);
    // Аудит R3 (PERF-3): помним лишь последние закрытые показы
    if (dismissed.size > 200) dismissed.delete(dismissed.values().next().value);
  }
}
