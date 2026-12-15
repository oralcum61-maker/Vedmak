// Плакаты «РАЗЫСКИВАЕТСЯ» (Wanted Posters, PLAN 4.368 — Столп 2):
// генерация и студия оформления ведьмачьих объявлений о розыске героев и злодеев,
// прибивание на Диорамную Доску объявлений, выпуск листовкой-свитком, показ игрокам и карточка в чат.

import { SYSTEM_ID, esc, compareRu, refuse, partyActors } from "../util.mjs";
import { setWorldSetting, resolveActor } from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { playSound } from "../fx/sounds.mjs";
import { TOME_PAGE_FLAG, defaultPageConfig, safeImgUrl } from "../config/tomes.mjs";
import {
  WANTED_REGIONS, HEAT_LEVELS, clampHeat, heatLevelInfo,
  detectCurrentWantedRegion, regionWanted, regionLabel
} from "./wanted.mjs";
import { createWitcherTome, showTomeToPlayers } from "./tomes.mjs";

const { ApplicationV2, HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;

export const WANTED_POSTERS_SETTING = "wantedPosters";

const FALLBACK_PORTRAIT = "icons/svg/mystery-man.svg";

const DEFAULT_ISSUERS = {
  novigrad: "Стража Храма и Магистрат Новиграда",
  redania: "Королевская канцелярия Редании",
  temeria: "Комендатура Вызимы",
  velen: "Наместник и старостат Велена",
  nilfgaard: "Имперская комендатура Нильфгаарда",
  skellige: "Совет ярлов архипелага Скеллиге",
  toussaint: "Княжеская стража Боклера",
  mahakam: "Старостат Горы Карбон",
  dol_blathanna: "Дозор Дол Блатанна",
  kaedwen: "Гарнизон Ард Каррайга",
  aedirn: "Рада Венгерберга",
  lyria: "Воеводство Лирии и Ривии",
  kovir: "Канцелярия Понт Ваниса",
  cintra: "Цинтрийская комендатура",
  verden: "Наместничество Вердена",
  cidaris: "Адмиралтейство Цидариса",
  sodden: "Гарнизон Соддена",
  brugge: "Комендатура Бругге",
  kerack: "Портовая стража Керака"
};

/** Стандартная награда в кронах по уровню Дурной славы (0..5). */
export function defaultBountyForHeat(heat) {
  const h = clampHeat(heat);
  if (h <= 0) return 0;
  if (h < 1) return 50;
  const lvl = Math.min(5, Math.floor(h));
  const table = { 1: 100, 2: 300, 3: 750, 4: 1500, 5: 3000 };
  return table[lvl] ?? 3000;
}

/** Ведомство-эмитент плаката по ключу региона. */
export function defaultIssuerForRegion(regionKey) {
  const key = String(regionKey ?? "").trim().toLowerCase();
  if (DEFAULT_ISSUERS[key]) return DEFAULT_ISSUERS[key];
  const lbl = regionLabel(key);
  return lbl ? `Стража и власти (${lbl})` : "Местная стража";
}

function normalizeCrimes(crimes) {
  if (Array.isArray(crimes)) {
    return crimes.map(c => String(c ?? "").trim()).filter(Boolean).slice(0, 12);
  }
  if (typeof crimes === "string") {
    return crimes.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 12);
  }
  return [];
}

function normalizePoster(raw = {}) {
  const region = String(raw.region || detectCurrentWantedRegion()).trim().toLowerCase() || "novigrad";
  const rLabel = String(raw.regionLabel || regionLabel(region) || region).trim();
  const heat = clampHeat(raw.heat ?? 0);
  const bountyNum = defaultBountyForHeat(heat);
  const reward = String(raw.reward ?? "").trim() || (bountyNum > 0 ? `${bountyNum} крон` : "100 крон");
  return {
    id: String(raw.id || foundry.utils.randomID()),
    actorUuid: String(raw.actorUuid ?? "").trim(),
    name: String(raw.name ?? "Неизвестный преступник").trim().slice(0, 100) || "Неизвестный преступник",
    alias: String(raw.alias ?? "").trim().slice(0, 100),
    img: safeImgUrl(raw.img) || FALLBACK_PORTRAIT,
    region,
    regionLabel: rLabel,
    heat,
    reward: reward.slice(0, 80),
    crimes: normalizeCrimes(raw.crimes),
    issuer: String(raw.issuer ?? "").trim().slice(0, 120) || defaultIssuerForRegion(region),
    note: String(raw.note ?? "").trim().slice(0, 320),
    visible: raw.visible !== undefined ? Boolean(raw.visible) : true,
    torn: Boolean(raw.torn),
    createdAt: Number(raw.createdAt) || (game.time?.worldTime ?? Date.now())
  };
}

/** Прочитать все плакаты розыска из настройки мира (безопасный запасной вариант до регистрации настройки). */
export function wantedPosters() {
  try {
    const raw = game.settings.get(SYSTEM_ID, WANTED_POSTERS_SETTING);
    const list = Array.isArray(raw?.list) ? raw.list : [];
    return foundry.utils.deepClone(list).map(normalizePoster);
  } catch {
    return [];
  }
}

/** Сохранить список плакатов розыска (только ведущий) и обновить открытую Доску заказов. */
export async function saveWantedPosters(list) {
  if (!game.user?.isGM) return refuse("Менять плакаты розыска может только ведущий.");
  const clean = Array.isArray(list) ? list.map(normalizePoster) : [];
  await setWorldSetting(WANTED_POSTERS_SETTING, { list: clean });
  foundry.applications.instances.get("vedmak-contracts")?.render();
  return clean;
}

/** Удалить плакат розыска с Доски объявлений по id. */
export async function deleteWantedPoster(id) {
  if (!game.user?.isGM || !id) return false;
  const list = wantedPosters();
  const next = list.filter(p => p.id !== id);
  if (next.length === list.length) return false;
  await saveWantedPosters(next);
  return true;
}

/** Переключить видимость плаката розыска для игроков. */
export async function toggleWantedPosterVisible(id) {
  if (!game.user?.isGM || !id) return null;
  const list = wantedPosters();
  const hit = list.find(p => p.id === id);
  if (!hit) return null;
  hit.visible = !hit.visible;
  await saveWantedPosters(list);
  return hit;
}

function resolveAnyActor(actorOrRef) {
  if (!actorOrRef) return null;
  if (typeof actorOrRef === "object" && actorOrRef.documentName === "Actor") return actorOrRef;
  const s = String(actorOrRef).trim();
  if (!s) return null;
  return (s.includes(".") ? fromUuidSync(s) : game.actors?.get(s)) ?? resolveActor(s) ?? null;
}

/**
 * Собрать заготовку плаката «РАЗЫСКИВАЕТСЯ» из актёра (героя партии или НИП/злодея/чудовища) и региона.
 * Подтягивает портрет, имя, прозвище, текущую Дурную славу и активные улики из `regionWanted()`.
 */
export function buildWantedPosterFromActor(actor, regionKey = null, overrides = {}) {
  const doc = resolveAnyActor(actor);
  const key = String(regionKey || detectCurrentWantedRegion()).trim().toLowerCase() || "novigrad";
  const rLabel = regionLabel(key) || key;

  let heat = 2;
  let crimes = [];
  let alias = "";
  let note = "Особо опасен. Доставить живым или предъявить доказательства гибели.";

  if (doc?.type === "character") {
    const rw = regionWanted(key, doc);
    heat = rw.heat;
    crimes = rw.evidence.filter(e => e.active && e.text).map(e => String(e.text).trim());
    if (!crimes.length) {
      crimes = rw.history
        .filter(h => Number(h.delta) > 0 && h.reason)
        .slice(0, 4)
        .map(h => String(h.reason).trim());
    }
    if (!crimes.length) {
      crimes = [heat >= 3
        ? "Нарушение королевского мира, уклонение от стражи и дерзкое сопротивление властям"
        : "Подозрение в незаконных деяниях и сокрытии улик"];
    }
    const extractLabel = v => {
      if (!v) return "";
      if (typeof v === "string") return v.trim();
      if (typeof v === "object") return String(v.name ?? v.label ?? "").trim();
      return String(v).trim();
    };
    const prof = extractLabel(doc.system?.profession);
    const race = extractLabel(doc.system?.race);
    alias = String(doc.getFlag?.(SYSTEM_ID, "hiddenName") || "").trim()
      || [race, prof].filter(Boolean).join(" · ");
    const lvlInfo = heatLevelInfo(heat);
    note = heat >= 4
      ? `${lvlInfo.forces}. Живым или мёртвым — награда выплачивается в комендатуре без лишних вопросов.`
      : "За достоверные сведения о местонахождении выплачивается доля награды.";
  } else if (doc) {
    heat = overrides.heat !== undefined ? clampHeat(overrides.heat) : 3;
    alias = String(doc.getFlag?.(SYSTEM_ID, "hiddenName") || doc.system?.monsterClass || doc.system?.category || "").trim();
    const rawNotes = String(doc.system?.notes || doc.system?.commonLore || doc.system?.description || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (rawNotes) {
      const sentence = rawNotes.split(/(?<=[.!?])\s+/)[0]?.slice(0, 140)?.trim();
      if (sentence) crimes.push(sentence);
    }
    if (!crimes.length) {
      crimes.push("Нападения на путников на большаке и дерзкий разбой");
      crimes.push("Вооружённое сопротивление патрулям местной стражи");
    }
  } else {
    heat = overrides.heat !== undefined ? clampHeat(overrides.heat) : 2;
    crimes = ["Разбой на тракте и нападение на купеческий обоз"];
  }

  const effHeat = overrides.heat !== undefined ? clampHeat(overrides.heat) : heat;
  const bounty = defaultBountyForHeat(effHeat);
  const defaultReward = bounty > 0 ? `${bounty} крон` : "100 крон";

  return normalizePoster({
    id: overrides.id || foundry.utils.randomID(),
    actorUuid: doc?.uuid ?? "",
    name: doc?.name || "Неизвестный преступник",
    alias,
    img: safeImgUrl(doc?.img) || FALLBACK_PORTRAIT,
    region: key,
    regionLabel: rLabel,
    heat: effHeat,
    reward: defaultReward,
    crimes,
    issuer: defaultIssuerForRegion(key),
    note,
    visible: true,
    torn: false,
    createdAt: game.time?.worldTime ?? Date.now(),
    ...overrides
  });
}

function buildWantedTomeHtml(poster) {
  const p = normalizePoster(poster);
  const lvl = heatLevelInfo(p.heat);
  const crimesHtml = p.crimes.length
    ? `<ul>${p.crimes.map(c => `<li>${esc(c)}</li>`).join("")}</ul>`
    : `<p>Обвиняется в тяжких преступлениях против порядка и королевского закона.</p>`;
  return [
    `<p style="text-align:center"><strong>РАЗЫСКИВАЕТСЯ — ${esc(p.regionLabel.toUpperCase())}</strong></p>`,
    `<h2 style="text-align:center">${esc(p.name)}</h2>`,
    p.alias ? `<p style="text-align:center"><em>«${esc(p.alias)}»</em></p>` : "",
    `<p style="text-align:center"><strong>НАГРАДА: ${esc(p.reward)}</strong>${p.heat > 0 ? ` · Уровень розыска: ${p.heat}/5 (${esc(lvl.label)})` : ""}</p>`,
    `<p><strong>Обвинения и приметы:</strong></p>`,
    crimesHtml,
    p.note ? `<p><em>${esc(p.note)}</em></p>` : "",
    `<p style="text-align:right"><strong>Выдано:</strong> ${esc(p.issuer)}</p>`
  ].filter(Boolean).join("\n");
}

/** Создать и открыть листовку-свиток «РАЗЫСКИВАЕТСЯ» как ведьмачий фолиант на кованом гвозде. */
export async function createWantedPosterTome(poster, { open = true, showPlayers = false } = {}) {
  if (!game.user?.isGM) return refuse("Создавать листовку-свиток может только ведущий.");
  const p = normalizePoster(poster);
  const journal = await createWitcherTome({
    name: `Разыскивается: ${p.name}`,
    preset: "noticeBoard",
    subtitle: `${p.regionLabel} · Награда: ${p.reward}`,
    folderName: "Фолианты и свитки",
    initialPageTitle: `РАЗЫСКИВАЕТСЯ: ${p.name}`,
    initialContent: buildWantedTomeHtml(p),
    open: false
  });
  if (!journal) return null;

  const firstPage = journal.pages?.contents?.[0];
  if (firstPage) {
    const pCfg = defaultPageConfig();
    pCfg.dropCap = false;
    pCfg.img = safeImgUrl(p.img);
    pCfg.imgPos = "top";
    pCfg.imgStyle = "engraving";
    pCfg.imgCaption = p.alias ? `${p.name} («${p.alias}»)` : p.name;
    pCfg.stamp = { key: "custom", text: "РАЗЫСКИВАЕТСЯ", color: "crimson", angle: -8 };
    await firstPage.setFlag(SYSTEM_ID, TOME_PAGE_FLAG, pCfg);
  }
  playSound("tome-cover");
  if (showPlayers) await showTomeToPlayers(journal, { fromCover: false });
  if (open) await journal.sheet.render({ force: true, vedmakStartClosed: false });
  return journal;
}

/** Опубликовать гравированную пергаментную карточку плаката «РАЗЫСКИВАЕТСЯ» в чат Foundry. */
export async function postWantedPosterToChat(poster) {
  const p = normalizePoster(poster);
  const lvl = heatLevelInfo(p.heat);
  const crimesHtml = p.crimes.length
    ? `<ul class="vd-wp-chat-crimes">${p.crimes.map(c => `<li>${esc(c)}</li>`).join("")}</ul>`
    : `<p class="vd-wp-chat-note">Разыскивается по указу местных властей.</p>`;
  const content = `<div class="vedmak-card vd-cn-card vd-wp-chat-card">`
    + `<div class="vd-cn-paper vd-wp-chat-paper">`
    + `<span class="vd-cn-seal" aria-hidden="true"><i class="fa-solid fa-fire"></i></span>`
    + `<div class="vd-wp-chat-kicker">РАЗЫСКИВАЕТСЯ · ${esc(p.regionLabel)}</div>`
    + `<div class="vd-wp-chat-hero">`
    + `<img class="vd-wp-chat-ava" src="${esc(p.img)}" alt="">`
    + `<div class="vd-wp-chat-id">`
    + `<h3 class="vd-cn-title">${esc(p.name)}</h3>`
    + (p.alias ? `<div class="vd-wp-chat-alias">«${esc(p.alias)}»</div>` : "")
    + `<div class="vd-wp-chat-bounty">Награда: <b>${esc(p.reward)}</b></div>`
    + (p.heat > 0 ? `<div class="vd-wp-chat-heat">Дурная слава: ${p.heat} / 5 (${esc(lvl.label)})</div>` : "")
    + `</div></div>`
    + crimesHtml
    + (p.note ? `<p class="vd-wp-chat-note"><em>${esc(p.note)}</em></p>` : "")
    + `<div class="vd-wp-chat-foot"><span>${esc(p.issuer)}</span></div>`
    + `</div></div>`;
  playSound("parchment");
  return postCard({ content, speaker: { alias: p.issuer || "Доска объявлений" } });
}

/** Показать плакат «РАЗЫСКИВАЕТСЯ» всем игрокам (через раздатку-оверлей с запасным вариантом через чат). */
export async function showWantedPosterToPlayers(poster) {
  if (!game.user?.isGM) return refuse("Показывать плакат игрокам может только ведущий.");
  const p = normalizePoster(poster);
  const lvl = heatLevelInfo(p.heat);
  const crimesPart = p.crimes.length
    ? `<ul>${p.crimes.map(c => `<li>${esc(c)}</li>`).join("")}</ul>`
    : `<p>Разыскивается по указу местных властей.</p>`;
  const body = `<div style="display:flex;gap:14px;align-items:flex-start;margin-bottom:10px">`
    + `<img src="${esc(p.img)}" alt="" style="width:96px;height:96px;object-fit:cover;border:2px solid #4a331d;filter:sepia(.65) contrast(1.1);flex:none">`
    + `<div>`
    + (p.alias ? `<p style="margin:0 0 4px"><em>«${esc(p.alias)}»</em></p>` : "")
    + `<p style="margin:0 0 4px"><strong>Регион:</strong> ${esc(p.regionLabel)}</p>`
    + `<p style="margin:0 0 4px"><strong>Награда:</strong> <strong style="color:#7c1f14">${esc(p.reward)}</strong></p>`
    + (p.heat > 0 ? `<p style="margin:0"><strong>Уровень розыска:</strong> ${p.heat} / 5 (${esc(lvl.label)})</p>` : "")
    + `</div></div>`
    + `<p style="margin:6px 0 4px"><strong>Обвинения:</strong></p>`
    + crimesPart
    + (p.note ? `<p style="margin:8px 0 4px"><em>${esc(p.note)}</em></p>` : "")
    + `<p style="margin:8px 0 0;text-align:right"><small><strong>${esc(p.issuer)}</strong></small></p>`;

  if (typeof game.vedmak?.handouts?.show === "function") {
    return game.vedmak.handouts.show({
      title: `РАЗЫСКИВАЕТСЯ: ${p.name}`,
      style: "notice",
      seal: p.issuer || p.regionLabel || "Прибито гвоздём",
      body,
      saveJournal: false,
      skipArchive: true
    });
  }
  return postWantedPosterToChat(p);
}

/* -------------------------------------------------------------------------- */
/*  Студия плаката «РАЗЫСКИВАЕТСЯ» (WantedPosterApp — ApplicationV2)          */
/* -------------------------------------------------------------------------- */

export class WantedPosterApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-wanted-poster",
    classes: ["vedmak", "vd-tool-win", "vd-wp-win"],
    window: { title: "Плакат «РАЗЫСКИВАЕТСЯ»", icon: "fa-solid fa-fire", resizable: true },
    position: { width: 920, height: 660 },
    actions: {
      pickPosterImg: WantedPosterApp.#onPickPosterImg,
      setHeat: WantedPosterApp.#onSetHeat,
      autoReward: WantedPosterApp.#onAutoReward,
      pinToBoard: WantedPosterApp.#onPinToBoard,
      openAsTome: WantedPosterApp.#onOpenAsTome,
      showToPlayers: WantedPosterApp.#onShowToPlayers,
      postToChat: WantedPosterApp.#onPostToChat,
      removeFromBoard: WantedPosterApp.#onRemoveFromBoard
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/wanted-poster.hbs",
      scrollable: [".vd-wp-form", ".vd-wp-stage"]
    }
  };

  #draft = null;

  constructor(options = {}) {
    super(options);
    if (options.poster) this.#draft = normalizePoster(options.poster);
  }

  setDraft(poster) {
    this.#draft = normalizePoster(poster);
  }

  get draft() {
    return this.#draft ?? buildWantedPosterFromActor(null);
  }

  async _prepareContext() {
    const gm = Boolean(game.user?.isGM);
    const p = this.draft;
    const pinnedList = wantedPosters();
    const isPinned = pinnedList.some(x => x.id === p.id);
    const lvlInfo = heatLevelInfo(p.heat);

    const regions = WANTED_REGIONS.map(r => ({
      key: r.key,
      label: r.label,
      selected: r.key === p.region
    }));
    if (p.region && !regions.some(r => r.key === p.region)) {
      regions.push({ key: p.region, label: p.regionLabel || p.region, selected: true });
    }

    const actors = gm ? (() => {
      const party = partyActors();
      const seen = new Set(party.map(a => a.id));
      const rest = (game.actors?.contents ?? [])
        .filter(a => (a.type === "character" || a.type === "monster") && !seen.has(a.id))
        .sort((a, b) => compareRu(a.name, b.name));
      return [...party, ...rest].map(a => ({
        uuid: a.uuid,
        label: a.type === "monster" ? `[НИП] ${a.name}` : a.name,
        selected: a.uuid === p.actorUuid
      }));
    })() : [];

    const heatPips = HEAT_LEVELS.map(lv => ({
      level: lv.level,
      label: lv.label,
      active: Math.floor(p.heat) === lv.level
    }));

    return {
      gm,
      isPinned,
      poster: {
        ...p,
        crimesText: p.crimes.join("\n"),
        heatLabel: lvlInfo.label,
        heatForces: lvlInfo.forces,
        heatTone: lvlInfo.tone,
        heatStars: Array.from({ length: Math.max(0, Math.min(5, Math.ceil(p.heat))) })
      },
      regions,
      actors,
      heatPips
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    if (!root || !game.user?.isGM) return;

    const actorSel = root.querySelector("select[data-wp-actor-pick]");
    if (actorSel && !actorSel.dataset.vdBound) {
      actorSel.dataset.vdBound = "1";
      actorSel.addEventListener("change", ev => {
        const uuid = ev.currentTarget.value;
        if (!uuid) return;
        const curRegion = root.querySelector('select[name="region"]')?.value || this.draft.region;
        const built = buildWantedPosterFromActor(uuid, curRegion, {
          id: this.draft.id,
          visible: this.draft.visible,
          torn: this.draft.torn
        });
        this.#draft = built;
        this.render();
      });
    }

    const form = root.querySelector("[data-wp-form]");
    if (form && !form.dataset.vdBound) {
      form.dataset.vdBound = "1";
      const syncLive = ev => {
        this.#readFormIntoDraft();
        if (ev?.target?.name === "region") {
          const rKey = this.#draft.region;
          const issuerInput = form.querySelector('input[name="issuer"]');
          const prevKnown = Object.values(DEFAULT_ISSUERS).includes(issuerInput?.value?.trim());
          if (issuerInput && (!issuerInput.value.trim() || prevKnown)) {
            issuerInput.value = defaultIssuerForRegion(rKey);
            this.#draft.issuer = issuerInput.value;
          }
        }
        this.#syncPreviewDom();
      };
      form.addEventListener("input", syncLive);
      form.addEventListener("change", syncLive);
    }
  }

  #readFormIntoDraft() {
    const form = this.element?.querySelector("[data-wp-form]");
    if (!form) return this.draft;
    const prev = this.draft;
    const region = String(form.querySelector('select[name="region"]')?.value || prev.region || "novigrad");
    const regionOpt = WANTED_REGIONS.find(r => r.key === region);
    this.#draft = normalizePoster({
      ...prev,
      name: form.querySelector('input[name="name"]')?.value ?? prev.name,
      alias: form.querySelector('input[name="alias"]')?.value ?? "",
      img: form.querySelector('input[name="img"]')?.value ?? prev.img,
      region,
      regionLabel: regionOpt?.label || regionLabel(region) || region,
      reward: form.querySelector('input[name="reward"]')?.value ?? prev.reward,
      issuer: form.querySelector('input[name="issuer"]')?.value ?? prev.issuer,
      crimes: form.querySelector('textarea[name="crimes"]')?.value ?? "",
      note: form.querySelector('textarea[name="note"]')?.value ?? "",
      visible: Boolean(form.querySelector('input[name="visible"]')?.checked),
      torn: Boolean(form.querySelector('input[name="torn"]')?.checked)
    });
    return this.#draft;
  }

  #syncPreviewDom() {
    const sheet = this.element?.querySelector("[data-wp-preview]");
    if (!sheet) return;
    const p = this.draft;
    const lvl = heatLevelInfo(p.heat);
    sheet.classList.toggle("is-torn", p.torn);
    const setText = (sel, text) => {
      const el = sheet.querySelector(sel);
      if (el) el.textContent = text;
    };
    setText("[data-wp-p-region]", p.regionLabel);
    setText("[data-wp-p-name]", p.name);
    const aliasEl = sheet.querySelector("[data-wp-p-alias]");
    if (aliasEl) {
      aliasEl.textContent = p.alias ? `«${p.alias}»` : "";
      aliasEl.hidden = !p.alias;
    }
    const imgEl = sheet.querySelector("[data-wp-p-img]");
    if (imgEl) imgEl.src = p.img || FALLBACK_PORTRAIT;
    setText("[data-wp-p-reward]", p.reward);
    setText("[data-wp-p-issuer]", p.issuer);
    const noteEl = sheet.querySelector("[data-wp-p-note]");
    if (noteEl) {
      noteEl.textContent = p.note;
      noteEl.hidden = !p.note;
    }
    const heatEl = sheet.querySelector("[data-wp-p-heat]");
    if (heatEl) {
      heatEl.textContent = p.heat > 0 ? `Слава ${p.heat}/5 · ${lvl.label}` : "Особый указ";
    }
    const ul = sheet.querySelector("[data-wp-p-crimes]");
    if (ul) {
      ul.replaceChildren();
      const rows = p.crimes.length ? p.crimes : ["Обвиняется в преступлениях против королевского мира"];
      for (const c of rows) {
        const li = document.createElement("li");
        li.textContent = c;
        ul.append(li);
      }
    }
  }

  static #onPickPosterImg() {
    if (!game.user?.isGM) return;
    const input = this.element?.querySelector('input[name="img"]');
    const FP = foundry.applications.apps.FilePicker.implementation;
    new FP({
      type: "image",
      current: input?.value || "",
      callback: path => {
        if (input) input.value = path;
        this.#readFormIntoDraft();
        this.#syncPreviewDom();
      }
    }).browse();
  }

  static #onSetHeat(_event, target) {
    if (!game.user?.isGM) return;
    this.#readFormIntoDraft();
    const lv = clampHeat(target.dataset.level ?? 0);
    this.#draft.heat = lv;
    this.render();
  }

  static #onAutoReward() {
    if (!game.user?.isGM) return;
    this.#readFormIntoDraft();
    const bounty = defaultBountyForHeat(this.#draft.heat);
    this.#draft.reward = `${bounty > 0 ? bounty : 100} крон`;
    const input = this.element?.querySelector('input[name="reward"]');
    if (input) input.value = this.#draft.reward;
    this.#syncPreviewDom();
    playSound("ui-click");
  }

  static async #onPinToBoard() {
    if (!game.user?.isGM) return refuse("Прибивать плакаты на Доску может только ведущий.");
    const poster = this.#readFormIntoDraft();
    const list = wantedPosters();
    const idx = list.findIndex(x => x.id === poster.id);
    if (idx >= 0) list[idx] = poster;
    else list.unshift(poster);
    await saveWantedPosters(list);
    playSound("craft-forge");
    ui.notifications?.info?.(`Плакат «РАЗЫСКИВАЕТСЯ: ${poster.name}» прибит на Доску объявлений.`);
    this.render();
  }

  static async #onOpenAsTome() {
    if (!game.user?.isGM) return refuse("Создавать листовку-свиток может только ведущий.");
    const poster = this.#readFormIntoDraft();
    await createWantedPosterTome(poster, { open: true });
  }

  static async #onShowToPlayers() {
    if (!game.user?.isGM) return refuse("Показывать плакат игрокам может только ведущий.");
    const poster = this.#readFormIntoDraft();
    await showWantedPosterToPlayers(poster);
  }

  static async #onPostToChat() {
    const poster = game.user?.isGM ? this.#readFormIntoDraft() : this.draft;
    await postWantedPosterToChat(poster);
    ui.notifications?.info?.(`Плакат «${poster.name}» отправлен в чат.`);
  }

  static async #onRemoveFromBoard() {
    if (!game.user?.isGM) return;
    const p = this.draft;
    const ok = await DialogV2.confirm({
      classes: ["vedmak", "vedmak-dialog"],
      window: { title: "Снять плакат с Доски" },
      content: `<p>Снять плакат «РАЗЫСКИВАЕТСЯ: ${esc(p.name)}» с Доски объявлений?</p>`
    });
    if (!ok) return;
    await deleteWantedPoster(p.id);
    playSound("parchment");
    ui.notifications?.info?.(`Плакат «${p.name}» снят с Доски.`);
    this.close();
  }
}

/**
 * Открыть студию / просмотр плаката «РАЗЫСКИВАЕТСЯ».
 * Для ведущего открывает полный редактор + предпросмотр, для игроков — только видимый плакат (без секретов ГМ).
 */
export async function openWantedPosterDialog({ actor = null, regionKey = null, poster = null } = {}) {
  const gm = Boolean(game.user?.isGM);
  let draft = null;
  if (poster) {
    const norm = normalizePoster(poster);
    if (!gm && !norm.visible) return refuse("Этот плакат недоступен игрокам.");
    draft = norm;
  } else {
    if (!gm) return refuse("Создавать плакаты розыска может только ведущий.");
    draft = buildWantedPosterFromActor(actor, regionKey);
  }

  const existing = foundry.applications.instances.get(WantedPosterApp.DEFAULT_OPTIONS.id);
  const app = existing ?? new WantedPosterApp({
    poster: draft,
    position: gm ? { width: 920, height: 660 } : { width: 470, height: 640 }
  });
  app.setDraft(draft);
  await app.render({ force: true });
  app.bringToFront?.();
  playSound("parchment");
  return app;
}
