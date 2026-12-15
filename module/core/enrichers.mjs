// Ведьмачьи инлайн-обогатители текста (CONFIG.TextEditor.enrichers, Foundry v14, PLAN 4.362):
// Работают в журналах, заметках, описаниях актёров/предметов и карточках чата:
//   [[/check Проницательность 16]]               — проверка навыка или характеристики (Alt+клик ГМ — запрос партии)
//   [[/damage 3d6+2 режущий loc=голова ap]]       — урон без атаки через диалог manualDamage
//   [[/status Кровотечение 3]]                    — наложить состояние на выделенные/целевые токены
//   [[/scene "Таверна" level="Подвал" pull]]      — открыть сцену и этаж (только ведущий; pull — перенести отряд)
//   [[/wave "Засада"]]                            — выпустить волну подкреплений текущей сцены (только ведущий)
//   [[/award 3 ОУ note="За контракт"]]            — выдать очки улучшения партии или выделенным (только ведущий)
//   [[/pay 150 крон]]                             — выдать монеты партии или выделенным (только ведущий)

import { SKILLS } from "../config/skills.mjs";
import { STATS } from "../config/stats.mjs";
import { DAMAGE_TYPES } from "../config/items.mjs";
import { LOCATIONS_HUMANOID } from "../config/combat.mjs";
import { CURRENCY_KEYS, currencies } from "../config/money.mjs";
import { STATUS_EFFECTS } from "../combat/statuses.mjs";
import { SYSTEM_ID, esc, normName, partyActors, refuse, plural, ringHtml, inCombat, roundsAsTime } from "../util.mjs";
import { postCard } from "./cards.mjs";
import { startNow } from "./effect-lifecycle.mjs";

const { DialogV2 } = foundry.applications.api;

/* -------------------------------------------------------------------------- */
/*  Словари и разбор аргументов тега                                          */
/* -------------------------------------------------------------------------- */

const SKILL_INDEX = new Map();
for (const [key, cfg] of Object.entries(SKILLS)) {
  SKILL_INDEX.set(normName(key), { kind: "skill", key, label: cfg.label });
  SKILL_INDEX.set(normName(cfg.label), { kind: "skill", key, label: cfg.label });
}
// Частые разговорные синонимы навыков для удобства ввода в журналах
const SKILL_SYNONYMS = {
  проницательность: "perception",
  выживание: "wilderness",
  уклонение: "dodge",
  изворотливость: "dodge",
  ремесло: "crafting",
  меч: "swordsmanship",
  арбалет: "crossbow",
  лук: "archery",
  ритуалы: "ritualCrafting",
  порча: "hexWeaving",
  взлом: "picklock",
  ловушки: "trapcraft",
  верховая: "riding",
  уличноечутье: "streetwise",
  уличное: "streetwise"
};
for (const [alias, key] of Object.entries(SKILL_SYNONYMS)) {
  if (SKILLS[key]) SKILL_INDEX.set(alias, { kind: "skill", key, label: SKILLS[key].label });
}
const STAT_INDEX = new Map();
for (const [key, cfg] of Object.entries(STATS)) {
  STAT_INDEX.set(normName(key), { kind: "stat", key, label: cfg.label });
  STAT_INDEX.set(normName(cfg.label), { kind: "stat", key, label: cfg.label });
  if (cfg.abbr) STAT_INDEX.set(normName(cfg.abbr), { kind: "stat", key, label: cfg.label });
}

const DMG_TYPE_ALIASES = {
  slashing: "slashing", рубящий: "slashing", режущий: "slashing", рубящ: "slashing", режущ: "slashing",
  piercing: "piercing", колющий: "piercing", колющ: "piercing",
  bludgeoning: "bludgeoning", дробящий: "bludgeoning", дробящ: "bludgeoning", ударный: "bludgeoning",
  elemental: "elemental", стихийный: "elemental", огонь: "elemental", холод: "elemental", молния: "elemental", магия: "elemental"
};

const LOC_ALIASES = {
  head: "head", голова: "head",
  torso: "torso", туловище: "torso", торс: "torso", тело: "torso",
  rightarm: "rightArm", праваярука: "rightArm", рука: "rightArm",
  leftarm: "leftArm", леваярука: "leftArm",
  rightleg: "rightLeg", праваянога: "rightLeg", нога: "rightLeg",
  leftleg: "leftLeg", леваянога: "leftLeg",
  all: "all", все: "all", всётело: "all", всетело: "all",
  random: "random", случайно: "random", случ: "random"
};

const CURRENCY_ALIASES = {
  crowns: "crowns", крон: "crowns", крона: "crowns", кроны: "crowns", кр: "crowns",
  orens: "orens", орен: "orens", орена: "orens", оренов: "orens", орены: "orens", ор: "orens",
  florens: "florens", флорен: "florens", флорена: "florens", флоренов: "florens", флорены: "florens", фл: "florens",
  ducats: "ducats", дукат: "ducats", дуката: "ducats", дукатов: "ducats", дукаты: "ducats", дк: "ducats"
};

const STATUS_EXTRA_ALIASES = {
  оглушение: "staggered", оглушен: "staggered", шок: "staggered",
  яд: "poisoned", отравлен: "poisoned",
  кровь: "bleeding", кровоток: "bleeding",
  огонь: "burning", горит: "burning", пожар: "burning",
  лед: "frozen", заморозка: "frozen",
  сбит: "prone", падение: "prone", лежа: "prone",
  захват: "grappled",
  слеп: "blind", ослепление: "blind",
  ужас: "frightened", паника: "frightened",
  невидим: "invisible", покров: "invisible"
};

/** Разобрать строку аргументов с поддержкой кавычек и пар ключ=значение. */
export function parseTagArgs(raw) {
  const pos = [];
  const kv = Object.create(null);
  const re = /([a-zA-Zа-яА-ЯёЁ_]+)=(?:"([^"]*)"|'([^']*)'|«([^»]*)»|(\S+))|"([^"]*)"|'([^']*)'|«([^»]*)»|(\S+)/g;
  let m;
  while ((m = re.exec(String(raw ?? ""))) !== null) {
    if (m[1]) {
      const k = normName(m[1]);
      kv[k] = m[2] ?? m[3] ?? m[4] ?? m[5] ?? "";
    } else {
      const v = m[6] ?? m[7] ?? m[8] ?? m[9] ?? "";
      if (v) pos.push(v);
    }
  }
  return { pos, kv };
}

function resolveCheckTarget(tokens) {
  // Пробуем 3, 2, 1 слов с начала — чтобы «Владение мечом», «Сотворение заклинаний» и «Первая помощь» совпали целиком
  for (let len = Math.min(3, tokens.length); len >= 1; len--) {
    const phrase = normName(tokens.slice(0, len).join(" "));
    if (SKILL_INDEX.has(phrase)) return { target: SKILL_INDEX.get(phrase), consumed: len };
    if (STAT_INDEX.has(phrase)) return { target: STAT_INDEX.get(phrase), consumed: len };
  }
  // Нечёткий префикс по 1-2 словам
  for (let len = Math.min(2, tokens.length); len >= 1; len--) {
    const phrase = normName(tokens.slice(0, len).join(" "));
    if (phrase.length < 3) continue;
    for (const [k, v] of SKILL_INDEX) if (k.startsWith(phrase)) return { target: v, consumed: len };
    for (const [k, v] of STAT_INDEX) if (k.startsWith(phrase)) return { target: v, consumed: len };
  }
  return null;
}

function resolveStatusTarget(tokens) {
  for (let len = Math.min(3, tokens.length); len >= 1; len--) {
    const phrase = normName(tokens.slice(0, len).join(" "));
    if (STATUS_EXTRA_ALIASES[phrase]) {
      const st = STATUS_EFFECTS.find(s => s.id === STATUS_EXTRA_ALIASES[phrase]);
      if (st) return { status: st, consumed: len };
    }
    const exact = STATUS_EFFECTS.find(s => normName(s.id) === phrase || normName(s.name) === phrase);
    if (exact) return { status: exact, consumed: len };
    if (phrase.length >= 3) {
      const partial = STATUS_EFFECTS.find(s => normName(s.name).startsWith(phrase));
      if (partial) return { status: partial, consumed: len };
    }
  }
  return null;
}

function resolveCurrency(token) {
  const k = normName(token).replace(/\.$/, "");
  if (CURRENCY_ALIASES[k]) return CURRENCY_ALIASES[k];
  for (const c of currencies()) {
    if (normName(c.key) === k || normName(c.label) === k || normName(c.abbr).replace(/\.$/, "") === k) return c.key;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*  Генерация DOM-чипов обогатителя                                           */
/* -------------------------------------------------------------------------- */

function makeChip({ cmd, icon, label, title, payload, gmOnly = false, extraHtml = "" }) {
  const a = document.createElement("a");
  a.className = `vd-enrich vd-enrich-${cmd}${gmOnly ? " vd-enrich-gm" : ""}`;
  a.dataset.vdEnrich = cmd;
  a.dataset.vdPayload = JSON.stringify(payload);
  if (gmOnly) a.dataset.gmOnly = "1";
  a.setAttribute("role", "button");
  a.setAttribute("tabindex", "0");
  a.dataset.tooltipText = title;
  a.innerHTML = `<i class="fa-solid ${icon}" aria-hidden="true"></i><span>${esc(label)}</span>${extraHtml}`;
  return a;
}

function enrichMatch(match) {
  const cmd = String(match[1] ?? "").toLowerCase();
  const raw = String(match[2] ?? "").trim();
  if (!raw) return null;
  const { pos, kv } = parseTagArgs(raw);
  const customLabel = kv.label || kv.подпись || "";

  if (cmd === "check") {
    const found = resolveCheckTarget(pos);
    if (!found) return null;
    const rest = pos.slice(found.consumed);
    let dc = kv.dc || kv.сл ? Number(kv.dc || kv.сл) : null;
    let mod = kv.mod || kv.мод ? Number(kv.mod || kv.мод) : 0;
    for (const tok of rest) {
      if (/^[+-]\d+$/.test(tok)) mod += Number(tok);
      else if (/^\d+$/.test(tok) && dc === null) dc = Number(tok);
    }
    if (!Number.isFinite(dc) || dc <= 0) dc = null;
    if (!Number.isFinite(mod)) mod = 0;
    const parts = [found.target.label];
    if (dc) parts.push(`СЛ ${dc}`);
    if (mod) parts.push(mod > 0 ? `+${mod}` : `${mod}`);
    const label = customLabel || parts.join(" · ");
    const gmPartyBtn = `<span class="vd-enrich-sub vd-gm-only" data-vd-enrich-party="1" data-tooltip="Запросить эту проверку у всей партии в чат"><i class="fa-solid fa-bullhorn" aria-hidden="true"></i></span>`;
    return makeChip({
      cmd: "check",
      icon: "fa-dice-d20",
      label,
      title: `Бросить: ${parts.join(" ")} (Shift — быстро; ведущий: иконка рупора или Alt+клик — запрос в чат)`,
      payload: { kind: found.target.kind, key: found.target.key, label: found.target.label, dc, mod },
      extraHtml: gmPartyBtn
    });
  }

  if (cmd === "damage") {
    const formula = pos[0] || kv.formula || kv.формула || "1d6";
    let damageType = "bludgeoning";
    let where = "torso";
    let ignoreArmor = false;
    let nonLethal = false;
    let reason = kv.reason || kv.причина || "";
    if (kv.loc || kv.часть) {
      const lk = normName(kv.loc || kv.часть).replace(/\s+/g, "");
      if (LOC_ALIASES[lk]) where = LOC_ALIASES[lk];
    }
    if (kv.type || kv.тип) {
      const tk = normName(kv.type || kv.тип);
      if (DMG_TYPE_ALIASES[tk]) damageType = DMG_TYPE_ALIASES[tk];
    }
    for (const tok of pos.slice(1)) {
      const n = normName(tok);
      if (DMG_TYPE_ALIASES[n]) damageType = DMG_TYPE_ALIASES[n];
      else if (LOC_ALIASES[n]) where = LOC_ALIASES[n];
      else if (["ap", "игнор", "мимо", "ignorearmor"].includes(n)) ignoreArmor = true;
      else if (["nonlethal", "нелет", "нелетальный"].includes(n)) nonLethal = true;
      else if (!reason) reason = tok;
    }
    const rawDmg = DAMAGE_TYPES[damageType];
    const typeLbl = typeof rawDmg === "string" ? rawDmg : String(rawDmg?.label ?? "");
    const locLbl = where === "all" ? "всё тело" : where === "random" ? "случ. часть" : (LOCATIONS_HUMANOID[where]?.label ?? "");
    const label = customLabel || [formula, typeLbl ? typeLbl.toLowerCase() : "", ignoreArmor ? "мимо брони" : ""].filter(Boolean).join(" · ");
    return makeChip({
      cmd: "damage",
      icon: "fa-burst",
      label,
      title: `Нанести урон ${formula}${typeLbl ? ` (${typeLbl})` : ""}${locLbl ? ` · ${locLbl}` : ""} выделенным токенам`,
      payload: { formula, damageType, where, ignoreArmor, nonLethal, reason }
    });
  }

  if (cmd === "status") {
    const found = resolveStatusTarget(pos);
    if (!found) return null;
    const rest = pos.slice(found.consumed);
    let rounds = kv.rounds || kv.раунды ? Number(kv.rounds || kv.раунды) : 0;
    for (const tok of rest) {
      const m = tok.match(/^(\d+)/);
      if (m && !rounds) rounds = Number(m[1]);
    }
    if (!Number.isFinite(rounds) || rounds < 0) rounds = 0;
    const label = customLabel || `${found.status.name}${rounds > 0 ? ` (${rounds} р.)` : ""}`;
    return makeChip({
      cmd: "status",
      icon: "fa-skull-crossbones",
      label,
      title: `Наложить состояние «${found.status.name}»${rounds ? ` на ${rounds} раунд.` : ""} на выделенные токены`,
      payload: { statusId: found.status.id, name: found.status.name, rounds }
    });
  }

  if (cmd === "scene") {
    const sceneRef = kv.scene || kv.сцена || pos[0] || "";
    if (!sceneRef) return null;
    const levelRef = kv.level || kv.этаж || "";
    const pull = pos.some(t => ["pull", "отряд", "партия", "перенести"].includes(normName(t))) || kv.pull === "1" || kv.pull === "true";
    const label = customLabel || `${sceneRef}${levelRef ? ` · ${levelRef}` : ""}${pull ? " (с отрядом)" : ""}`;
    return makeChip({
      cmd: "scene",
      icon: pull ? "fa-people-arrows" : "fa-map-location-dot",
      label,
      title: `Ведущий: ${pull ? "перенести отряд на сцену" : "открыть сцену"} «${sceneRef}»${levelRef ? ` (этаж «${levelRef}»)` : ""}`,
      payload: { sceneRef, levelRef, pull },
      gmOnly: true
    });
  }

  if (cmd === "wave") {
    const waveRef = kv.wave || kv.волна || pos.join(" ").trim();
    if (!waveRef) return null;
    const label = customLabel || `Волна: ${waveRef}`;
    return makeChip({
      cmd: "wave",
      icon: "fa-khanda",
      label,
      title: `Ведущий: выпустить волну подкреплений «${waveRef}» на текущей сцене`,
      payload: { waveRef },
      gmOnly: true
    });
  }

  if (cmd === "award" || cmd === "pay") {
    const amount = Number(String(pos[0] ?? kv.amount ?? "").replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const rest = pos.slice(1);
    const scopeSelected = rest.some(t => ["selected", "выбранным", "выбранный", "токен"].includes(normName(t))) || kv.scope === "selected";
    const note = kv.note || kv.причина || kv.за || "";
    let kind = cmd === "award" ? "ip" : "currency";
    let currency = "crowns";
    for (const tok of rest) {
      const n = normName(tok).replace(/\./g, "");
      if (["оу", "ip", "опыт"].includes(n)) { kind = "ip"; continue; }
      const cur = resolveCurrency(tok);
      if (cur) { kind = "currency"; currency = cur; }
    }
    const curDef = currencies().find(c => c.key === currency);
    const unitLbl = kind === "ip" ? "О.У." : (curDef?.abbr ?? "кр.");
    const label = customLabel || `+${amount} ${unitLbl}${scopeSelected ? " (выбр.)" : ""}`;
    return makeChip({
      cmd,
      icon: kind === "ip" ? "fa-star" : "fa-coins",
      label,
      title: `Ведущий: выдать ${amount} ${unitLbl} ${scopeSelected ? "выделенным персонажам" : "всей партии"}${note ? ` (${note})` : ""}`,
      payload: { kind, amount, currency, scopeSelected, note },
      gmOnly: true
    });
  }

  if (cmd === "sound") {
    const key = (kv.key || pos[0] || "").trim();
    if (!key) return null;
    const label = customLabel || `Звук: ${key}`;
    return makeChip({
      cmd: "sound",
      icon: "fa-volume-high",
      label,
      title: `Ведущий: проиграть звук «${key}» всем игрокам`,
      payload: { key },
      gmOnly: true
    });
  }

  if (cmd === "music") {
    const name = (kv.playlist || pos[0] || "").trim();
    const stop = pos.some(t => ["stop", "стоп", "тишина"].includes(normName(t))) || kv.stop === "1";
    if (!name && !stop) return null;
    const label = customLabel || (stop ? "Музыка: стоп" : `Музыка: ${name}`);
    return makeChip({
      cmd: "music",
      icon: stop ? "fa-volume-xmark" : "fa-music",
      label,
      title: stop ? "Ведущий: остановить все плейлисты" : `Ведущий: включить плейлист «${name}»`,
      payload: { name, stop },
      gmOnly: true
    });
  }

  if (cmd === "show") {
    const target = (kv.img || kv.actor || pos[0] || "").trim();
    if (!target) return null;
    const title = kv.title || kv.имя || pos[1] || "";
    const subtitle = kv.sub || kv.подпись || "";
    const label = customLabel || `Показать: ${title || target}`;
    return makeChip({
      cmd: "show",
      icon: "fa-image",
      label,
      title: `Ведущий: показать арт/портрет «${title || target}» всем игрокам`,
      payload: { target, title, subtitle },
      gmOnly: true
    });
  }

  if (cmd === "clue") {
    const mysteryRef = kv.mystery || kv.дело || pos[0] || "";
    const clueRef = kv.clue || kv.улика || pos[1] || "";
    if (!mysteryRef) return null;
    const label = customLabel || (clueRef ? `Улика: ${clueRef}` : `Дело: ${mysteryRef}`);
    return makeChip({
      cmd: "clue",
      icon: "fa-magnifying-glass",
      label,
      title: clueRef ? `Открыть улику «${clueRef}» в деле «${mysteryRef}»` : `Открыть расследование «${mysteryRef}»`,
      payload: { mysteryRef, clueRef }
    });
  }

  return null;
}

/* -------------------------------------------------------------------------- */
/*  Исполнение кликов по обогащённым тегам                                    */
/* -------------------------------------------------------------------------- */

function pickActorsForAction({ allowNonCharacter = true, preferTargetsForGM = false } = {}) {
  const controlled = (canvas?.tokens?.controlled ?? [])
    .map(t => t.actor)
    .filter(a => a && (allowNonCharacter || a.type === "character"));
  if (controlled.length) return [...new Set(controlled)];
  if (preferTargetsForGM && game.user?.isGM) {
    const targets = [...(game.user.targets ?? [])]
      .map(t => t.actor)
      .filter(a => a && (allowNonCharacter || a.type === "character"));
    if (targets.length) return [...new Set(targets)];
  }
  if (game.user?.character && (allowNonCharacter || game.user.character.type === "character")) {
    return [game.user.character];
  }
  const owned = game.actors?.find(a => a.type === "character" && a.isOwner);
  return owned ? [owned] : [];
}

async function handleCheckClick(payload, event, forcePartyPrompt = false) {
  if (game.user?.isGM && (forcePartyPrompt || event.altKey)) {
    const heroes = partyActors();
    const checkKey = payload.kind === "skill" ? payload.key : `stat:${payload.key}`;
    const dc = payload.dc ?? null;
    const mod = Number(payload.mod) || 0;
    const label = payload.label || checkKey;
    const whoLine = heroes.length ? heroes.map(a => esc(a.name)).join(", ") : "Весь отряд";
    const subParts = [];
    if (dc !== null) subParts.push(`СЛ ${dc}`);
    if (mod) subParts.push(`Поправка ${mod > 0 ? `+${mod}` : mod}`);
    if (!subParts.length) subParts.push("Открытая проверка");
    return ChatMessage.create({
      speaker: { alias: "Запрос проверки" },
      content: `<div class="vedmak-card turn vd-prompt-card">
        <header class="card-head">
          <span class="card-glyph" aria-hidden="true"><i class="fa-solid fa-bullhorn"></i></span>
          <div class="card-ident">
            <span class="vd-pcheck-kicker">Запрос проверки</span>
            <span class="card-name">${esc(label)}</span>
            <span class="card-sub">${esc(subParts.join(" · "))}</span>
          </div>
          ${dc !== null ? `<div class="card-value">${ringHtml()}<b>${dc}</b><span class="cap">СЛ</span></div>` : ""}
        </header>
        <div class="card-body">
          <p class="vd-prompt-who"><b>Кому:</b> ${whoLine}</p>
          <div class="vd-chat-acts">
            <button type="button" class="vd-chat-btn primary vd-prompt-roll" data-vedmak="gmPromptCheck"
              data-check-key="${esc(checkKey)}" data-dc="${dc ?? ""}" data-mod="${mod}"
              data-mod-label="" data-label="${esc(label)}">
              <i class="fa-solid fa-dice-d10" aria-hidden="true"></i> Бросить ${esc(label)}${dc !== null ? ` (СЛ ${dc})` : ""}
            </button>
          </div>
        </div>
      </div>`,
      flags: { [SYSTEM_ID]: { gmPromptCheck: { checkKey, dc, mod, label } } }
    });
  }

  const actors = pickActorsForAction({ allowNonCharacter: true });
  const actor = actors[0];
  if (!actor) return ui.notifications.warn("Выделите токен персонажа или назначьте своего персонажа, чтобы сделать проверку.");
  const opts = {
    dc: payload.dc ?? undefined,
    mod: payload.mod || 0,
    skipDialog: !!event.shiftKey
  };
  if (payload.kind === "skill") return actor.rollSkill(payload.key, opts);
  return actor.rollStat(payload.key, opts);
}

async function handleDamageClick(payload) {
  const actors = pickActorsForAction({ allowNonCharacter: true, preferTargetsForGM: true });
  if (!actors.length) return ui.notifications.warn("Выделите токен (или выберите цель), чтобы нанести урон.");
  const { manualDamage } = await import("../combat/manual.mjs");
  return manualDamage(actors, {
    formula: payload.formula,
    damageType: payload.damageType,
    where: payload.where,
    ignoreArmor: !!payload.ignoreArmor,
    nonLethal: !!payload.nonLethal,
    reason: payload.reason || "Урон из заметки"
  });
}

async function handleStatusClick(payload) {
  const actors = pickActorsForAction({ allowNonCharacter: true, preferTargetsForGM: true });
  if (!actors.length) return ui.notifications.warn("Выделите токен (или выберите цель), чтобы наложить состояние.");
  const owned = game.user?.isGM ? actors : actors.filter(a => a.isOwner);
  if (!owned.length) return refuse("Нет прав изменять состояния этого актёра.");
  const cfg = STATUS_EFFECTS.find(s => s.id === payload.statusId);
  if (!cfg) return;
  let applied = 0;
  for (const actor of owned) {
    const existing = actor.effects?.find(e => e.active && e.statuses?.has(cfg.id));
    if (existing) continue;
    const rounds = Math.max(0, Math.floor(Number(payload.rounds) || 0));
    const timedFields = rounds > 0
      ? (inCombat(actor)
          ? { flags: { [SYSTEM_ID]: { statusRounds: rounds } }, duration: { value: null, expiry: null, expired: false } }
          : { flags: { [SYSTEM_ID]: { statusRounds: 0 } }, start: startNow(), duration: { ...roundsAsTime(rounds), expired: false } })
      : {};
    const data = {
      name: cfg.name,
      img: cfg.img,
      statuses: [cfg.id],
      ...(cfg.system ? { system: foundry.utils.deepClone(cfg.system) } : {}),
      ...timedFields
    };
    await actor.createEmbeddedDocuments("ActiveEffect", [data]);
    applied++;
  }
  if (applied) {
    ui.notifications.info(`Состояние «${cfg.name}» наложено (${applied}).`);
  } else {
    ui.notifications.info(`Состояние «${cfg.name}» уже активно на выбранных целях.`);
  }
}

async function handleSceneClick(payload) {
  if (!game.user?.isGM) return refuse("Переключать сцены может только ведущий.");
  const q = normName(payload.sceneRef);
  const scene = game.scenes.get(payload.sceneRef)
    ?? game.scenes.find(s => normName(s.name) === q)
    ?? game.scenes.find(s => normName(s.name).includes(q));
  if (!scene) return ui.notifications.warn(`Сцена «${payload.sceneRef}» не найдена в мире.`);

  let levelId = null;
  if (payload.levelRef && scene.levels?.size) {
    const lq = normName(payload.levelRef);
    const lvl = scene.levels.get(payload.levelRef)
      ?? [...scene.levels.values()].find(l => normName(l.name) === lq)
      ?? [...scene.levels.values()].find(l => normName(l.name).includes(lq));
    levelId = lvl?.id ?? null;
  }

  if (payload.pull) {
    const { travelPartyToScene } = await import("../map/continent-bridge.mjs");
    return travelPartyToScene(scene, { levelId });
  }
  await scene.view(levelId ? { level: levelId } : {});
  ui.notifications.info(`Открыта сцена «${scene.name}»${levelId ? ` (${scene.levels.get(levelId)?.name ?? ""})` : ""}.`);
}

async function handleWaveClick(payload) {
  if (!game.user?.isGM) return refuse("Запускать волны подкреплений может только ведущий.");
  const scene = canvas?.scene;
  if (!scene) return ui.notifications.warn("Нет активной сцены на холсте.");
  const { getSceneWaves, triggerSceneWave } = await import("../apps/scene-workshop-director.mjs");
  const waves = getSceneWaves(scene);
  const q = normName(payload.waveRef);
  const wave = waves.find(w => w.id === payload.waveRef || normName(w.name) === q)
    ?? waves.find(w => normName(w.name).includes(q));
  if (!wave) return ui.notifications.warn(`Волна «${payload.waveRef}» не найдена на сцене «${scene.name}».`);
  return triggerSceneWave(scene, wave.id);
}

async function handleAwardPayClick(payload) {
  if (!game.user?.isGM) return refuse("Выдавать награды и монеты может только ведущий.");
  let targets = payload.scopeSelected
    ? (canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(a => a?.type === "character")
    : partyActors();
  targets = [...new Set(targets)];
  if (!targets.length) return ui.notifications.warn("Нет подходящих персонажей для выдачи награды.");

  const curDef = currencies().find(c => c.key === payload.currency) ?? currencies()[0];
  const amount = Math.round(Number(payload.amount) || 0);
  if (amount <= 0) return;

  const isIp = payload.kind === "ip";
  const unitLabel = isIp ? "О.У." : (curDef?.abbr ?? "кр.");
  const names = targets.map(a => a.name).join(", ");
  const ok = await DialogV2.confirm({
    window: { title: isIp ? "Выдать О.У." : "Выдать монеты", icon: isIp ? "fa-solid fa-star" : "fa-solid fa-coins" },
    classes: ["vedmak", "vedmak-dialog"],
    content: `<p>Выдать <b>+${amount} ${esc(unitLabel)}</b> каждому из: <b>${esc(names)}</b>?${payload.note ? `<br><span class="hint">${esc(payload.note)}</span>` : ""}</p>`,
    yes: { label: "Выдать" },
    no: { label: "Отмена" },
    rejectClose: false
  });
  if (!ok) return;

  const curKey = `system.money.${CURRENCY_KEYS.includes(payload.currency) ? payload.currency : "crowns"}`;
  for (const a of targets) {
    if (isIp) {
      const curVal = Number(a.system?.improvementPoints?.value) || 0;
      const curTot = Number(a.system?.improvementPoints?.total) || 0;
      await a.update({
        "system.improvementPoints.value": curVal + amount,
        "system.improvementPoints.total": curTot + amount
      });
    } else {
      const cur = Number(foundry.utils.getProperty(a, curKey)) || 0;
      await a.update({ [curKey]: cur + amount });
    }
  }
  const title = isIp ? "Награда: Очки улучшения" : "Выплата монет";
  const subtitle = payload.note || `${targets.length} ${plural(targets.length, "герой", "героя", "героев")}`;
  const icon = `fa-solid ${isIp ? "fa-star" : "fa-coins"}`;
  const body = `<p>Каждому начислено <b>+${amount} ${esc(unitLabel)}</b>: ${targets.map(a => `<b>${esc(a.name)}</b>`).join(", ")}.</p>`;
  await postCard(null, title, body, { subtitle, icon, speaker: { alias: "Награда" } });
}

async function onEnricherClick(event) {
  const chip = event.target?.closest?.("a.vd-enrich[data-vd-enrich]");
  if (!chip) return;
  event.preventDefault();
  event.stopPropagation();
  const cmd = chip.dataset.vdEnrich;
  let payload;
  try { payload = JSON.parse(chip.dataset.vdPayload || "{}"); } catch { return; }
  const subParty = Boolean(event.target?.closest?.("[data-vd-enrich-party]"));

  if (cmd === "check") return handleCheckClick(payload, event, subParty);
  if (cmd === "damage") return handleDamageClick(payload);
  if (cmd === "status") return handleStatusClick(payload);
  if (cmd === "scene") return handleSceneClick(payload);
  if (cmd === "wave") return handleWaveClick(payload);
  if (cmd === "award" || cmd === "pay") return handleAwardPayClick(payload);
  if (cmd === "sound") {
    if (!game.user?.isGM) return refuse("Транслировать звуки может только ведущий.");
    const m = await import("../apps/soundboard.mjs");
    if (!m.broadcastGmSound(payload.key)) ui.notifications.warn(`Звук «${payload.key}» не найден в библиотеке.`);
    return;
  }
  if (cmd === "music") {
    if (!game.user?.isGM) return refuse("Управлять музыкой может только ведущий.");
    if (payload.stop) {
      for (const p of game.playlists ?? []) if (p.playing) await p.stopAll().catch(() => {});
      return ui.notifications.info("Музыка остановлена.");
    }
    const m = await import("../apps/soundboard.mjs");
    const pl = await m.playMoodPlaylist(payload.name);
    if (!pl) ui.notifications.warn(`Плейлист «${payload.name}» не найден.`);
    return;
  }
  if (cmd === "show") {
    if (!game.user?.isGM) return refuse("Показывать арты может только ведущий.");
    let img = payload.target;
    let title = payload.title || "";
    const byActor = game.actors?.find(a => normName(a.name) === normName(payload.target))
      ?? game.actors?.get(payload.target);
    if (byActor) {
      img = byActor.img;
      if (!title) title = String(byActor.getFlag("vedmak", "hiddenName") || byActor.name);
    }
    const [{ ensureRareCss }, m] = await Promise.all([
      import("../apps/lazy-ui.mjs"),
      import("../apps/handouts-spotlight.mjs")
    ]);
    await ensureRareCss();
    return m.showArtSpotlight({ img, title, subtitle: payload.subtitle || "" });
  }
  if (cmd === "clue") {
    return game.vedmak?.investigation?.openClue?.(payload.mysteryRef, payload.clueRef)
      ?? game.vedmak?.investigation?.open?.();
  }
}

/* -------------------------------------------------------------------------- */
/*  Справочник тегов для ведущего (копирование в 1 клик)                       */
/* -------------------------------------------------------------------------- */

const CHEATSHEET_ITEMS = [
  { tag: "[[/check Проницательность 16]]", desc: "Проверка навыка или характеристики с СЛ (Alt+клик ГМ — запрос всей партии)" },
  { tag: "[[/check Внимание 14 -2 label=\"Заметить засаду\"]]", desc: "Проверка со штрафом и своей подписью" },
  { tag: "[[/damage 3d6+2 режущий loc=голова]]", desc: "Открыть диалог урона без атаки для выделенных токенов" },
  { tag: "[[/damage 2d6 огонь all ap]]", desc: "Урон по всему телу мимо брони" },
  { tag: "[[/status Кровотечение 3]]", desc: "Наложить состояние на выделенные/целевые токены (с длительностью в раундах)" },
  { tag: "[[/scene \"Таверна\" level=\"Подвал\" pull]]", desc: "Ведущий: переключить сцену и этаж (pull — перенести отряд)" },
  { tag: "[[/wave \"Засада\"]]", desc: "Ведущий: выпустить волну подкреплений текущей сцены" },
  { tag: "[[/award 3 ОУ note=\"За заказ\"]]", desc: "Ведущий: начислить О.У. всей партии" },
  { tag: "[[/pay 150 крон]]", desc: "Ведущий: выдать кроны/орены/флорены всей партии (или selected — выделенным)" },
  { tag: "[[/sound monster-roar]]", desc: "Ведущий: проиграть звук системы всем подключённым игрокам" },
  { tag: "[[/music \"Бой\"]]", desc: "Ведущий: включить плейлист по названию (или [[/music stop]])" },
  { tag: "[[/show \"Грифон\" title=\"Тень в небе\"]]", desc: "Ведущий: показать портрет актёра или URL изображения игрокам" },
  { tag: "[[/clue \"Зверь из болот\" \"Следы когтей\"]]", desc: "Открыть расследование или конкретную улику для проверки" }
];

export async function openEnricherCheatsheet() {
  const rows = CHEATSHEET_ITEMS.map((it, idx) => `
    <div class="vd-enr-row">
      <div class="vd-enr-info">
        <code class="vd-enr-code">${esc(it.tag)}</code>
        <div class="vd-enr-desc">${esc(it.desc)}</div>
      </div>
      <button type="button" class="vd-enr-copy" data-copy-idx="${idx}" data-tooltip="Скопировать тег"><i class="fa-solid fa-copy"></i></button>
    </div>
  `).join("");
  const dlg = new DialogV2({
    window: { title: "Справочник инлайн-тегов Ведьмака", icon: "fa-solid fa-wand-magic-sparkles" },
    classes: ["vedmak", "vedmak-dialog", "vd-enr-help"],
    position: { width: 580 },
    content: `<p class="hint" style="margin:0 0 8px">Вставляйте теги в журналы, описания сцен, заметки актёров и сообщения чата — они превратятся в кликабельные кнопки.</p><div class="vd-enr-list">${rows}</div>`,
    buttons: [{ action: "close", label: "Закрыть", default: true }],
    render: (_ev, el) => {
      const root = el instanceof HTMLElement ? el : el?.element;
      root?.addEventListener("click", ev => {
        const btn = ev.target?.closest?.("[data-copy-idx]");
        if (!btn) return;
        const item = CHEATSHEET_ITEMS[Number(btn.dataset.copyIdx)];
        if (!item) return;
        navigator.clipboard?.writeText?.(item.tag).then(
          () => ui.notifications.info(`Скопировано: ${item.tag}`),
          () => ui.notifications.info(item.tag)
        );
      });
    }
  });
  return dlg.render({ force: true });
}

/* -------------------------------------------------------------------------- */
/*  Регистрация в Foundry v14                                                 */
/* -------------------------------------------------------------------------- */

let listenersBound = false;

export function registerEnrichers() {
  const syncGmBody = () => document.body.classList.toggle("vd-gm", !!game.user?.isGM);
  if (game.ready) syncGmBody();
  Hooks.once("ready", syncGmBody);

  CONFIG.TextEditor.enrichers.push({
    id: `${SYSTEM_ID}.inlineCommands`,
    pattern: /\[\[\/(check|damage|status|scene|wave|award|pay|sound|music|show|clue)\s+([^\]]+)\]\]/gi,
    enricher: match => enrichMatch(match)
  });

  if (!listenersBound) {
    listenersBound = true;
    document.addEventListener("click", onEnricherClick);
    document.addEventListener("keydown", ev => {
      if ((ev.key === "Enter" || ev.key === " ") && ev.target?.matches?.("a.vd-enrich[data-vd-enrich]")) {
        onEnricherClick(ev);
      }
    });
  }

  Hooks.on("renderJournalDirectory", (_app, html) => {
    if (!game.user?.isGM) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    const header = root?.querySelector(".directory-header .header-actions") ?? root?.querySelector(".directory-header");
    if (!header || header.querySelector(".vd-enr-btn")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vd-enr-btn";
    btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Теги';
    btn.dataset.tooltip = "Справочник кликабельных инлайн-тегов ([[/check]], [[/damage]], [[/wave]]…)";
    btn.addEventListener("click", () => openEnricherCheatsheet());
    header.append(btn);
  });
}
