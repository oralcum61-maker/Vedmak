// «Нексус» — замена навигации сцен Foundry (PLAN 4.181). Слева сверху бирка «где вы и где игроки»; по ней раскрывается
// доска мест: сцены по папкам с миниатюрами, вложенные папки — бусинами. Ведущий переводит отряд (жетоны игроков с
// активной сцены — на выбранную, сцена становится активной), делает сцену активной, смотрит сам и открывает сцену
// игрокам. Игрок видит только открытые ему сцены и переходит сам — посмотреть или вместе со своим жетоном (жетон
// переносит клиент ведущего). Новые, переименованные и удалённые сцены и папки доска подхватывает сама: она собирается
// из game.scenes при каждой перерисовке, а перерисовку зовут хуки документов.

import { SYSTEM_ID, compareRu, setting, esc } from "../util.mjs";
import { asGM, registerGMHandler } from "../core/sockets.mjs";
import { ccEnabled } from "../config/campaign-chronicles.mjs";
import {
  SCENE_LAYERS, formatElevationRange, isIndoorLevel, setLevelIndoor, setLevelDarkness,
  nextLevelElevation, shiftLevelObjects, cloneLevelWithLayers, countLayerDocsOnLevel,
  tokenLevelId, levelBaseElevation, syncBoundRegionsElevation, cleanupLevelServiceRegions,
  switchToDocument
} from "../core/levels.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const LIMITED = CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
const NONE = CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;
/** Область прибытия на сцене: жетоны встают в неё (иначе — в середину сцены). */
const ENTRY_RE = /^(вход|прибытие|нексус)/i;
/** Разделители «Папка - место» в названии сцены. */
const SEPARATORS = ["-", "—", "–", ":"];

/** Открыта ли сцена игрокам: «по умолчанию» или кому-то из игроков — не ниже «ограниченного». */
export function openToPlayers(scene) {
  if ((scene.ownership.default ?? NONE) >= LIMITED) return true;
  return game.users.some(u => !u.isGM && (scene.ownership[u.id] ?? NONE) >= LIMITED);
}

/** Жетоны игроков на сцене (видимые; у игрока — только свои). */
function partyTokens(scene, user = null) {
  if (!scene) return [];
  return scene.tokens.filter(t => t.actor && !t.hidden
    && (user ? !user.isGM && t.testUserPermission(user, "OWNER") : t.actor.hasPlayerOwner));
}

/** Область прибытия: своя «Вход…» на целевом этаже сцены или временная — квадрат 3×3 клетки в середине сцены. */
function entryRegion(scene, targetLevelId = null) {
  const levelId = (targetLevelId && scene.levels?.get(targetLevelId) ? targetLevelId : null)
    ?? scene.initialLevel?.id ?? scene.levels?.sorted?.[0]?.id ?? null;
  const own = scene.regions.find(r => ENTRY_RE.test(r.name)
    && (!levelId || !r.levels?.size || r.levels.has(levelId)));
  if (own) return { region: own, levelId };
  const d = scene.dimensions;
  const size = d.size * 3;
  const x = d.sceneRect.x + (d.sceneRect.width - size) / 2;
  const y = d.sceneRect.y + (d.sceneRect.height - size) / 2;
  const lvl = levelId ? scene.levels?.get(levelId) : null;
  const elevation = lvl ? { bottom: lvl._source.elevation.bottom, top: lvl._source.elevation.top } : { bottom: null, top: null };
  const region = new CONFIG.Region.documentClass({
    name: "Нексус",
    levels: levelId ? [levelId] : [],
    elevation,
    shapes: [{ type: "rectangle", x, y, width: size, height: size }]
  }, { parent: scene });
  return { region, levelId };
}

/**
 * Перенести жетоны на сцену (только клиент ведущего): телепортом Foundry — со всеми данными жетона.
 * Всегда явно указывает целевой `level`, чтобы многоуровневый регион «Вход» не падал с ошибкой v14.
 * @returns {Promise<{moved: number, levelId: string|null}>}
 */
export async function carryTokens(scene, tokens, { levelId = null } = {}) {
  const { region, levelId: resolvedLevel } = entryRegion(scene, levelId);
  const crossScene = tokens.filter(t => t.parent !== scene);
  const sameScene = resolvedLevel
    ? tokens.filter(t => t.parent === scene && tokenLevelId(t) !== resolvedLevel)
    : [];
  let moved = 0;
  if (crossScene.length) {
    const opts = { placement: "random", snap: true, pan: false };
    if (resolvedLevel) opts.level = resolvedLevel;
    await region.teleportTokens(crossScene, opts);
    moved += crossScene.length;
  }
  if (sameScene.length) {
    const destBase = levelBaseElevation(scene, resolvedLevel);
    if (typeof scene.moveTokens === "function") {
      const moves = Object.fromEntries(sameScene.map(t => [t.id, { destination: { level: resolvedLevel, elevation: destBase } }]));
      await scene.moveTokens(moves, { animate: false, constrainOptions: { ignoreWalls: true } });
    } else {
      await scene.updateEmbeddedDocuments("Token", sameScene.map(t => ({ _id: t.id, level: resolvedLevel, elevation: destBase })), { animate: false });
    }
    moved += sameScene.length;
  }
  return { moved, levelId: resolvedLevel };
}

/** Перенести всех живых героев отряда с активной сцены на целевую сцену (или другой этаж текущей) и активировать её (только ведущий). */
export async function transferPartyToScene(scene, { levelId = null } = {}) {
  if (!game.user?.isGM || !scene) return { moved: 0, levelId: null };
  const srcScene = game.scenes.active ?? canvas?.scene;
  const sameScene = !!srcScene && srcScene.id === scene.id;
  const validLevel = (levelId && scene.levels?.get(levelId)) ? levelId : null;
  const tokens = !srcScene ? []
    : sameScene ? (validLevel ? partyTokens(srcScene).filter(t => tokenLevelId(t) !== validLevel) : [])
    : partyTokens(srcScene);
  const res = tokens.length
    ? await carryTokens(scene, tokens, { levelId: validLevel })
    : { moved: 0, levelId: validLevel ?? scene.initialLevel?.id ?? scene.levels?.sorted?.[0]?.id ?? null };
  if (scene.active) {
    scene.pullUsers(game.users, res.levelId ? { level: res.levelId } : {});
    if (res.levelId && (canvas?.scene?.id !== scene.id || canvas?.level?.id !== res.levelId)) {
      await scene.view({ level: res.levelId });
    }
  } else {
    await scene.activate();
    if (res.levelId) {
      scene.pullUsers(game.users, { level: res.levelId });
      await scene.view({ level: res.levelId });
    }
  }
  return res;
}

/** Обработчик ведущего: игрок переходит со своими жетонами на открытую ему сцену и выбранный этаж. */
async function travelForUser({ sceneId, tokenUuids, levelId = null }, userId) {
  const user = game.users.get(userId);
  const scene = game.scenes.get(sceneId);
  if (!user || !scene) return;
  if (!user.isGM && scene.getUserLevel(user) < LIMITED) {
    return console.warn(`vedmak | нексус: у ${user.name} нет доступа к сцене ${scene.name}`);
  }
  let safeLevel = (levelId && scene.levels?.get(levelId)) ? levelId : null;
  // Защита прав (P3): не-ведущий может выбрать только стартовый этаж, этаж со своим токеном (OBSERVER+) или любой при выкл. tokenVision
  if (safeLevel && !user.isGM && scene.tokenVision) {
    const isInitial = scene.initialLevel?.id === safeLevel;
    const hasObservedTok = scene.tokens.some(t => tokenLevelId(t) === safeLevel && t.testUserPermission(user, "OBSERVER"));
    if (!isInitial && !hasObservedTok) {
      console.warn(`vedmak | нексус: отклонён переход ${user.name} на закрытый этаж ${safeLevel} сцены ${scene.name}`);
      safeLevel = scene.initialLevel?.id ?? null;
    }
  }
  const tokens = (Array.isArray(tokenUuids) ? tokenUuids : []).map(u => fromUuidSync(u))
    .filter(t => t?.documentName === "Token" && t.testUserPermission(user, "OWNER")
      && (user.isGM || (!t.hidden && (t.parent?.getUserLevel(user) ?? 0) >= LIMITED)));
  const { levelId: resolvedLevel } = await carryTokens(scene, tokens, { levelId: safeLevel });
  if (!user.isSelf) scene.pullUsers([user], resolvedLevel ? { level: resolvedLevel } : {});
}

export class SceneNexus extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-nexus",
    tag: "nav",
    classes: ["vedmak", "vd-nexus"],
    window: { frame: false, positioned: false },
    actions: {
      toggle: SceneNexus.#onToggle,
      pick: SceneNexus.#onPick,
      closePop: SceneNexus.#onClosePop,
      fold: SceneNexus.#onFold,
      view: SceneNexus.#onView,
      activate: SceneNexus.#onActivate,
      travel: SceneNexus.#onTravel,
      access: SceneNexus.#onAccess,
      configure: SceneNexus.#onConfigure,
      viewLevel: SceneNexus.#onViewLevel,
      closeLevelMenu: SceneNexus.#onCloseLevelMenu,
      levelUp: SceneNexus.#onLevelUp,
      levelDown: SceneNexus.#onLevelDown,
      levelConfig: SceneNexus.#onLevelConfig,
      addLevel: SceneNexus.#onAddLevel,
      openStudio: SceneNexus.#onOpenStudio,
      levelStep: SceneNexus.#onLevelStep,
      levelToggleVis: SceneNexus.#onLevelToggleVis,
      levelVisPreset: SceneNexus.#onLevelVisPreset,
      levelInitial: SceneNexus.#onLevelInitial,
      levelIndoor: SceneNexus.#onLevelIndoor,
      levelPull: SceneNexus.#onLevelPull,
      levelClone: SceneNexus.#onLevelClone,
      levelPreload: SceneNexus.#onLevelPreload,
      levelDelete: SceneNexus.#onLevelDelete,
      toggleChronicles: SceneNexus.#onToggleChronicles,
      openChronicle: SceneNexus.#onOpenChronicle,
      focusMyToken: SceneNexus.#onFocusMyToken
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/scene-nexus.hbs", scrollable: [".nx-groups"] }
  };

  static #instance = null;
  static get instance() { return SceneNexus.#instance ??= new SceneNexus(); }

  /** Включить нексус вместо навигации Foundry (или вернуть её). */
  static refresh() {
    if (!game.ready) return;
    const on = setting("sceneNexus", true);
    document.body.classList.toggle("vd-nexus-on", on);
    document.body.classList.toggle("vd-nexus-open", on && setting("sceneNexusOpen", false));
    if (!on) {
      document.body.classList.remove("vd-nexus-chron-open", "vd-nexus-lvl-open");
    }
    if (on) SceneNexus.schedule();
    else if (SceneNexus.#instance?.rendered) {
      SceneNexus.#instance.chroniclesOpen = false;
      SceneNexus.#instance.levelMenu = null;
      SceneNexus.#instance.close({ animate: false });
    }
  }

  static #timer = null;
  /** Перерисовка с задержкой: пачка правок сцен, жетонов и пользователей — одна перерисовка. */
  static schedule() {
    if (!game.ready || !setting("sceneNexus", true)) return;
    clearTimeout(SceneNexus.#timer);
    SceneNexus.#timer = setTimeout(() => SceneNexus.instance.render({ force: true }), 60);
  }

  static #hooksRegistered = false;
  static registerHooks() {
    if (SceneNexus.#hooksRegistered) return;
    SceneNexus.#hooksRegistered = true;
    const again = () => SceneNexus.schedule();
    const againIfOpen = () => { if (SceneNexus.#instance?.open) SceneNexus.schedule(); };
    const againIfOpenOrLevels = () => {
      if (SceneNexus.#instance?.open || (canvas?.scene?.levels?.size ?? 0) > 1) SceneNexus.schedule();
    };
    for (const hook of ["createScene", "deleteScene", "canvasReady", "renderSceneNavigation", "userConnected"]) Hooks.on(hook, again);
    // updateScene приходит и при смене темноты/погоды календаря: перерисовываем только при смене значимых полей
    const SCENE_KEYS = ["name", "navName", "thumb", "active", "folder", "sort", "ownership", "navigation", "initialLevel", "tokenVision"];
    Hooks.on("updateScene", (scene, changes) => {
      if (SCENE_KEYS.some(k => k in changes)) again();
    });
    for (const hook of ["createToken", "deleteToken"]) Hooks.on(hook, againIfOpenOrLevels);
    for (const hook of ["createFolder", "updateFolder", "deleteFolder"]) Hooks.on(hook, f => { if (f.type === "Scene") againIfOpen(); });
    // Этажи сцены (Scene Levels ядра v14; модуль Levels переносит в них старые этажи): список под биркой
    for (const hook of ["createLevel", "updateLevel", "deleteLevel"]) Hooks.on(hook, again);
    // Регионы укрытия от погоды влияют на значок «Помещение» и панель этажа
    for (const hook of ["createRegion", "updateRegion", "deleteRegion"]) {
      Hooks.on(hook, () => { if (SceneNexus.#instance?.levelMenu || (canvas?.scene?.levels?.size ?? 0) > 1) again(); });
    }
    // Видимость и этаж жетона меняют, кого можно перевести и счётчики жетонов на этажах
    Hooks.on("updateToken", (doc, changes) => { if ("hidden" in changes || "level" in changes) againIfOpenOrLevels(); });
    // Выделение жетонов — кого переносить; перерисовка только при открытом окне места
    Hooks.on("controlToken", () => { if (SceneNexus.#instance?.pop) again(); });
    Hooks.on("updateUser", (user, changes) => { if ("viewedScene" in changes || "viewedLevel" in changes || "role" in changes) again(); });
    // Панель этажа и меню «Хроники» закрываются щелчком мимо них и клавишей Esc
    const againIfChron = () => { if (SceneNexus.#instance?.chroniclesOpen) SceneNexus.schedule(); };
    Hooks.on("vedmak.campaignChroniclesChanged", againIfChron);
    Hooks.on("vedmak.huntersPathChanged", againIfChron);
    Hooks.on("updateSetting", s => {
      if (!s?.key?.startsWith(`${SYSTEM_ID}.`)) return;
      if (["investigation", "huntersPath", "contracts", "mysteries"].some(k => s.key === `${SYSTEM_ID}.${k}`)) againIfChron();
    });
    document.addEventListener("pointerdown", ev => {
      const nx = SceneNexus.#instance;
      if (nx?.levelMenu && !ev.target.closest?.(".nx-lvlmenu, .nx-level")) nx.#closeLevelMenu();
      if (nx?.chroniclesOpen && !ev.target.closest?.(".nx-chron-menu, .nx-chron-btn")) nx.#closeChronicles();
    }, true);
    document.addEventListener("keydown", ev => {
      if (ev.key !== "Escape") return;
      const nx = SceneNexus.#instance;
      if (nx?.levelMenu) nx.#closeLevelMenu();
      if (nx?.chroniclesOpen) nx.#closeChronicles();
    });
    if (game.ready) SceneNexus.refresh();
    else Hooks.once("ready", () => SceneNexus.refresh());
    registerGMHandler("nexusTravel", travelForUser);
  }

  /**
   * Название в папке: «Майена - площадь» в папке «Майена» — «Площадь» (полное — в подсказке и поиске).
   * @param {string} name
   * @param {string[]} prefixes — названия папок, от ближней к верхней
   */
  static short(name, prefixes) {
    const low = name.toLowerCase();
    for (const p of prefixes) {
      if (!low.startsWith(p.toLowerCase())) continue;
      const rest = name.slice(p.length).trimStart();
      if (!SEPARATORS.includes(rest[0])) continue;
      const tail = rest.slice(1).trim();
      if (tail) return tail[0].toUpperCase() + tail.slice(1);
    }
    return name;
  }

  /** Раскрыта ли доска — помнится у клиента. */
  get open() { return setting("sceneNexusOpen", false); }
  set open(v) { game.settings.set(SYSTEM_ID, "sceneNexusOpen", !!v); }

  /** Свёрнутые папки — у клиента. */
  get folded() { return new Set(setting("sceneNexusFolded", [])); }

  /** Сцена во всплывающем окне. */
  pop = null;
  /** Этаж в панели правой кнопки (только у ведущего). */
  levelMenu = null;
  /** Раскрыто ли быстрое меню «Хроники и кампания». */
  chroniclesOpen = false;
  query = "";

  _insertElement(element) {
    const column = document.getElementById("ui-left-column-2");
    if (column) column.prepend(element);
    else document.body.append(element);
    return element;
  }

  /* ------------------------------ Данные ------------------------------ */

  /** Пользователи по сценам: кто где смотрит (пип ведущего игрокам не раскрывается). */
  #pips(gm = game.user.isGM) {
    const out = {};
    for (const u of game.users) {
      if (!u.active || !u.viewedScene) continue;
      if (!gm && u.isGM) continue;
      (out[u.viewedScene] ??= []).push({ name: u.name, letter: u.name[0], color: u.color.css });
    }
    return out;
  }

  /**
   * Этажи сцены сверху вниз — как в навигации Foundry, которую заменяет нексус: доступные пользователю (ведущему — все).
   * На многоэтажной сцене игрок всегда видит хотя бы свой текущий этаж (без спойлера врагов и пипа ведущего).
   */
  #levels(scene, gm) {
    if (!scene?.levels || scene.levels.size < 2) return null;
    const rawAvail = Array.from(scene.availableLevels ?? []);
    const available = rawAvail.length ? rawAvail : (canvas.scene === scene && canvas.level ? [canvas.level] : []);
    if (!available.length) return null;
    const current = canvas.scene === scene ? canvas.level?.id : null;
    const units = scene.grid?.units || "";
    const initId = scene.initialLevel?.id ?? null;
    return available.toReversed().map(level => {
      // Игроку считаем только его/союзные видимые токены (без спойлера врагов в тумане!)
      const tokenCount = scene.tokens.filter(t => {
        if (tokenLevelId(t) !== level.id) return false;
        if (gm) return true;
        return !t.hidden && (t.testUserPermission(game.user, "OBSERVER") || t.actor?.hasPlayerOwner);
      }).length;
      return {
        id: level.id,
        name: level.name || "Этаж",
        range: formatElevationRange(level, units),
        view: level.id === current,
        menu: level.id === this.levelMenu,
        isInitial: level.id === initId,
        hasVis: gm && (level.visibility?.levels?.size ?? 0) > 0,
        indoor: isIndoorLevel(scene, level.id),
        tokenCount,
        users: game.users.filter(u => u.active && u.viewedScene === scene.id && u.viewedLevel === level.id && (gm || !u.isGM))
          .map(u => ({ name: u.name, letter: u.name[0], color: u.color.css }))
      };
    });
  }

  #item(scene, pips, gm, prefixes = []) {
    const open = openToPlayers(scene);
    const party = partyTokens(scene).length;
    const full = gm ? scene.name : (scene.navName || scene.name);
    const name = SceneNexus.short(full, prefixes);
    return {
      id: scene.id, name, full: name === full ? "" : full, search: full.toLowerCase(), thumb: scene.thumb,
      initial: name.trim()[0] ?? "?", active: scene.active, view: scene.isView, open, party, users: pips[scene.id] ?? [],
      css: [scene.active && "active", scene.isView && "view", gm && !open && "closed", this.pop === scene.id && "picked"].filter(Boolean).join(" ")
    };
  }

  async _prepareContext() {
    const gm = game.user.isGM;
    const open = this.open;
    const pips = this.#pips(gm);
    // Закрытая сцена игроку не видна вовсе — даже активная, на которой стоит отряд
    const shown = game.scenes.filter(s => gm || s.visible);
    const groups = [];
    // Доска с папками и жетонами отряда рисуется только когда Нексус раскрыт
    if (open) {
      const folded = this.folded;
      const bySort = (a, b) => (a.sort - b.sort) || compareRu(a.name, b.name);
      const scenesIn = (id, prefixes = []) => shown.filter(s => (s.folder?.id ?? null) === id).sort(bySort)
        .map(s => this.#item(s, pips, gm, prefixes));
      const folders = game.folders.filter(f => f.type === "Scene");
      const childrenOf = id => folders.filter(f => (f.folder?.id ?? null) === id).sort(bySort);
      // Вложенные папки любого уровня — бусинами внутри своей верхней папки
      const subsOf = (folder, prefixes) => childrenOf(folder.id).flatMap(f => {
        const inner = [f.name, ...prefixes];
        const scenes = scenesIn(f.id, inner);
        return [...(scenes.length ? [{ id: f.id, name: f.name, scenes }] : []), ...subsOf(f, inner)];
      });
      for (const f of childrenOf(null)) {
        const scenes = scenesIn(f.id, [f.name]);
        const subs = subsOf(f, [f.name]);
        const count = scenes.length + subs.reduce((n, s) => n + s.scenes.length, 0);
        if (!count) continue;
        groups.push({ id: f.id, name: f.name, color: f.color?.css ?? "", scenes, subs, count, folded: folded.has(f.id) });
      }
      const loose = scenesIn(null);
      if (loose.length) groups.push({ id: "", name: "Без папки", scenes: loose, subs: [], count: loose.length, folded: folded.has("") });
    }

    const here = canvas.scene;
    const live = game.scenes.active;
    const label = s => gm ? s.name : (s.navName || s.name);
    const known = s => gm || s.visible;
    return {
      gm, open, query: this.query,
      here: here ? (known(here) ? { id: here.id, name: label(here), thumb: here.thumb, initial: label(here)[0] }
        : { id: here.id, name: "Неизвестное место", thumb: "", initial: "?" }) : null,
      live: live && live !== here && known(live) ? { id: live.id, name: label(live) } : null,
      users: here ? pips[here.id] ?? [] : [],
      levels: here && known(here) ? this.#levels(here, gm) : null,
      levelMenu: gm && here ? this.#levelMenuContext(here) : null,
      showLevelTools: gm && !!here,
      levelCount: here?.levels?.size ?? 0,
      groups, total: shown.length,
      pop: this.open && this.pop ? this.#popContext(game.scenes.get(this.pop), gm) : null,
      chroniclesOpen: this.chroniclesOpen,
      chroniclesItems: this.chroniclesOpen ? this.#chroniclesItems(gm) : []
    };
  }

  /** Список пунктов единой панели «Хроники и кампания» для игроков и ведущего. */
  #chroniclesItems(gm) {
    const readList = key => {
      try { return game.settings.get(SYSTEM_ID, key)?.list ?? []; } catch { return []; }
    };
    const openContracts = readList("contracts")
      .filter(c => (gm || c.visible) && (c.status === "available" || c.status === "active")).length;
    const invOn = setting("investigation", true);
    const activeMysteries = invOn
      ? readList("mysteries").filter(m => (gm || m.visible) && !m.solved).length
      : 0;
    const wantedOn = ccEnabled("wantedHeat");

    const items = [
      {
        key: "browser",
        label: "Каталог компендиумов",
        sub: "Снаряжение, алхимия, магия",
        icon: "fa-solid fa-book-open",
        badge: ""
      },
      {
        key: "contracts",
        label: "Доска заказов и фракции",
        sub: wantedOn ? "Заказы, фракции и розыск" : "Заказы и репутация",
        icon: "fa-solid fa-scroll",
        badge: openContracts > 0 ? String(openContracts) : ""
      }
    ];
    if (invOn) {
      items.push({
        key: "investigation",
        label: "Расследования",
        sub: "Тайны, улики и фокус",
        icon: "fa-solid fa-magnifying-glass",
        badge: activeMysteries > 0 ? String(activeMysteries) : ""
      });
    }
    if (ccEnabled("continentalBank")) {
      items.push({
        key: "bank",
        label: "Континентальный банк",
        sub: "Счета, вклады и ссуды",
        icon: "fa-solid fa-landmark",
        badge: ""
      });
    }
    items.push({
      key: "tavern",
      label: "Игры в таверне",
      sub: "Покер на костях и ставки",
      icon: "fa-solid fa-mug-hot",
      badge: ""
    });
    if (ccEnabled("medicsLedger")) {
      items.push({
        key: "diseases",
        label: "Журнал медика",
        sub: "Хвори, диагностика, лечение",
        icon: "fa-solid fa-virus",
        badge: ""
      });
    }
    if (setting("huntersPath", false)) {
      items.push({
        key: "hunting",
        label: "Путь охотника",
        sub: "Выслеживание и разделка",
        icon: "fa-solid fa-paw",
        badge: ""
      });
    }
    items.push({
      key: "camp",
      label: "Привал отряда",
      sub: "Ночлег, лечение и костёр",
      icon: "fa-solid fa-campground",
      badge: ""
    });
    return items;
  }

  /**
   * Окно сцены: что можно сделать и кого перенести. Переносятся только выделенные жетоны текущей сцены — у игрока
   * только свои (автор: «только выделенные токены»; перевода всех разом нет).
   */
  #popContext(scene, gm) {
    if (!scene) return null;
    const source = canvas.scene;
    const tokens = scene === source ? [] : (canvas.tokens?.controlled ?? []).map(t => t.document)
      .filter(t => t.parent === source && (gm || t.isOwner))
      .map(t => ({ uuid: t.uuid, name: t.name, img: t.texture.src }));
    const avail = Array.from(gm ? (scene.levels?.sorted ?? []) : (scene.availableLevels ?? []));
    const defaultLvl = scene.initialLevel?.id ?? avail[0]?.id ?? "";
    const levels = avail.length >= 2
      ? avail.toReversed().map(l => ({ id: l.id, name: l.name || "Этаж", selected: l.id === defaultLvl }))
      : [];
    return {
      id: scene.id, name: gm ? scene.name : (scene.navName || scene.name), thumb: scene.thumb,
      folder: scene.folder?.name ?? "", active: scene.active, view: scene.isView, open: openToPlayers(scene),
      source: source?.name ?? "", here: scene === source, tokens, levels,
      entry: scene.regions.find(r => ENTRY_RE.test(r.name))?.name ?? ""
    };
  }

  /**
   * Панель этажа: имя, высота (низ/верх и быстрые шаги), сквозная видимость (`visibility.levels`),
   * перестановка, стартовый этаж, помещение/погода, клонирование, предзагрузка и удаление.
   */
  #levelMenuContext(scene) {
    const level = this.levelMenu && scene.levels.get(this.levelMenu);
    if (!level) return null;
    const sorted = scene.levels.sorted;
    const i = sorted.indexOf(level);
    const { bottom, top } = level._source.elevation;
    const vis = level.visibility?.levels ?? new Set();
    const otherLevels = sorted.toReversed()
      .filter(l => l.id !== level.id)
      .map(l => ({ id: l.id, name: l.name || "Этаж", checked: vis.has(l.id) }));
    const docTotal = SCENE_LAYERS.reduce((sum, m) => sum + countLayerDocsOnLevel(scene, m.collection, level.id, { includeAllLevels: false }), 0);
    return {
      id: level.id, name: level.name || "Этаж", bottom: bottom ?? "", top: top ?? "",
      units: scene.grid.units || "", up: i < sorted.length - 1, down: i > 0,
      step: scene.grid.distance || 1,
      steps: [3, 5, 10],
      isInitial: scene.initialLevel?.id === level.id,
      indoor: isIndoorLevel(scene, level.id),
      canDelete: sorted.length > 1,
      hasBelow: i > 0,
      otherLevels,
      docTotal
    };
  }

  /* ------------------------------ Отрисовка ------------------------------ */

  async _onRender(context, options) {
    await super._onRender(context, options);
    const el = this.element;
    const input = el.querySelector(".nx-search");
    if (input) {
      input.addEventListener("input", () => { this.query = input.value; this.#filter(); });
      this.#filter();
    }
    // Двойной щелчок по месту — сразу посмотреть
    el.querySelectorAll(".nx-place[data-scene-id]").forEach(p => p.addEventListener("dblclick", ev => {
      ev.preventDefault();
      game.scenes.get(p.dataset.sceneId)?.view();
    }));
    this.#placePop();
    // Правая кнопка по этажу — панель этажа (ведущему)
    el.querySelectorAll(".nx-level[data-level-id]").forEach(li => li.addEventListener("contextmenu", ev => {
      ev.preventDefault();
      if (!game.user.isGM) return;
      this.levelMenu = this.levelMenu === li.dataset.levelId ? null : li.dataset.levelId;
      document.body.classList.toggle("vd-nexus-lvl-open", !!this.levelMenu);
      if (this.levelMenu && this.chroniclesOpen) {
        this.chroniclesOpen = false;
        document.body.classList.remove("vd-nexus-chron-open");
      }
      this.render();
    }));
    const menu = el.querySelector(".nx-lvlmenu");
    document.body.classList.toggle("vd-nexus-lvl-open", !!menu);
    if (menu) {
      const row = el.querySelector(`.nx-level[data-level-id="${menu.dataset.levelId}"]`);
      if (row) menu.style.top = `${row.offsetTop}px`;
      menu.querySelectorAll('input[name="bottom"], input[name="top"]').forEach(inp =>
        inp.addEventListener("change", () => this.#setElevation(menu)));
      const nameInput = menu.querySelector('input[name="name"]');
      if (nameInput) {
        nameInput.addEventListener("change", () => this.#setLevelName(menu, nameInput.value));
        nameInput.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); nameInput.blur(); } });
      }
    }
    const chronMenu = el.querySelector(".nx-chron-menu");
    if (chronMenu) {
      const btn = el.querySelector(".nx-chron-btn");
      if (btn) chronMenu.style.top = `${btn.offsetTop}px`;
    }
  }

  #closeLevelMenu() {
    this.levelMenu = null;
    document.body.classList.remove("vd-nexus-lvl-open");
    this.render();
  }

  /** Быстрое переименование этажа из шапки панели. */
  async #setLevelName(menu, rawName) {
    const level = canvas.scene?.levels.get(menu.dataset.levelId);
    const next = String(rawName ?? "").trim();
    if (!level || !game.user.isGM || !next || next === level.name) return;
    await level.update({ name: next });
  }

  #closeChronicles() {
    if (!this.chroniclesOpen) return;
    this.chroniclesOpen = false;
    document.body.classList.remove("vd-nexus-chron-open");
    this.render();
  }

  /** Высота этажа из полей панели: пустое поле — без границы; низ выше верха Foundry не примет. */
  async #setElevation(menu) {
    const level = canvas.scene?.levels.get(menu.dataset.levelId);
    if (!level || !game.user.isGM) return;
    const read = name => {
      const v = menu.querySelector(`input[name="${name}"]`).value.trim();
      return v === "" ? null : Number(v);
    };
    const bottom = read("bottom"), top = read("top");
    if ([bottom, top].some(v => v !== null && !Number.isFinite(v))) return this.render();
    if ((bottom ?? -Infinity) > (top ?? Infinity)) {
      ui.notifications.warn("Низ этажа выше верха — высота не изменена.");
      return this.render();
    }
    await level.update({ elevation: { bottom, top } });
    await syncBoundRegionsElevation(canvas.scene, level.id, { bottom, top });
  }

  /**
   * Поменять этаж местами с соседним: обмениваются местом в порядке и высотой, жетоны этажа переезжают по высоте
   * вместе с ним (иначе стояли бы вне своего этажа). Порядок переписывается заново — у этажей бывает одинаковый sort.
   * @param {Scene} scene
   * @param {string} levelId
   * @param {1|-1} dir — 1 выше, −1 ниже
   */
  static async swapLevels(scene, levelId, dir) {
    const sorted = [...scene.levels.sorted];
    const i = sorted.findIndex(l => l.id === levelId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= sorted.length) return false;
    const a = sorted[i], b = sorted[j];
    const elev = l => ({ bottom: l._source.elevation.bottom, top: l._source.elevation.top });
    const base = e => Number.isFinite(e.bottom) ? e.bottom : Math.min(e.top ?? 0, 0);
    const ea = elev(a), eb = elev(b);
    [sorted[i], sorted[j]] = [b, a];
    const updates = sorted.map((l, k) => ({ _id: l.id, sort: (k + 1) * CONST.SORT_INTEGER_DENSITY }));
    updates.find(u => u._id === a.id).elevation = eb;
    updates.find(u => u._id === b.id).elevation = ea;
    await scene.updateEmbeddedDocuments("Level", updates);
    // Сдвигаем по высоте ВСЕ объекты обоих этажей: токены, плитки, свет, звуки, рисунки и области
    const deltaA = base(eb) - base(ea);
    const deltaB = base(ea) - base(eb);
    if (deltaA) await shiftLevelObjects(scene, a.id, deltaA);
    if (deltaB) await shiftLevelObjects(scene, b.id, deltaB);
    await syncBoundRegionsElevation(scene, a.id, eb);
    await syncBoundRegionsElevation(scene, b.id, ea);
    return true;
  }

  /** Поиск по названию: прячет места и пустые папки без перерисовки. */
  #filter() {
    const q = this.query.trim().toLowerCase();
    for (const group of this.element.querySelectorAll(".nx-group")) {
      let any = false;
      for (const p of group.querySelectorAll(".nx-place")) {
        const hit = !q || p.dataset.search.includes(q);
        p.hidden = !hit;
        any ||= hit;
      }
      for (const sub of group.querySelectorAll(".nx-sub")) sub.hidden = !!q && !sub.querySelector(".nx-place:not([hidden])");
      group.hidden = !!q && !any;
      group.classList.toggle("searching", !!q);
    }
  }

  /** Окно сцены — вровень с выбранным местом, справа от доски. */
  #placePop() {
    const pop = this.element.querySelector(".nx-pop");
    const board = this.element.querySelector(".nx-board");
    const place = this.element.querySelector(`.nx-place[data-scene-id="${this.pop}"]`);
    if (!pop || !board) return;
    const top = place ? place.getBoundingClientRect().top - board.getBoundingClientRect().top - 12 : 0;
    const max = board.offsetHeight - pop.offsetHeight;
    pop.style.top = `${Math.max(0, Math.min(top, max))}px`;
  }

  /* ------------------------------ Действия ------------------------------ */

  static async #onToggle() {
    this.open = !this.open;
    document.body.classList.toggle("vd-nexus-open", this.open);
    if (this.open && this.chroniclesOpen) {
      this.chroniclesOpen = false;
      document.body.classList.remove("vd-nexus-chron-open");
    }
    if (!this.open) this.pop = null;
    this.render();
  }

  static #onToggleChronicles() {
    this.chroniclesOpen = !this.chroniclesOpen;
    document.body.classList.toggle("vd-nexus-chron-open", this.chroniclesOpen);
    if (this.chroniclesOpen) {
      this.levelMenu = null;
      document.body.classList.remove("vd-nexus-lvl-open");
      if (this.open) {
        this.open = false;
        this.pop = null;
        document.body.classList.remove("vd-nexus-open");
      }
    }
    this.render();
  }

  static #onOpenChronicle(event, target) {
    const key = target?.dataset?.key;
    this.chroniclesOpen = false;
    document.body.classList.remove("vd-nexus-chron-open");
    this.render();
    const v = game.vedmak;
    const handlers = {
      browser: () => v?.browser?.open?.(),
      contracts: () => v?.contracts?.open?.(),
      investigation: () => v?.investigation?.open?.(),
      bank: () => v?.bank?.open?.(),
      tavern: () => v?.tavern?.open?.(),
      diseases: () => v?.diseases?.open?.(),
      hunting: () => v?.hunting?.open?.(),
      camp: () => v?.camp?.open?.()
    };
    handlers[key]?.();
  }

  static #onPick(event, target) {
    const id = target.closest("[data-scene-id]").dataset.sceneId;
    this.pop = this.pop === id ? null : id;
    this.render();
  }

  static #onClosePop() {
    this.pop = null;
    this.render();
  }

  static async #onFold(event, target) {
    const id = target.closest("[data-folder-id]").dataset.folderId;
    const folded = this.folded;
    if (folded.has(id)) folded.delete(id); else folded.add(id);
    await game.settings.set(SYSTEM_ID, "sceneNexusFolded", [...folded]);
    this.render();
  }

  /** Показать этаж текущей сцены (как в навигации Foundry: только себе). */
  static #onViewLevel(event, target) {
    const levelId = target.closest("[data-level-id]")?.dataset.levelId;
    if (levelId && levelId !== canvas.level?.id) canvas.scene?.view({ level: levelId });
  }

  static #onCloseLevelMenu() { this.#closeLevelMenu(); }

  static async #onLevelUp() {
    if (game.user.isGM && canvas.scene) await SceneNexus.swapLevels(canvas.scene, this.levelMenu, 1);
  }

  static async #onLevelDown() {
    if (game.user.isGM && canvas.scene) await SceneNexus.swapLevels(canvas.scene, this.levelMenu, -1);
  }

  /** Полное окно этажа Foundry: фон, передний план, туман, видимость. */
  static #onLevelConfig() {
    const level = canvas.scene?.levels.get(this.levelMenu);
    this.#closeLevelMenu();
    level?.sheet.render(true);
  }

  /** Быстро добавить новый этаж выше или ниже (с авторасчётом высот и сквозной видимости). */
  static async #onAddLevel() {
    const scene = canvas.scene;
    if (!scene || !game.user.isGM) return;
    const above = nextLevelElevation(scene, 1);
    const below = nextLevelElevation(scene, -1);
    const units = scene.grid?.units || "м";
    const curLvl = canvas.level ?? scene.levels.sorted.at(-1);
    const topRefName = scene.levels.sorted.at(-1)?.name ?? curLvl?.name ?? "предыдущий";
    const content = `<div class="vd-ld-head">
      <span class="vd-ld-ico"><i class="fa-solid fa-plus"></i></span>
      <div class="vd-ld-htext"><b>Новый этаж</b><small>Высоты и сквозная видимость рассчитываются автоматически</small></div>
    </div>
    <div class="vd-ld-body">
      <div class="vd-ld-panel">
        <label class="vd-ld-row"><span class="vd-ld-cap">Название</span><input type="text" name="name" value="Этаж ${scene.levels.size + 1}" required></label>
        <label class="vd-ld-row"><span class="vd-ld-cap">Положение</span>
          <select name="dir">
            <option value="1" selected>Выше всех (${above.bottom}…${above.top} ${esc(units)})</option>
            <option value="-1">Ниже всех (${below.bottom}…${below.top} ${esc(units)})</option>
          </select>
        </label>
        <label class="vd-ld-row"><span class="vd-ld-cap">Высота (${esc(units)})</span><input type="number" name="height" value="${Math.max(1, above.top - above.bottom)}" min="1" step="1"></label>
      </div>
      <div class="vd-ld-panel vd-ld-checks">
        <label class="vd-ld-check"><input type="checkbox" name="seeBelow" checked><span>Видеть этаж ниже («${esc(topRefName)}», только для «Выше всех»)</span></label>
        <label class="vd-ld-check"><input type="checkbox" name="indoor"><span>Помещение / подземелье (без погоды)</span></label>
        <label class="vd-ld-check"><input type="checkbox" name="dark"><span>Затемнить этаж (подвал 85%, защита от дневного света календаря)</span></label>
      </div>
    </div>`;
    const res = await DialogV2.wait({
      window: { title: "Добавить этаж сцены", icon: "fa-solid fa-layer-group" },
      classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
      position: { width: 420 },
      content,
      buttons: [
        { action: "ok", label: "Создать", default: true, callback: (_e, b) => {
          const f = b.form.elements;
          return {
            name: f.name.value.trim() || `Этаж ${scene.levels.size + 1}`,
            dir: Number(f.dir.value) || 1,
            height: Math.max(1, Number(f.height.value) || 10),
            seeBelow: !!f.seeBelow.checked,
            indoor: !!f.indoor.checked,
            dark: !!f.dark.checked
          };
        } },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!res || res === "cancel") return;
    const auto = nextLevelElevation(scene, res.dir);
    const bottom = res.dir >= 0 ? auto.bottom : (auto.top - res.height);
    const top = res.dir >= 0 ? (auto.bottom + res.height) : auto.top;
    const topRef = scene.levels.sorted.at(-1);
    const vis = res.seeBelow && res.dir >= 0 && topRef ? [topRef.id] : [];
    const [created] = await scene.createEmbeddedDocuments("Level", [{
      name: res.name,
      elevation: { bottom, top },
      sort: auto.sort,
      visibility: { levels: vis }
    }]);
    if (created && (res.indoor || res.dark)) await setLevelIndoor(created, true, { withRegion: true });
    if (created && res.dark) await setLevelDarkness(created, { mode: 0, modifier: 0.85 });
    if (created) {
      await scene.view({ level: created.id });
      ui.notifications.info(`Создан этаж «${created.name}» (${bottom}…${top} ${units}).`);
    }
  }

  /** Открыть «Студию этажей и слоёв». */
  static #onOpenStudio() {
    this.#closeLevelMenu();
    game.vedmak?.sceneStudio?.open?.();
  }

  /** Быстро задать высоту этажа: верх = низ + шаг (3 / 5 / 10). */
  static async #onLevelStep(event, target) {
    const scene = canvas.scene;
    const level = scene?.levels.get(this.levelMenu);
    const step = Number(target?.dataset?.step);
    if (!level || !game.user.isGM || !Number.isFinite(step) || step <= 0) return;
    const b = Number.isFinite(level._source.elevation.bottom) ? level._source.elevation.bottom : levelBaseElevation(scene, level);
    await level.update({ elevation: { bottom: b, top: b + step } });
    await syncBoundRegionsElevation(scene, level.id, { bottom: b, top: b + step });
  }

  /** Игрок/GM: вернуться к своему токену (и его этажу) на текущей сцене. */
  static async #onFocusMyToken() {
    const scene = canvas?.scene;
    if (!scene) return;
    const owned = scene.tokens.filter(t => !t.hidden && t.testUserPermission(game.user, "OWNER"));
    const main = owned.find(t => t.actor?.id === game.user.character?.id) ?? owned[0] ?? null;
    if (!main) return ui.notifications.info("На этой сцене нет вашего токена.");
    await switchToDocument(main, { activateLayer: false, control: true, pan: true });
  }

  /** Переключить видимость конкретного этажа сквозь выбранный (`visibility.levels`). */
  static async #onLevelToggleVis(event, target) {
    const level = canvas.scene?.levels.get(this.levelMenu);
    const visId = target?.dataset?.visId;
    if (!level || !visId || !game.user.isGM) return;
    const next = new Set(level._source.visibility?.levels ?? []);
    if (next.has(visId)) next.delete(visId);
    else next.add(visId);
    await level.update({ "visibility.levels": [...next] });
  }

  /** Пресеты сквозной видимости: «Ниже», «Все ниже», «Только этот». */
  static async #onLevelVisPreset(event, target) {
    const scene = canvas.scene;
    const level = scene?.levels.get(this.levelMenu);
    if (!level || !game.user.isGM) return;
    const sorted = scene.levels.sorted;
    const idx = sorted.indexOf(level);
    const mode = target?.dataset?.mode;
    let ids = [];
    if (mode === "below" && idx > 0) ids = [sorted[idx - 1].id];
    else if (mode === "allBelow" && idx > 0) ids = sorted.slice(0, idx).map(l => l.id);
    await level.update({ "visibility.levels": ids });
  }

  /** Назначить этаж стартовым (`scene.initialLevel`). */
  static async #onLevelInitial() {
    const scene = canvas.scene;
    const level = scene?.levels.get(this.levelMenu);
    if (!level || !game.user.isGM) return;
    await scene.update({ initialLevel: level.id });
    ui.notifications.info(`«${level.name}» назначен стартовым этажом сцены.`);
  }

  /** Переключить режим «Помещение / укрытие от погоды» на этаже. */
  static async #onLevelIndoor() {
    const scene = canvas.scene;
    const level = scene?.levels.get(this.levelMenu);
    if (!level || !game.user.isGM) return;
    const next = !isIndoorLevel(scene, level.id);
    await setLevelIndoor(level, next, { withRegion: true });
    ui.notifications.info(next
      ? `Этаж «${level.name}» отмечен как помещение (укрытие от погоды добавлено).`
      : `С этажа «${level.name}» снято укрытие от погоды.`);
  }

  /** Позвать всех игроков на этот этаж текущей сцены. */
  static #onLevelPull() {
    const scene = canvas.scene;
    const level = scene?.levels.get(this.levelMenu);
    if (!level || !game.user.isGM) return;
    scene.pullUsers(game.users, { level: level.id });
    ui.notifications.info(`Игроки переведены на этаж «${level.name}».`);
  }

  /** Предзагрузить текстуры этого этажа для всех игроков. */
  static async #onLevelPreload() {
    const scene = canvas.scene;
    const level = scene?.levels.get(this.levelMenu);
    if (!level || !game.user.isGM) return;
    try {
      await game.scenes.preload(scene.id, { level: level.id, broadcast: true });
    } catch {
      await game.scenes.preload(scene.id, true);
    }
    ui.notifications.info(`Предзагрузка этажа «${level.name}» запущена.`);
  }

  /** Клонировать этаж выше или ниже с выбранными слоями. */
  static async #onLevelClone() {
    const scene = canvas.scene;
    const level = scene?.levels.get(this.levelMenu);
    if (!level || !game.user.isGM) return;
    const defaultCopy = new Set(["walls", "lighting", "tiles", "regions"]);
    const checks = SCENE_LAYERS.map(m => {
      const cnt = countLayerDocsOnLevel(scene, m.collection, level.id, { includeAllLevels: false });
      return `<label class="vd-ld-check"><input type="checkbox" name="layer" value="${m.name}" ${defaultCopy.has(m.name) && cnt > 0 ? "checked" : ""}><span>${esc(m.label)} (${cnt})</span></label>`;
    }).join("");
    const res = await DialogV2.wait({
      window: { title: `Клонировать этаж: ${level.name}`, icon: "fa-solid fa-clone" },
      classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
      position: { width: 430 },
      content: `<div class="vd-ld-head">
        <span class="vd-ld-ico"><i class="fa-solid fa-clone"></i></span>
        <div class="vd-ld-htext"><b>Клонирование этажа</b><small>Источник: ${esc(level.name)} · высоты объектов сдвинутся автоматически</small></div>
      </div>
      <div class="vd-ld-body">
        <div class="vd-ld-panel">
          <label class="vd-ld-row"><span class="vd-ld-cap">Название</span><input type="text" name="name" value="${esc(level.name)} (копия)" required></label>
          <label class="vd-ld-row"><span class="vd-ld-cap">Положение</span>
            <select name="dir"><option value="1" selected>Выше всех этажей</option><option value="-1">Ниже всех этажей</option></select>
          </label>
          <label class="vd-ld-check"><input type="checkbox" name="seeBelow" checked><span>Видеть исходный этаж снизу</span></label>
        </div>
        <div class="vd-ld-panel">
          <div class="vd-ld-sec">Скопировать слои</div>
          <div class="vd-ld-grid">${checks}</div>
        </div>
      </div>`,
      buttons: [
        { action: "ok", label: "Клонировать", default: true, callback: (_e, b) => {
          const f = b.form;
          return {
            name: f.elements.name.value.trim(),
            dir: Number(f.elements.dir.value) || 1,
            seeBelow: !!f.elements.seeBelow.checked,
            layers: [...f.querySelectorAll('input[name="layer"]:checked')].map(el => el.value)
          };
        } },
        { action: "cancel", label: "Отмена" }
      ],
      rejectClose: false
    });
    if (!res || res === "cancel") return;
    const created = await cloneLevelWithLayers(scene, level, res);
    if (created) {
      this.#closeLevelMenu();
      await scene.view({ level: created.id });
      ui.notifications.info(`Создана копия этажа «${created.name}».`);
    }
  }

  /** Удалить этаж с подтверждением и предупреждением об объектах. */
  static async #onLevelDelete() {
    const scene = canvas.scene;
    const level = scene?.levels.get(this.levelMenu);
    if (!level || !game.user.isGM || scene.levels.size <= 1) return;
    const docTotal = SCENE_LAYERS.reduce((sum, m) => sum + countLayerDocsOnLevel(scene, m.collection, level.id, { includeAllLevels: false }), 0);
    const ok = await DialogV2.confirm({
      window: { title: `Удалить этаж «${level.name}»?`, icon: "fa-solid fa-trash" },
      classes: ["vedmak", "vedmak-dialog", "vd-lvl-dlg"],
      position: { width: 390 },
      content: `<div class="vd-ld-head">
        <span class="vd-ld-ico danger"><i class="fa-solid fa-trash"></i></span>
        <div class="vd-ld-htext"><b>Удаление этажа</b><small>${esc(level.name)}</small></div>
      </div>
      <div class="vd-ld-body"><div class="vd-ld-panel">
        <p class="vd-ld-note">Удалить этаж <b>${esc(level.name)}</b>?${docTotal ? ` На нём находится объектов: <b>${docTotal}</b>.` : ""}</p>
      </div></div>`
    });
    if (!ok) return;
    this.#closeLevelMenu();
    await cleanupLevelServiceRegions(scene, level.id);
    await scene.deleteEmbeddedDocuments("Level", [level.id]);
  }

  static async #onView(event, target) {
    await game.scenes.get(target.dataset.sceneId ?? this.pop)?.view();
  }

  static async #onActivate() {
    const scene = game.scenes.get(this.pop);
    if (!scene || !game.user.isGM) return;
    if (scene.active) scene.pullUsers(game.users);
    else await scene.activate();
    ui.notifications.info(`Игроки на сцене «${scene.name}».`);
  }

  /**
   * Перенести выделенные жетоны. Ведущий: жетоны уходят на сцену, за ними — их владельцы-игроки и сам ведущий; остальные
   * игроки остаются где были. Игрок: свои выделенные жетоны и сам.
   */
  static async #onTravel() {
    const scene = game.scenes.get(this.pop);
    if (!scene) return;
    const pickedLevel = this.element?.querySelector('.nx-pop select[name="targetLevel"]')?.value || null;
    const uuids = this.#popContext(scene, game.user.isGM).tokens.map(t => t.uuid);
    this.pop = null;
    if (game.user.isGM) {
      const tokens = uuids.map(u => fromUuidSync(u)).filter(Boolean);
      const owners = game.users.filter(u => u.active && !u.isGM && tokens.some(t => t.testUserPermission(u, "OWNER")));
      const { moved, levelId } = await carryTokens(scene, tokens, { levelId: pickedLevel });
      if (owners.length) scene.pullUsers(owners, levelId ? { level: levelId } : {});
      await scene.view(levelId ? { level: levelId } : {});
      if (moved) {
        const lvlName = levelId && scene.levels?.size > 1 ? ` (${scene.levels.get(levelId)?.name ?? ""})` : "";
        ui.notifications.info(`На сцену «${scene.name}»${lvlName} перенесено жетонов: ${moved}.`);
      }
      return;
    }
    // Игрок переходит сам, без вопроса ведущему. Создавать жетоны на другой сцене Foundry разрешает только ведущему
    // и помощнику, поэтому сам перенос молча делает открытый клиент ведущего; игрок попадает на сцену сразу
    if (uuids.length) {
      if (game.users.activeGM) {
        await asGM("nexusTravel", { sceneId: scene.id, tokenUuids: uuids, levelId: pickedLevel });
        return; // Ведущий сам вызывает scene.pullUsers([user], { level }) — без двойной гонки scene.view()
      }
      ui.notifications.warn("Ведущего нет в игре — Foundry не даёт игрокам переносить жетоны между сценами. Вы перешли без жетона.");
    }
    await scene.view(pickedLevel ? { level: pickedLevel } : {});
  }

  /** Открыть или закрыть сцену игрокам: уровень «по умолчанию» — «ограниченный» или «нет». */
  static async #onAccess() {
    const scene = game.scenes.get(this.pop);
    if (!scene || !game.user.isGM) return;
    const open = openToPlayers(scene);
    const ownership = { default: open ? NONE : LIMITED };
    // Закрывая — снимаем и выдачи отдельным игрокам, иначе сцена осталась бы открытой им
    if (open) for (const u of game.users) if (!u.isGM && u.id in scene.ownership) ownership[u.id] = _del;
    await scene.update({ ownership });
  }

  static #onConfigure() {
    game.scenes.get(this.pop)?.sheet.render(true);
  }
}
