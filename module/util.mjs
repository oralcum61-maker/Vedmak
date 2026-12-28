// Мелкие помощники, общие для всей системы.

export const SYSTEM_ID = "vedmak";

export const renderTemplate = (path, data) =>
  foundry.applications.handlebars.renderTemplate(path, data);

/**
 * Сравнение строк по-русски для сортировки. Один Intl.Collator на всю систему: `localeCompare(…, "ru")`
 * готовит правила языка заново на каждое сравнение и сортирует раз в восемь медленнее.
 */
const RU_COLLATOR = new Intl.Collator("ru");
export const compareRu = (a, b) => RU_COLLATOR.compare(a ?? "", b ?? "");

/**
 * Герои игроков: персонажи, которыми владеет хоть один игрок, по имени. Нужна экрану ведущего, доске заказов,
 * фракциям и мосту к карте — поэтому здесь, а не в gm-screen.mjs (оттуда замыкался цикл импорта через лавку).
 */
let partyActorsCache = null;
const dropPartyCache = () => { partyActorsCache = null; };
Hooks.on("createActor", a => { if (a?.type === "character") dropPartyCache(); });
Hooks.on("deleteActor", a => { if (a?.type === "character") dropPartyCache(); });
Hooks.on("updateActor", (a, ch) => {
  if (a?.type === "character" && ("name" in ch || "ownership" in ch || "type" in ch)) dropPartyCache();
});
Hooks.on("updateUser", (_u, ch) => { if ("role" in ch || "character" in ch) dropPartyCache(); });

export const partyActors = () => {
  if (!game?.ready || !game?.actors) return [];
  if (!partyActorsCache) {
    partyActorsCache = game.actors
      .filter(a => a.type === "character" && a.hasPlayerOwner)
      .sort((a, b) => compareRu(a.name, b.name));
  }
  return [...partyActorsCache];
};

/**
 * Настройка мира системы с запоминанием до её изменения (PLAN 4.54). `game.settings.get` разбирает и глубоко копирует
 * значение на каждый вызов, а настройки валют, школ, веса монет и региона читаются на каждого актёра при пересчёте
 * и на каждую перерисовку листа. Возвращённое значение общее — не менять его. Только для настроек scope: "world":
 * их изменение приходит хуком документа Setting на всех клиентах; клиентские настройки хранятся иначе.
 * @param {string} key — ключ без префикса системы
 * @param {*} [fallback] — до регистрации настроек (значение тогда не запоминается)
 */
const SETTING_CACHE = new Map();
export function worldSetting(key, fallback) {
  if (SETTING_CACHE.has(key)) return SETTING_CACHE.get(key);
  let value;
  try { value = game.settings.get(SYSTEM_ID, key); } catch { return fallback; }
  SETTING_CACHE.set(key, value);
  return value;
}
/** Забыть запомненное значение настройки (её onChange — vedmak.mjs, init). */
export const forgetSetting = key => SETTING_CACHE.delete(key);
const dropSetting = setting => {
  const key = setting?.key ?? "";
  if (key.startsWith(`${SYSTEM_ID}.`)) forgetSetting(key.slice(SYSTEM_ID.length + 1));
};
for (const hook of ["createSetting", "updateSetting", "deleteSetting"]) Hooks.on(hook, dropSetting);

/**
 * Запомнить результат, пока не изменился исходный объект: f(source) считается заново, только если source другой.
 * Пара к worldSetting — значение настройки остаётся тем же объектом, пока её не поменяют.
 */
export function memoBySource(f) {
  let lastSource, lastResult, filled = false;
  return source => {
    if (!filled || source !== lastSource) { lastResult = f(source); lastSource = source; filled = true; }
    return lastResult;
  };
}

/**
 * Разложить блоки по двум колонкам примерно равной высоты, не меняя порядка: первая колонка — начало
 * списка, вторая — конец. Заменяет CSS-колонки (`columns`): их браузер уравнивает, перекладывая всё
 * содержимое по нескольку раз, и вкладка навыков открывалась с фризом (PLAN 4.36).
 * @param {object[]} blocks
 * @param {(block: object) => number} weight — условная высота блока
 * @returns {object[][]} две колонки; вторая пустая, если блок один
 */
export function balanceColumns(blocks, weight) {
  const w = blocks.map(weight);
  const total = w.reduce((a, b) => a + b, 0);
  let best = blocks.length, bestMax = total, acc = 0;
  for (let k = 1; k < blocks.length; k++) {
    acc += w[k - 1];
    const max = Math.max(acc, total - acc);
    if (max < bestMax) { bestMax = max; best = k; }
  }
  return [blocks.slice(0, best), blocks.slice(best)];
}

/** Число со знаком: +3 / −2 / 0. format — запись модуля числа, например fmtNum с округлением: +1,5 / −0,25. */
export function signed(n, format = String) {
  n = Number(n) || 0;
  return n > 0 ? `+${format(n)}` : n < 0 ? `−${format(Math.abs(n))}` : "0";
}

/** Число по-русски, округлённое до digits знаков после запятой: 1234.56 → «1 234,6». Не число — «0». */
export function fmtNum(n, digits = 1) {
  const k = 10 ** digits;
  return (Math.round((Number(n) || 0) * k) / k).toLocaleString("ru-RU");
}

/**
 * Равномерное [0, 1) для бросков, которые система делает сама, без Roll (поселения, события, войско).
 * Берёт CONFIG.Dice.randomUniform — его подменяют автотесты, чтобы задать грани.
 */
export const diceRandom = () => (CONFIG.Dice.randomUniform ?? Math.random)();

/** Анимации интерфейса включены (класс vd-no-anim на body их выключает). */
export const motionOn = () => !document.body.classList.contains("vd-no-anim");

/** Идёт ли бой, в котором участвует актор. */
export function inCombat(actor) {
  return !!actor && game.combats.some(c => c.started && c.combatants.some(cb => cb.actor === actor));
}

/**
 * Срок в раундах, но временем: вне боя раунды отсчитывать некому (свой счётчик `flags.vedmak.timed` убывает
 * в начале хода), а время мира Foundry переводит в срок эффекта сама. Раунд — `CONFIG.time.roundTime` секунд.
 * `expiry: null` — явно: схема v14 для числового срока подставляет «turnStart», и такой эффект Foundry снимает
 * по времени мира только у актора вне боя (даже нестартовавшего), а у участника боя — лишь в начале его хода.
 * При null (`isExpiryEvent`: «срок определяется одной длительностью») эффект истекает на любом сдвиге времени.
 */
export function roundsAsTime(rounds) {
  return { value: Math.max(1, Math.round(rounds * (CONFIG.time.roundTime || 3))), units: "seconds", expiry: null };
}

/** Настройка системы без запоминания (клиентские и те, что читаются редко); до регистрации — запасное значение. */
export function setting(key, fallback) {
  try { return game.settings.get(SYSTEM_ID, key); } catch { return fallback; }
}

/** Текст для вставки в HTML. */
export const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
/** Чистка пользовательского HTML (описания из данных) перед выводом сырым: без скриптов и обработчиков событий. */
export const cleanHtml = s => (typeof foundry.utils.cleanHTML === "function" ? foundry.utils.cleanHTML(String(s ?? "")) : esc(s));

/**
 * Отказ с предупреждением: показать и вернуть null. Не «return ui.notifications.warn(…)» — то возвращает объект
 * уведомления, и вызывающий принимает отказ за успех (набор войск открывал «лист» уведомления и падал, 4.0.1).
 */
export function refuse(message) {
  ui.notifications.warn(message);
  return null;
}

/**
 * Одно нажатие — одно действие: пока действие key окна owner идёт, повторный вызов ничего не делает (вернёт null).
 * Двойной щелчок по «Неделя прошла» гнал две недели с одного состояния, по «Заложить», «Снарядить», решению события —
 * платил дважды, пока первое списание не дошло до документа.
 */
const BUSY = new WeakMap();
export async function once(owner, key, fn) {
  let keys = BUSY.get(owner);
  if (!keys) BUSY.set(owner, keys = new Set());
  if (keys.has(key)) return null;
  keys.add(key);
  try { return await fn(); } finally { keys.delete(key); }
}

/**
 * Последовательная очередь задач по ключу (например, по UUID актёра): параллельные вызовы по одному ключу
 * выполняются строго друг за другом, не создавая необработанных reject при ошибках внутри fn.
 */
export function serialByKey(map, key, fn) {
  const prev = map.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  map.set(key, tail);
  tail.then(() => { if (map.get(key) === tail) map.delete(key); });
  return run;
}

/** HTML → строка без тегов; описаний немного, а читаются они на каждую перерисовку — с запоминанием. */
const PLAIN_CACHE = new Map();
export function plainText(html) {
  const src = String(html ?? "");
  let out = PLAIN_CACHE.get(src);
  if (out === undefined) {
    out = src.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    if (PLAIN_CACHE.size > 1000) PLAIN_CACHE.clear();
    PLAIN_CACHE.set(src, out);
  }
  return out;
}

/** Название для сравнения: без регистра, ё = е, пробелы схлопнуты. */
export const normName = s => String(s ?? "").trim().toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ");

/** Склонение по числу: plural(3, "раунд", "раунда", "раундов"). */
export function plural(n, one, few, many) {
  const a = Math.abs(n) % 10, b = Math.abs(n) % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
}

/** Потратить одну штуку предмета: последняя — предмет удаляется. */
export function spendOne(item) {
  const q = item.system.quantity ?? 1;
  return q > 1 ? item.update({ "system.quantity": q - 1 }) : item.delete();
}

/**
 * Простая карточка в чат в общем стиле системы.
 * @param {Actor|null} actor
 * @param {string} title
 * @param {string} body — HTML
 * @param {object} [opts] — {subtitle, icon, cls, rolls, flags, messageMode}
 *   messageMode — режим чата; по умолчанию — режим того, кто бросает («в роли» и пустой — «всем»): без явного
 *   режима v14 отдаёт карточку всем, и тайный бросок (репутация, зависимость, отдых) уходил в общий чат
 */
/** Режим отправки карточки в чат: «в роли» (ic) и пустой приводятся к «всем» (public). */
export function defaultMessageMode(mode = null) {
  const chosen = mode ?? game.settings.get("core", "messageMode");
  return !chosen || chosen === "ic" ? "public" : chosen;
}

function maskedSpeaker(actor, speaker) {
  if (speaker) return speaker;
  const sp = ChatMessage.getSpeaker({ actor });
  const alias = String(actor?.getFlag?.(SYSTEM_ID, "hiddenName") || "").trim();
  if (alias) sp.alias = alias;
  return sp;
}

export function postCard(first, title, body, opts) {
  if (first && typeof first === "object" && !first.documentName && typeof title === "undefined") {
    if (first.template) {
      return renderTemplate(first.template, first.data).then(content => ChatMessage.create({
        speaker: maskedSpeaker(first.actor ?? null, first.speaker),
        content,
        rolls: first.rolls,
        flags: { vedmak: first.flags ?? {} }
      }, { messageMode: defaultMessageMode(first.messageMode) }));
    }
    if (first.card) {
      const c = first.card;
      const html = Array.isArray(c.lines) ? c.lines.map(l => `<p>${esc(l)}</p>`).join("") : String(c.body ?? "");
      return postSimpleCard(first.actor ?? null, c.title ?? "", html, {
        subtitle: c.subtitle ?? "", icon: c.icon ?? "", img: c.img ?? "",
        cls: c.cls ?? first.cls ?? "", buttons: c.buttons ?? first.buttons ?? "",
        rolls: first.rolls, flags: first.flags,
        messageMode: first.messageMode, speaker: first.speaker
      });
    }
  }
  return postSimpleCard(first, title, body, opts);
}

export function postSimpleCard(actor, title, body, { subtitle = "", icon = "", img = "", cls = "", buttons = "", rolls, flags, messageMode, speaker } = {}) {
  const alias = String(actor?.getFlag?.(SYSTEM_ID, "hiddenName") || "").trim();
  const real = actor?.name || "";
  const safeTitle = alias && real && String(title).includes(real) ? String(title).split(real).join(alias) : title;
  const safeSub = alias && real && String(subtitle).includes(real) ? String(subtitle).split(real).join(alias) : subtitle;
  const glyph = img
    ? `<img class="card-img" src="${esc(img)}" alt="">`
    : (icon ? `<span class="card-glyph"><i class="${esc(icon)}"></i></span>` : "");
  const btnBlock = buttons ? `<div class="card-buttons">${buttons}</div>` : "";
  const content = `<div class="vedmak-card ${cls}"><header class="card-head">`
    + glyph
    + `<div class="card-ident"><span class="card-name">${esc(safeTitle)}</span>`
    + `${safeSub ? `<span class="card-sub">${esc(safeSub)}</span>` : ""}</div></header>`
    + `<div class="card-body">${body}</div>${btnBlock}</div>`;
  return ChatMessage.create({ speaker: maskedSpeaker(actor, speaker), content, rolls, flags }, { messageMode: defaultMessageMode(messageMode) });
}

/**
 * Разметка кольца медальона карточки чата (см. хелпер vedmakRing). dice — число, массив граней d10 или ничего.
 * plain — без крита и провала (инициатива): десятка и единица светятся, как прочие грани.
 */
export function ringHtml(dice, { plain = false } = {}) {
  const arr = Array.isArray(dice) ? dice : (typeof dice === "number" || typeof dice === "string") ? [dice] : [];
  const lit = {};
  arr.forEach((raw, i) => {
    const v = Number(raw);
    if (!(v >= 1 && v <= 10) || lit[v]) return;
    lit[v] = plain ? " on" : v === 10 ? " on hot" : v === 1 && i === 0 ? " on low" : " on";
  });
  const notches = Array.from({ length: 10 }, (_, k) => `<i class="n${k}${lit[k || 10] ?? ""}"></i>`).join("");
  return `<span class="vd-ring" aria-hidden="true">${notches}</span>`;
}
/**
 * Урон для показа (PLAN 4.273): числа формулы складываются — «2d6+2 + 2» → «2d6+4». Бросается прежняя формула;
 * что-то кроме костей и чисел (floor, @…) — показывается как есть.
 */
export function tidyDamage(formula) {
  const f = String(formula ?? "").replace(/\s+/g, "");
  if (!/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/i.test(f)) return formula;
  const terms = f.match(/[+-]?(\d*d\d+|\d+)/gi) ?? [];
  let flat = 0; const dice = [];
  for (const t of terms) /d/i.test(t) ? dice.push(t) : (flat += Number(t));
  if (!dice.length) return String(flat);
  let out = dice.map((t, i) => (i === 0 ? t.replace(/^\+/, "") : t)).join("");
  if (flat) out += (flat > 0 ? "+" : "−") + Math.abs(flat);
  return out;
}
