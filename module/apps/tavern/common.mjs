// Общие правила, константы и вспомогательные функции для игр в таверне (вынесено из tavern-app.mjs).

import { SKILLS } from "../../config/skills.mjs";
import { STATS } from "../../config/stats.mjs";
import { performCheck, rollD10 } from "../../dice/check.mjs";
import { resolveActor } from "../../core/sockets.mjs";
import { statusRollMods } from "../../combat/statuses.mjs";

export const TAVERN_GAMES = {
  armwrestle: { short: "Руки", label: "Борьба на руках", min: 2, max: 2, icon: "fa-solid fa-hand-fist",
    hint: "Встречные проверки Силы; победа — два выигранных раунда подряд. Каждый раунд оба теряют 5 Вын; кто опустился до порога ранения — проиграл." },
  poker: { short: "Покер", label: "Покер на костях", min: 2, max: 2, icon: "fa-solid fa-dice",
    hint: "Оба бросают пять d6, затем один раз перебрасывают выбранные кости (щёлкните по ним) или оставляют руку, и вскрываются." },
  drinking: { short: "Выпивка", label: "Соревнование по выпивке", min: 2, max: 8, icon: "fa-solid fa-beer-mug-empty",
    hint: "Стойкость СЛ 10, с каждой порцией СЛ +2. Первый провал — опьянение, второй — тошнота и выбывание." },
  hoard: { short: "Клад", label: "Драконий клад", min: 2, max: 4, icon: "fa-solid fa-coins",
    hint: "Каждый кладёт 10 кр. в кучу. Змея бросает Внимание (12 + d10); перебил Ловкостью рук — 5 кр. из кучи, нет — Уклонение против укуса (10 + d10), иначе яд." },
  fillet: { short: "Филе", label: "Филе из пяти пальцев", min: 1, max: 1, icon: "fa-solid fa-hand",
    hint: "Владение лёгкими клинками СЛ 12; после удачного удара можно ускориться (СЛ +3). После двух ускорений предел ставок удваивается, и после удара на новом темпе можно закончить." },
  gwent: { short: "Гвинт", label: "Гвинт", min: 2, max: 2, icon: "fa-solid fa-layer-group",
    hint: "До трёх раундов, побеждает выигравший два. В начале раунда d10 по таблице, поправка — к Азартным играм или Тактике. Колода даёт ±." },
  brawl: { short: "Драка", label: "Кулачный бой", min: 0, max: 0, icon: "fa-solid fa-hand-back-fist",
    hint: "Обычный бой системы: по пояс, без доспехов, кастетов и спрятанного оружия. Побеждает оставшийся в сознании или тот, кому сдались." },
  inn: { short: "Корчма", label: "Заведение («Покидая Дорогу»)", min: 0, max: 0, icon: "fa-solid fa-signs-post",
    hint: "Конструктор таверны, постоялого двора, клуба, ночлежки или борделя: комнаты, услуги по СЛ, вывеска, причуда и гость." }
};

/** Игры с банком: филе ставят зрители (предел — проверка Азартных игр), кулачный бой — обычный бой. */
export const BANK_GAMES = ["armwrestle", "poker", "drinking", "hoard", "gwent"];
export const HOARD_STAKE = 10;
export const TAVERN_STATUSES = new Set(["intoxicated", "nauseated", "poisoned"]);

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
export function turnLabel(game, state) {
  return {
    armwrestle: "Раунд", drinking: "Налить порцию", hoard: "Раунд со змеёй", fillet: "Удар ножом",
    gwent: `Раунд ${Math.min(3, (state.round ?? 0) + 1)}`, poker: "Бросить кости"
  }[game] ?? "";
}

/** Справочная строка «что делать сейчас» для ясного понимания фазы игры. */
export function phaseInfo({ game, cfg, state, players, spectators, ready }) {
  const count = players.length;
  if (game === "inn") return null;
  if (game === "brawl") {
    if (count < 2) return { cls: "wait", icon: "fa-solid fa-user-plus", text: `Посадите хотя бы 2 бойцов (сейчас ${count}), затем нажмите «Начать бой».` };
    return { cls: "ready", icon: "fa-solid fa-hand-back-fist", text: `Бойцов готово: ${count} — нажмите «Начать бой», чтобы перенести их в трекер инициативы.` };
  }
  if (state.done) {
    if (game === "hoard") {
      const best = Math.max(0, ...players.map(p => p.coins ?? 0));
      const champs = players.filter(p => (p.coins ?? 0) === best).map(p => p.name).join(", ");
      return { cls: "win", icon: "fa-solid fa-trophy", text: `Партия окончена: больше всех унёс ${champs} (${best} кр.) · нажмите «Заново» для новой партии.` };
    }
    if (game === "fillet") {
      const [p] = players;
      const sum = spectators.reduce((n, s) => n + (s.bet || 0), 0);
      if (state.won) {
        return { cls: "win", icon: "fa-solid fa-trophy", text: `${p?.name ?? "Игрок"} закончил без промаха${sum ? ` (+${sum} кр. от зрителей)` : ""} · нажмите «Заново».` };
      }
      return { cls: "draw", icon: "fa-solid fa-droplet", text: `${p?.name ?? "Игрок"} порезался${sum ? ` (−${sum} кр. зрителям)` : ""} · нажмите «Заново».` };
    }
    const winner = players.find(p => p.uuid === state.winner);
    if (winner) {
      return { cls: "win", icon: "fa-solid fa-trophy", text: `Победа: ${winner.name}${state.pot ? ` (банк ${state.pot} кр.)` : ""} · нажмите «Заново» для новой партии.` };
    }
    return { cls: "draw", icon: "fa-solid fa-scale-balanced", text: `Ничья${state.pot ? " — ставки возвращены" : ""} · нажмите «Заново» для новой партии.` };
  }
  if (!ready) {
    const need = cfg.min === cfg.max ? `${cfg.min}` : `${cfg.min}–${cfg.max}`;
    if (cfg.max && count > cfg.max) return { cls: "wait", icon: "fa-solid fa-triangle-exclamation", text: `Слишком много участников (${count}, нужно ${need}) — уберите лишних.` };
    return { cls: "wait", icon: "fa-solid fa-user-plus", text: `Нужно участников: ${need} (сейчас ${count}). Добавьте их сверху или выберите из списка.` };
  }
  if (game === "poker") {
    if (!state.rolled) return { cls: "ready", icon: "fa-solid fa-dice", text: "Укажите ставки (по желанию) и нажмите «Бросить кости»." };
    const waiting = players.filter(p => !p.acted).map(p => p.name);
    if (!waiting.length) return { cls: "ready", icon: "fa-solid fa-eye", text: "Оба игрока готовы — нажмите «Вскрыться», чтобы определить победителя." };
    return { cls: "play", icon: "fa-solid fa-hand-pointer", text: `Щёлкните по костям для переброса → «Перебросить» или «Оставить». Ждём: ${waiting.join(", ")}.` };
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
    if (!state.started) return { cls: "ready", icon: "fa-solid fa-coins", text: `Каждый вносит по ${HOARD_STAKE} кр. в кучу. Нажмите «Раунд со змеёй».` };
    return { cls: "play", icon: "fa-solid fa-coins", text: `В куче осталось ${state.pile ?? 0} кр. Перебейте Внимание змеи Ловкостью рук, иначе — Уклонение от укуса.` };
  }
  if (game === "gwent") {
    if (!state.started) return { cls: "ready", icon: "fa-solid fa-layer-group", text: "Выберите навык (или оставьте «лучший») и бонус колоды в «±», затем нажмите «Раунд 1»." };
    return { cls: "play", icon: "fa-solid fa-layer-group", text: `Раунд ${Math.min(3, (state.round ?? 0) + 1)} из 3: побеждает первый с двумя выигранными раундами.` };
  }
  return null;
}

/** Базовый контекст места участника за столом (портрет, ставка, «±», ПЗ и Вын). */
export function buildSeat(p, { game, started, bank, locked, stake }) {
  const X = resolveActor(p.uuid);
  const crowns = X?.system?.money ? (X.system.money.crowns ?? 0) : null;
  const staVal = X?.system?.sta?.value ?? 0;
  const staMax = X?.system?.sta?.max ?? 0;
  const wound = X?.system?.derived?.woundThreshold ?? 0;
  let skillHint = "";
  if (X) {
    if (game === "armwrestle") skillHint = `Сила ${skillBase(X, "physique")}`;
    else if (game === "drinking") skillHint = `Стойкость ${skillBase(X, "endurance")}`;
    else if (game === "hoard") skillHint = `Ловк. рук ${skillBase(X, "sleight")} · Укл. ${skillBase(X, "dodge")}`;
    else if (game === "fillet") skillHint = `Лёгк. клинки ${skillBase(X, "smallBlades")}`;
  }
  const status = [
    p.out ? "выбыл" : "",
    p.streak ? `подряд ${p.streak}` : "",
    p.carry ? `след. раунд +${p.carry}` : ""
  ].filter(Boolean).join(" · ");

  return {
    uuid: p.uuid, name: p.name, img: p.img, mod: p.mod ?? 0, bet: p.bet ?? 0, out: !!p.out,
    status, skillHint,
    crowns, hasWallet: crowns !== null,
    stake, started, bank, hoard: game === "hoard",
    showMod: game !== "poker" && game !== "brawl",
    canRemove: !locked,
    hp: X ? { value: X.system.hp?.value ?? 0, max: X.system.hp?.max ?? 0, pct: pct(X.system.hp?.value, X.system.hp?.max) } : null,
    sta: X ? { value: staVal, max: staMax, pct: pct(staVal, staMax), wound, woundPct: pct(wound, staMax), low: staVal <= wound } : null
  };
}
