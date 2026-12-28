// Общие правила, константы и вспомогательные функции для игр в таверне (вынесено из tavern-app.mjs).

import { SKILLS } from "../../config/skills.mjs";
import { STATS } from "../../config/stats.mjs";
import { CURRENCY_KEYS, moneySetting, toCrowns, formatRate } from "../../config/money.mjs";
import { performCheck, rollD10 } from "../../dice/check.mjs";
import { resolveActor } from "../../core/sockets.mjs";
import { statusRollMods } from "../../combat/statuses.mjs";

const GENITIVE_BY_LABEL = {
  "Кроны": "крон",
  "Орены": "оренов",
  "Флорены": "флоренов",
  "Дукаты": "дукатов",
  "Марки": "марок",
  "Линтары": "линтаров",
  "Бизанты": "бизантов"
};

/** Проверить и привести ключ валюты к допустимому из system.money. */
export function normalizeCurrency(key) {
  return CURRENCY_KEYS.includes(key) ? key : "crowns";
}

/** Сведения о валюте из настроек мира. */
export function currencyInfo(key) {
  const k = normalizeCurrency(key);
  return moneySetting().list[k];
}

/** Родительный падеж множественного числа («40 оренов») либо сокращение для пользовательских валют. */
export function currencyGenitive(key) {
  const info = currencyInfo(key);
  return GENITIVE_BY_LABEL[info.label] ?? info.abbr;
}

/** Отформатировать сумму в одной валюте: «40 оренов» или «40 ор.». */
export function formatCoins(amount, key, { short = false } = {}) {
  const n = Math.trunc(Number(amount) || 0);
  const info = currencyInfo(key);
  return `${n} ${short ? info.abbr : currencyGenitive(info.key)}`;
}

/** Добавить монеты указанной валюты в кошелёк/банк (мутирует bag или возвращает новый объект). */
export function addToBag(bag, key, amount) {
  const out = bag && typeof bag === "object" ? { ...bag } : {};
  const n = Math.trunc(Number(amount) || 0);
  if (!n) return out;
  const k = normalizeCurrency(key);
  out[k] = (Number(out[k]) || 0) + n;
  return out;
}

/** Список ненулевых валют в наборе монет. */
export function bagEntries(bag) {
  const { list } = moneySetting();
  const out = [];
  for (const k of CURRENCY_KEYS) {
    const amount = Math.trunc(Number(bag?.[k]) || 0);
    if (amount > 0) out.push({ key: k, amount, ...list[k] });
  }
  return out;
}

/** Общее число монет всех валют в наборе (для стопок на сукне). */
export function bagTotalCount(bag) {
  return bagEntries(bag).reduce((sum, e) => sum + e.amount, 0);
}

/** Суммарная стоимость набора монет в кронах (для подсказок и пропорционального деления). */
export function bagCrownsValue(bag) {
  const normalized = {};
  for (const k of CURRENCY_KEYS) normalized[k] = Math.max(0, Number(bag?.[k]) || 0);
  return Math.round(toCrowns(normalized) * 100) / 100;
}

/** Строка банка/выплаты: «40 оренов» для одной валюты или «20 кр. + 10 фл.» для смешанной кучи. */
export function formatBag(bag, { short = false, fallbackCurrency = "crowns" } = {}) {
  const entries = bagEntries(bag);
  if (!entries.length) return formatCoins(0, fallbackCurrency, { short });
  if (entries.length === 1) return formatCoins(entries[0].amount, entries[0].key, { short });
  return entries.map(e => `${e.amount} ${e.abbr}`).join(" + ");
}

/** Список вариантов валют для <select> с подсказкой курса. */
export function currencyOptions(selectedKey, { full = false } = {}) {
  const sel = normalizeCurrency(selectedKey);
  const { list } = moneySetting();
  return CURRENCY_KEYS.map(k => {
    const c = list[k];
    return {
      key: k,
      label: c.label,
      abbr: c.abbr,
      text: full ? `${c.label} (${c.abbr})` : c.abbr,
      tip: `${c.label}${c.region ? ` (${c.region})` : ""} · 1 ${c.abbr} = ${formatRate(c.rate)} кр.`,
      selected: k === sel
    };
  });
}

/** Собрать планируемый банк по ставкам участников. */
export function playersPotBag(players, { game, stakeFn, tableCurrency = "crowns" }) {
  let bag = {};
  for (const p of players) {
    const stake = stakeFn(p);
    if (!stake) continue;
    const cur = game === "hoard" ? normalizeCurrency(tableCurrency) : normalizeCurrency(p.currency ?? tableCurrency);
    bag = addToBag(bag, cur, stake);
  }
  return bag;
}

export const TAVERN_GAMES = {
  armwrestle: { short: "Руки", label: "Борьба на руках", min: 2, max: 2, icon: "fa-solid fa-hand-fist",
    hint: "Встречные проверки Силы; победа — два выигранных раунда подряд. Каждый раунд оба теряют 5 Вын; кто опустился до порога ранения — проиграл." },
  poker: { short: "Покер", label: "Покер на костях", min: 2, max: 2, icon: "fa-solid fa-dice",
    hint: "Оба бросают пять d6, затем один раз перебрасывают выбранные кости (щёлкните по ним) или оставляют руку, и вскрываются." },
  drinking: { short: "Выпивка", label: "Соревнование по выпивке", min: 2, max: 8, icon: "fa-solid fa-beer-mug-empty",
    hint: "Стойкость СЛ 10, с каждой порцией СЛ +2. Первый провал — опьянение, второй — тошнота и выбывание." },
  hoard: { short: "Клад", label: "Драконий клад", min: 2, max: 4, icon: "fa-solid fa-coins",
    hint: "Каждый кладёт по 10 монет в кучу. Змея бросает Внимание (12 + d10); перебил Ловкостью рук — 5 монет из кучи, нет — Уклонение против укуса (10 + d10), иначе яд." },
  fillet: { short: "Филе", label: "Филе из пяти пальцев", min: 1, max: 1, icon: "fa-solid fa-hand",
    hint: "Владение лёгкими клинками СЛ 12; после удачного удара можно ускориться (СЛ +3). После двух ускорений предел ставок удваивается, и после удара на новом темпе можно закончить." },
  knives: { short: "Ножи", label: "Метание ножей", min: 2, max: 4, icon: "fa-solid fa-bullseye",
    hint: "По 3 броска в деревянную мишень (Лёгкие клинки или Атлетика): яблочко 10, кольцо 6, край 3. На 3-м броске доступен риск «Ва-банк ×2»." },
  gwent: { short: "Гвинт", label: "Гвинт", min: 2, max: 2, icon: "fa-solid fa-layer-group",
    hint: "Быстрый Гвинт (3 раунда по навыкам и таблице d10) либо Карточный стол 2.0 с колодами четырёх фракций, рядами, погодой, шпионами и героями." },
  brawl: { short: "Драка", label: "Кулачный бой", min: 0, max: 0, icon: "fa-solid fa-hand-back-fist",
    hint: "Кулачный ринг прямо в таверне (приёмы, нелетальные ПЗ, Вын и ставки толпы) или классический бой на сцене в трекере инициативы." },
  inn: { short: "Корчма", label: "Заведение («Покидая Дорогу»)", min: 0, max: 0, icon: "fa-solid fa-signs-post",
    hint: "Конструктор таверны, постоялого двора, клуба, ночлежки или борделя: комнаты, услуги по СЛ, вывеска, причуда, гость и быстрый переход к ночлегу." }
};

/** Игры с банком: филе ставят зрители (предел — проверка Азартных игр), кулачный ринг — свой банк + ставки толпы. */
export const BANK_GAMES = ["armwrestle", "poker", "drinking", "hoard", "gwent", "knives"];
export const HOARD_STAKE = 10;
export const TAVERN_STATUSES = new Set(["intoxicated", "nauseated", "poisoned", "bleeding"]);

/** Доля в процентах для шкал. */
export const pct = (v, max) => (max > 0 ? Math.max(0, Math.min(100, Math.round((Number(v) || 0) / max * 100))) : 0);

/** Стопки монет банка: высоты по долям, всего монет — от суммы. */
export function coinStacks(sum, stacks = 3) {
  const total = Math.max(sum ? 2 : 0, Math.min(stacks * 8, Math.round(stacks === 7 ? sum * 2 : sum / 3)));
  const shape = stacks === 7 ? [.1, .16, .2, .22, .16, .1, .06] : [.3, .45, .25];
  return shape.map(k => ({ coins: Array.from({ length: Math.max(sum ? 1 : 0, Math.round(total * k)) }) }));
}

/** Годится ли актор за игровой стол (персонаж или чудовище/НИП со статами и навыками). */
export function isPlayableActor(actor) {
  return !!actor && !!actor.system?.stats && !!actor.system?.skills;
}

/**
 * Канонический ключ участника для защиты от дублей:
 * связанный токен и его Actor дают один ключ (Actor.uuid), несвязанный токен — свой Token.uuid.
 */
export function actorKey(uuid) {
  if (!uuid) return "";
  const doc = fromUuidSync(uuid);
  if (!doc) return uuid;
  if (doc.documentName === "Token") return doc.actorLink === false ? doc.uuid : (doc.actor?.uuid ?? doc.uuid);
  return doc.uuid;
}

/** Иммунитет к яду (чудовища, «Иволга», «Мангуст»). */
export function isPoisonImmune(actor) {
  if (!actor) return false;
  if (actor.system?.immunities?.includes?.("poisoned")) return true;
  return !!actor.effects?.some(e => e.active && (e.flags?.vedmak?.alchemy?.immune?.includes?.("poisoned")
    || /иволга|мангуст/i.test(e.name ?? "")));
}

/** Итоговая основа навыка актора с учётом ранений и статусов (как в actor.rollSkill). */
export function skillBase(actor, key) {
  const def = SKILLS[key];
  const skill = actor?.system?.skills?.[key];
  if (!def || !skill) return 0;
  const statVal = actor.system.stats?.[def.stat]?.effective ?? 0;
  const sum = statVal + (skill.total ?? 0) + (skill.penalty ?? 0);
  const base = skill.base !== undefined ? skill.base : Math.max(0, sum);
  const statusMod = statusRollMods(actor, "skill", { skill: key }).reduce((s, m) => s + (m.value ?? 0), 0);
  return base + statusMod;
}

/** Проверка навыка участника без окна: параметр + навык + ранения + статусы + поправка «±». */
export function skillCheck(actor, key, mod, title, dc = null) {
  const def = SKILLS[key];
  const skill = actor.system.skills?.[key];
  const statVal = actor.system.stats?.[def.stat]?.effective ?? 0;
  const skillTotal = skill?.total ?? 0;
  const penalty = skill?.penalty ?? 0;
  const parts = [
    { label: STATS[def.stat]?.label ?? def.stat, value: statVal, always: true },
    { label: def.label, value: skillTotal, always: true }
  ];
  const sum = statVal + skillTotal + penalty;
  if (penalty) parts.push({ label: "Ранения и СД", value: penalty });
  if (skill && skill.base !== undefined && skill.base !== Math.max(0, sum)) {
    parts.push({ label: "Ранения (множитель)", value: skill.base - sum });
  }
  parts.push(...statusRollMods(actor, "skill", { skill: key }));
  if (mod) parts.push({ label: "Поправка «±»", value: mod });
  return performCheck({ actor, title, parts, dc, toChat: false });
}

/** Бросок без актора (змея, укус): основа + d10 по правилам системы (провал не опускает основу ниже 0). */
export async function plainRoll(base) {
  const d = await rollD10();
  const total = d.fumble ? Math.max(Math.min(base, 0), base - d.fumbleValue) : base + d.rollValue;
  return { total, rolls: d.rolls };
}

/** Открыть памятку «Игры в таверне» (правила и жульничество) на текущем клиенте. */
export async function openTavernRulesJournal() {
  for (const pack of game.packs.filter(p => p.documentName === "JournalEntry")) {
    const entry = (await pack.getIndex()).find(e => e.name === "Игры в таверне");
    if (entry) return (await pack.getDocument(entry._id))?.sheet.render(true);
  }
  const local = game.journal.getName("Игры в таверне");
  if (local) return local.sheet.render(true);
  ui.notifications.info("Памятка «Игры в таверне» не найдена.");
}

/** Подпись главной кнопки хода для выбранной игры. */
export function turnLabel(game, state, { gwentMode = "quick" } = {}) {
  if (game === "gwent" && gwentMode === "table") return "Раздать карты";
  if (game === "knives") {
    if (!state.started) return "Начать метание";
    return state.tiebreak ? "Бросок (тай-брейк)" : "Бросить нож";
  }
  return {
    armwrestle: "Раунд", drinking: "Налить порцию", hoard: "Раунд со змеёй", fillet: "Удар ножом",
    gwent: `Раунд ${Math.min(3, (state.round ?? 0) + 1)}`, poker: "Бросить кости"
  }[game] ?? "";
}

/** Справочная строка «что делать сейчас» для ясного понимания фазы игры. */
export function phaseInfo({ game, cfg, state, players, spectators, ready, brawlMode = "ring", gwentMode = "quick", tableCurrency = "crowns" }) {
  const count = players.length;
  const curKey = normalizeCurrency(state.currency ?? tableCurrency);
  const cur = currencyInfo(curKey);
  const potText = state.potBag ? formatBag(state.potBag, { short: true, fallbackCurrency: curKey })
    : (state.pot ? formatCoins(state.pot, curKey, { short: true }) : "");
  if (game === "inn") return null;
  if (game === "brawl") {
    if (brawlMode === "scene") {
      if (count < 2) return { cls: "wait", icon: "fa-solid fa-user-plus", text: `Посадите хотя бы 2 бойцов (сейчас ${count}), затем нажмите «Начать бой».` };
      return { cls: "ready", icon: "fa-solid fa-hand-back-fist", text: `Бойцов готово: ${count} — нажмите «Начать бой», чтобы перенести их в трекер инициативы.` };
    }
    if (state.done) {
      const winner = players.find(p => p.uuid === state.winner);
      if (winner) {
        return { cls: "win", icon: "fa-solid fa-trophy", text: `Бой окончен: победа ${winner.name}${state.endReason ? ` (${state.endReason})` : ""}${potText ? ` · банк ${potText}` : ""} · «Заново» для нового боя.` };
      }
      return { cls: "draw", icon: "fa-solid fa-scale-balanced", text: `Обоюдный нокаут — ничья · нажмите «Заново» для нового боя.` };
    }
    if (count < 2) return { cls: "wait", icon: "fa-solid fa-user-plus", text: `Для ринга нужно 2 бойца (сейчас ${count}). Посадите обоих и при желании добавьте ставки толпы.` };
    if (!state.ringActive) return { cls: "ready", icon: "fa-solid fa-hand-back-fist", text: "Укажите ставки бойцов и толпы (по желанию), затем нажмите «Выйти в круг»." };
    const [f0, f1] = players;
    const waiting = [f0, f1].filter(f => f && !f.stance).map(f => f.name);
    if (!waiting.length) return { cls: "ready", icon: "fa-solid fa-burst", text: "Оба бойца выбрали приём — нажмите «Обмен ударами»!" };
    return { cls: "play", icon: "fa-solid fa-hand-fist", text: `Раунд ${(state.round ?? 0) + 1}: выберите приём втайне от соперника. Ждём: ${waiting.join(", ")}.` };
  }
  if (state.done) {
    if (game === "poker" && state.scandal) {
      return { cls: "draw", icon: "fa-solid fa-fire-flame-curved", text: `Скандал! ${state.scandal.cheaterName} пойман на шулерстве — банк уходит ${state.scandal.victimName}. Можно сразу перейти в кулачный бой!` };
    }
    if (game === "hoard") {
      const best = Math.max(0, ...players.map(p => p.coins ?? 0));
      const champs = players.filter(p => (p.coins ?? 0) === best).map(p => p.name).join(", ");
      return { cls: "win", icon: "fa-solid fa-trophy", text: `Партия окончена: больше всех унёс ${champs} (${best} ${cur.abbr}) · нажмите «Заново» для новой партии.` };
    }
    if (game === "fillet") {
      const [p] = players;
      let specBag = {};
      for (const s of spectators) if ((s.bet || 0) > 0) specBag = addToBag(specBag, s.currency ?? curKey, s.bet);
      const specText = bagTotalCount(specBag) ? formatBag(specBag, { short: true, fallbackCurrency: curKey }) : "";
      if (state.won) {
        return { cls: "win", icon: "fa-solid fa-trophy", text: `${p?.name ?? "Игрок"} закончил без промаха${specText ? ` (+${specText} от зрителей)` : ""} · нажмите «Заново».` };
      }
      return { cls: "draw", icon: "fa-solid fa-droplet", text: `${p?.name ?? "Игрок"} порезался${specText ? ` (−${specText} зрителям)` : ""} · нажмите «Заново».` };
    }
    const winner = players.find(p => p.uuid === state.winner);
    if (winner) {
      return { cls: "win", icon: "fa-solid fa-trophy", text: `Победа: ${winner.name}${potText ? ` (банк ${potText})` : ""} · нажмите «Заново» для новой партии.` };
    }
    return { cls: "draw", icon: "fa-solid fa-scale-balanced", text: `Ничья${potText ? " — ставки возвращены" : ""} · нажмите «Заново» для новой партии.` };
  }
  if (!ready) {
    const need = cfg.min === cfg.max ? `${cfg.min}` : `${cfg.min}–${cfg.max}`;
    if (cfg.max && count > cfg.max) return { cls: "wait", icon: "fa-solid fa-triangle-exclamation", text: `Слишком много участников (${count}, нужно ${need}) — уберите лишних.` };
    return { cls: "wait", icon: "fa-solid fa-user-plus", text: `Нужно участников: ${need} (сейчас ${count}). Добавьте их сверху или выберите из списка.` };
  }
  if (game === "poker") {
    if (state.handDone) {
      const hw = players.find(p => p.uuid === state.handWinner);
      return { cls: "ready", icon: "fa-solid fa-dice", text: `${hw ? `Раздача за ${hw.name}` : "Ничья в раздаче"} — нажмите «Следующая раздача» (матч до 2 побед).` };
    }
    if (!state.rolled) return { cls: "ready", icon: "fa-solid fa-dice", text: "Укажите ставки и валюту, при желании включите «Матч до 2 побед» и нажмите «Бросить кости»." };
    if (state.pendingRaise) {
      const opp = players.find(p => p.uuid === state.pendingRaise.toUuid);
      const rCur = currencyInfo(state.pendingRaise.currency ?? curKey);
      return { cls: "ready", icon: "fa-solid fa-coins", text: `${state.pendingRaise.byName} повышает ставку на +${state.pendingRaise.amount} ${rCur.abbr} — ждём ответ ${opp?.name ?? "соперника"} (Уравнять или Пас).` };
    }
    const waiting = players.filter(p => !p.acted).map(p => p.name);
    if (!waiting.length) return { cls: "ready", icon: "fa-solid fa-eye", text: "Оба игрока готовы — нажмите «Вскрыться», чтобы определить победителя." };
    return { cls: "play", icon: "fa-solid fa-hand-pointer", text: `Можно повысить ставку, либо щёлкнуть по костям → «Перебросить» / «Оставить». Ждём: ${waiting.join(", ")}.` };
  }
  if (game === "fillet") {
    const speed = state.speed ?? 0;
    const dc = 12 + 3 * speed;
    const hitsAt = state.hitsAtSpeed ?? 0;
    if (!state.started) return { cls: "ready", icon: "fa-solid fa-hand", text: `Добавьте зрителей со ставками (по желанию) и нажмите «Удар ножом» (СЛ ${dc}).` };
    if (speed < 2) {
      if (!hitsAt) return { cls: "play", icon: "fa-solid fa-hand", text: `Темп ×${speed} (СЛ ${dc}): сделайте удачный удар, чтобы можно было ускориться дальше.` };
      return { cls: "play", icon: "fa-solid fa-gauge-high", text: `Удар прошёл! Нажмите «Ускорить» (до СЛ ${dc + 3}) или ударьте ещё раз на текущем темпе.` };
    }
    if (!hitsAt) return { cls: "play", icon: "fa-solid fa-fire", text: `Темп ×${speed} (СЛ ${dc}) — предел ставок удвоен! Нанесите удар на новом темпе, чтобы открыть «Закончить».` };
    return { cls: "ready", icon: "fa-solid fa-trophy", text: `Удар на ×${speed} прошёл — можно «Закончить» и забрать ставки, либо ускориться ещё (СЛ ${dc + 3}).` };
  }
  if (game === "knives") {
    if (!state.started) return { cls: "ready", icon: "fa-solid fa-bullseye", text: "Укажите ставки и навык (Клинки / Атлетика), затем нажмите «Начать метание»." };
    const curUuid = state.turnQueue?.[state.turnPos ?? 0];
    const cur = players.find(p => p.uuid === curUuid);
    const num = (cur?.throws?.length ?? 0) + 1;
    if (state.tiebreak) {
      return { cls: "play", icon: "fa-solid fa-bullseye", text: `Тай-брейк за победу! Бросает ${cur?.name ?? "игрок"}.` };
    }
    return { cls: "play", icon: "fa-solid fa-bullseye", text: `Бросок ${Math.min(3, num)} из 3: у линии ${cur?.name ?? "игрок"}${num === 3 ? " (можно объявить «Ва-банк ×2»!)" : ""}.` };
  }
  if (game === "armwrestle") {
    if (!state.started) return { cls: "ready", icon: "fa-solid fa-hand-fist", text: "Укажите ставки и поправки «±» (приёмы/допинг), затем нажмите «Раунд»." };
    return { cls: "play", icon: "fa-solid fa-hand-fist", text: "Жмите «Раунд»: победа за два выигранных раунда подряд или при истощении соперника." };
  }
  if (game === "drinking") {
    const dc = 10 + 2 * (state.round ?? 0);
    if (!state.started) return { cls: "ready", icon: "fa-solid fa-beer-mug-empty", text: `Укажите ставки и нажмите «Налить порцию» (Стойкость СЛ ${dc}).` };
    return { cls: "play", icon: "fa-solid fa-beer-mug-empty", text: `Порция ${(state.round ?? 0) + 1} (СЛ ${dc}): 1-й провал — опьянение, 2-й — тошнота и выбывание.` };
  }
  if (game === "hoard") {
    if (!state.started) return { cls: "ready", icon: "fa-solid fa-coins", text: `Каждый вносит по ${HOARD_STAKE} ${cur.abbr} в кучу. Нажмите «Раунд со змеёй».` };
    return { cls: "play", icon: "fa-solid fa-coins", text: `В куче осталось ${state.pile ?? 0} ${cur.abbr}. Перебейте Внимание змеи Ловкостью рук, иначе — Уклонение от укуса.` };
  }
  if (game === "gwent") {
    if (gwentMode === "table") {
      if (!state.started) return { cls: "ready", icon: "fa-solid fa-layer-group", text: "Выберите фракции и ставки, затем нажмите «Раздать карты» (по 7 карт из колоды из 12)." };
      if (state.pendingChoice) {
        const picker = players.find(p => p.uuid === state.pendingChoice.playerUuid);
        const what = state.pendingChoice.type === "decoy" ? "карту на поле для замены Чучелом"
          : state.pendingChoice.type === "horn" ? "ряд для Командирского рога"
          : "отряд из сброса для Медика";
        return { cls: "ready", icon: "fa-solid fa-hand-pointer", text: `${picker?.name ?? "Игрок"} выбирает ${what}.` };
      }
      const turnPlayer = players.find(p => p.uuid === state.turnUuid);
      return { cls: "play", icon: "fa-solid fa-layer-group", text: `Раунд ${state.round ?? 1} из 3 · ход ${turnPlayer?.name ?? "игрока"}: сыграйте карту из руки или нажмите «Пас».` };
    }
    if (!state.started) return { cls: "ready", icon: "fa-solid fa-layer-group", text: "Выберите навык (или оставьте «лучший») и бонус колоды в «±», затем нажмите «Раунд 1»." };
    return { cls: "play", icon: "fa-solid fa-layer-group", text: `Раунд ${Math.min(3, (state.round ?? 0) + 1)} из 3: побеждает первый с двумя выигранными раундами.` };
  }
  return null;
}

/** Базовый контекст места участника за столом (портрет, ставка, «±», ПЗ и Вын). */
export function buildSeat(p, { game, started, bank, locked, stake, brawlRing = false, tableCurrency = "crowns" }) {
  const X = resolveActor(p.uuid);
  const seatCur = game === "hoard" ? normalizeCurrency(tableCurrency) : normalizeCurrency(p.currency ?? tableCurrency);
  const cur = currencyInfo(seatCur);
  const walletBalance = X?.system?.money ? Number(X.system.money[seatCur] ?? 0) : null;
  const staVal = X?.system?.sta?.value ?? 0;
  const staMax = X?.system?.sta?.max ?? 0;
  const wound = X?.system?.derived?.woundThreshold ?? 0;
  let skillHint = "";
  if (X) {
    if (game === "armwrestle") skillHint = `Сила ${skillBase(X, "physique")}`;
    else if (game === "drinking") skillHint = `Стойкость ${skillBase(X, "endurance")}`;
    else if (game === "hoard") skillHint = `Ловк. рук ${skillBase(X, "sleight")} · Укл. ${skillBase(X, "dodge")}`;
    else if (game === "fillet") skillHint = `Лёгк. клинки ${skillBase(X, "smallBlades")}`;
    else if (game === "knives") skillHint = `Клинки ${skillBase(X, "smallBlades")} · Атл. ${skillBase(X, "athletics")}`;
    else if (game === "brawl") skillHint = `Борьба ${skillBase(X, "brawling")} · Укл. ${skillBase(X, "dodge")}`;
  }
  const status = [
    p.out ? "выбыл" : "",
    p.streak ? `подряд ${p.streak}` : "",
    p.carry ? `след. раунд +${p.carry}` : ""
  ].filter(Boolean).join(" · ");

  return {
    uuid: p.uuid, name: p.name, img: p.img, mod: p.mod ?? 0, bet: p.bet ?? 0, out: !!p.out,
    status, skillHint,
    currency: seatCur,
    currencyAbbr: cur.abbr,
    currencyLabel: cur.label,
    currencyOptions: currencyOptions(seatCur),
    walletBalance, hasWallet: walletBalance !== null,
    stake, started, bank: bank || brawlRing, hoard: game === "hoard",
    showMod: game !== "poker" && !(game === "brawl" && !brawlRing),
    canRemove: !locked,
    hp: X ? { value: X.system.hp?.value ?? 0, max: X.system.hp?.max ?? 0, pct: pct(X.system.hp?.value, X.system.hp?.max) } : null,
    sta: X ? { value: staVal, max: staMax, pct: pct(staVal, staMax), wound, woundPct: pct(wound, staMax), low: staVal <= wound } : null
  };
}
