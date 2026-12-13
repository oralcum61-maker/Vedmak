// Система «Трофей на седле / поясе» (PLAN 4.368):
// 10 ведьмачьих архетипов трофеев чудовищ + универсальный «Охотничий трофей»,
// отслеживание свежести по мировому времени, бальзамирование и пассивные бонусы к навыкам и наградам.

import { SYSTEM_ID, compareRu, esc, normName, plural, refuse, spendOne, postCard } from "../util.mjs";
import { isAway } from "../config/containers.mjs";
import { playSound } from "../fx/sounds.mjs";

const { DialogV2 } = foundry.applications.api;
const DAY_SECONDS = 86400;
const PRESERVE_COST_CROWNS = 15;

/** Виды пассивных бонусов от закреплённого трофея. */
export const TROPHY_BONUS_KINDS = {
  skill:    { key: "skill",    label: "Бонус к навыку",              icon: "fa-solid fa-medal" },
  fear:     { key: "fear",     label: "Стойкость перед страхом",     icon: "fa-solid fa-shield-heart" },
  tracking: { key: "tracking", label: "Чутьё и выслеживание",        icon: "fa-solid fa-paw" },
  lore:     { key: "lore",     label: "Знание чудовищ и магии",      icon: "fa-solid fa-book-skull" },
  reward:   { key: "reward",   label: "Торг и надбавка к наградам",  icon: "fa-solid fa-coins" }
};

/**
 * Каталог архетипов трофеев (10 типов чудовищ Континента + универсальный «Охотничий трофей»).
 * Все значки — проверенные файлы ядра Foundry (`icons/commodities/...`).
 */
export const TROPHY_CATALOG = {
  griffin: {
    key: "griffin",
    label: "Трофей грифона",
    categoryLabel: "Гибрид",
    monsterClass: "hybrid",
    icon: "icons/commodities/bones/skull-bird-brown.webp",
    freshDays: 5,
    keywords: ["грифон", "архигрифон", "мантикор", "гарпи", "эрини", "сирен", "гибрид", "сальма"],
    bonus: {
      kind: "skill",
      skills: ["intimidation"],
      value: 1,
      rewardPct: 10,
      label: "+1 Запугивание · +10% к торгу и наградам"
    },
    flavor: "Отрубленная голова крылатого хищника внушает трепет кметам и доказывает мастерство охотника."
  },
  wyvern: {
    key: "wyvern",
    label: "Трофей драконида",
    categoryLabel: "Драконид",
    monsterClass: "draconid",
    icon: "icons/commodities/bones/skull-lizard-brown.webp",
    freshDays: 5,
    keywords: ["виверн", "василиск", "куролиск", "вилохвост", "драконид", "ослизг", "дракон", "кокатрикс"],
    bonus: {
      kind: "fear",
      skills: ["courage", "intimidation"],
      value: 1,
      rewardPct: 10,
      label: "+1 Храбрость и Запугивание · +10% к наградам"
    },
    flavor: "Чешуйчатый гребень драконида — редкое доказательство отваги, за которое платят звонкой монетой."
  },
  leshen: {
    key: "leshen",
    label: "Рога лешего",
    categoryLabel: "Хозяин чащи",
    monsterClass: "relict",
    icon: "icons/commodities/bones/horn-antler-brown-red.webp",
    freshDays: 7,
    keywords: ["леш", "лесовик", "древний леш", "дух леса"],
    bonus: {
      kind: "tracking",
      skills: ["wilderness"],
      value: 1,
      rewardPct: 0,
      label: "+1 Выживание в дикой природе (выслеживание)"
    },
    flavor: "Ветвистый череп владыки чащи отгоняет лесное зверьё и помогает читать звериные тропы."
  },
  fiend: {
    key: "fiend",
    label: "Череп беса / гиганта",
    categoryLabel: "Рогатый зверь / Огроид",
    monsterClass: "ogroid",
    icon: "icons/commodities/bones/skull-cattle-brown.webp",
    freshDays: 6,
    keywords: ["бес", "черт", "шарлей", "циклоп", "огроид", "тролл", "великан", "накер", "ледяной великан"],
    bonus: {
      kind: "fear",
      skills: ["courage"],
      value: 1,
      rewardPct: 0,
      label: "+1 Храбрость (стойкость перед страхом)"
    },
    flavor: "Поверженный великан за спиной закаляет дух и не даёт дрогнуть перед новой тварью."
  },
  necrophage: {
    key: "necrophage",
    label: "Трофей трупоеда",
    categoryLabel: "Трупоед",
    monsterClass: "necrophage",
    icon: "icons/commodities/bones/skull-deformed-white.webp",
    freshDays: 3,
    keywords: ["утопц", "утопец", "гул", "альгул", "кладбищ", "водн", "гнилец", "туманник", "трупоед", "баб", "пожирател", "трупожор"],
    bonus: {
      kind: "lore",
      skills: ["monsterLore"],
      value: 1,
      rewardPct: 0,
      label: "+1 Монстрология (повадки падальщиков)"
    },
    flavor: "Зловонный, но бесспорный знак: кметы и солтысы сразу видят, что погост и берег очищены."
  },
  vampire: {
    key: "vampire",
    label: "Клыки вампира",
    categoryLabel: "Вампир",
    monsterClass: "vampire",
    icon: "icons/commodities/bones/skull-bat-grey.webp",
    freshDays: 5,
    keywords: ["вампир", "брукс", "альп", "экимм", "катакан", "фледер", "гаркаин", "высший вампир", "носферат"],
    bonus: {
      kind: "tracking",
      skills: ["awareness"],
      value: 1,
      rewardPct: 10,
      label: "+1 Внимание · +10% к наградам"
    },
    flavor: "Знак победы над ночным кровопийцей обостряет бдительность и заставляет сторониться даже стражу."
  },
  specter: {
    key: "specter",
    label: "Отголосок призрака",
    categoryLabel: "Дух",
    monsterClass: "specter",
    icon: "icons/commodities/bones/skull-hollow-worn-blue.webp",
    freshDays: 7,
    keywords: ["призрак", "полуденниц", "полуночниц", "моров", "кающаяся", "баргест", "дух", "привиден", "фантом", "хим"],
    bonus: {
      kind: "fear",
      skills: ["awareness", "courage"],
      value: 1,
      rewardPct: 0,
      label: "+1 Внимание и Храбрость"
    },
    flavor: "Перевязанный серебряной нитью амулет из останков призрака холодеет, чуя потустороннее."
  },
  insectoid: {
    key: "insectoid",
    label: "Жвала инсектоида",
    categoryLabel: "Инсектоид",
    monsterClass: "insectoid",
    icon: "icons/commodities/biological/mouth-pincer-brown.webp",
    freshDays: 6,
    keywords: ["инсектоид", "эндриаг", "главоглаз", "кикимор", "арахноморф", "паук", "сколопендроморф", "трутень"],
    bonus: {
      kind: "skill",
      skills: ["endurance"],
      value: 1,
      rewardPct: 0,
      label: "+1 Стойкость (выносливость в походе)"
    },
    flavor: "Хитиновый трофей долго не портится в дороге и выдаёт бывалого истребителя гнёзд."
  },
  relict: {
    key: "relict",
    label: "Реликвия чудовища",
    categoryLabel: "Реликт / Проклятый",
    monsterClass: "relict",
    icon: "icons/commodities/bones/skull-tusked-grey.webp",
    freshDays: 6,
    keywords: ["реликт", "волколак", "оборотен", "стрыг", "сильван", "голем", "элементал", "гаргул", "проклят", "допплер", "игоша", "домовой"],
    bonus: {
      kind: "lore",
      skills: ["resistMagic"],
      value: 1,
      rewardPct: 0,
      label: "+1 Сопротивление магии"
    },
    flavor: "Остаточный след древних чар в кости твари притупляет чужую ворожбу и порчу."
  },
  beast: {
    key: "beast",
    label: "Трофей зверя",
    categoryLabel: "Зверь",
    monsterClass: "beast",
    icon: "icons/commodities/bones/skull-canine-beige.webp",
    freshDays: 5,
    keywords: ["волк", "медвед", "вепр", "кабан", "пантер", "рыс", "звер", "лось", "олен", "волкодлак"],
    bonus: {
      kind: "tracking",
      skills: ["wilderness"],
      value: 1,
      rewardPct: 0,
      label: "+1 Выживание в дикой природе"
    },
    flavor: "Крупные клыки или голова хищного зверя — знак опытного следопыта и егеря."
  },
  hunter: {
    key: "hunter",
    label: "Охотничий трофей",
    categoryLabel: "Добыча охотника",
    monsterClass: "",
    icon: "icons/commodities/bones/horn-antler-tan.webp",
    freshDays: 5,
    keywords: ["охотничий трофей", "трофей"],
    bonus: {
      kind: "reward",
      skills: ["business"],
      value: 1,
      rewardPct: 10,
      label: "+1 Торговля · +10% к наградам и продаже трофеев"
    },
    flavor: "Рога, клыки или лапа знатной добычи — веский довод поднять цену при торге."
  }
};

const CLASS_TO_TROPHY = {
  hybrid: "griffin",
  draconid: "wyvern",
  necrophage: "necrophage",
  vampire: "vampire",
  specter: "specter",
  insectoid: "insectoid",
  relict: "relict",
  cursed: "relict",
  elementa: "relict",
  ogroid: "fiend",
  beast: "beast"
};

const CLASSIFY_ORDER = [
  "griffin", "wyvern", "leshen", "fiend", "necrophage",
  "vampire", "specter", "insectoid", "relict", "beast", "hunter"
];

const TROPHY_PREFIX_WORDS = [
  "трофей", "голова ", "череп ", "рога ", "жвала ", "клыки ", "отголосок ", "лапа ", "шкура альфа"
];

const PRESERVE_REAGENT_WORDS = [
  "спирт", "соль", "сало", "жир", "уксус", "эфир", "альбедо", "бальзам",
  "масло", "алкогест", "краснолюдск", "настойк", "смола", "воск", "селитра"
];

function readTrophyFlag(item) {
  return item?.getFlag?.(SYSTEM_ID, "trophy") ?? item?.flags?.[SYSTEM_ID]?.trophy ?? null;
}

function itemQty(item) {
  const q = item?.system?.quantity;
  return q === undefined || q === null ? 1 : (Number.isFinite(Number(q)) ? Number(q) : 1);
}

/** Является ли предмет трофеем, который можно закрепить на седле или поясе. */
export function isTrophyItem(item) {
  if (!item || typeof item !== "object") return false;
  if (itemQty(item) <= 0) return false;
  if (readTrophyFlag(item)) return true;
  if (item.flags?.[SYSTEM_ID]?.monsterLoot) return true;
  if (!["gear", "component"].includes(item.type)) return false;
  const nm = normName(item.name);
  if (!nm) return false;
  if (nm === "охотничий трофей" || nm.includes("трофей")) return true;
  if (item.system?.category === "trophy") return true;
  if (TROPHY_PREFIX_WORDS.some(w => nm.startsWith(w) || nm.includes(` ${w}`))) {
    // «Голова …», «Череп …», «Рога …» — проверяем, что речь о звере/чудовище или трофейном предмете
    for (const key of CLASSIFY_ORDER) {
      if (key === "hunter") continue;
      if (TROPHY_CATALOG[key].keywords.some(kw => nm.includes(kw))) return true;
    }
  }
  return false;
}

/** Определить архетип трофея по флагу, классу чудовища или названию предмета. */
export function classifyTrophyItem(item) {
  const flag = readTrophyFlag(item);
  if (flag?.kind && TROPHY_CATALOG[flag.kind]) return TROPHY_CATALOG[flag.kind];

  const ml = item?.flags?.[SYSTEM_ID]?.monsterLoot;
  const mlClass = String(ml?.monsterClass ?? flag?.monsterClass ?? "").trim();
  const hay = normName(`${item?.name ?? ""} ${flag?.monsterName ?? ""} ${ml?.monsterName ?? ""} ${item?.system?.effect ?? ""}`);

  // Сначала более точные ключевые слова (например, «леший» важнее общего класса «relict»)
  for (const key of CLASSIFY_ORDER) {
    if (key === "hunter") continue;
    if (TROPHY_CATALOG[key].keywords.some(kw => hay.includes(kw))) {
      return TROPHY_CATALOG[key];
    }
  }
  if (mlClass && CLASS_TO_TROPHY[mlClass]) {
    return TROPHY_CATALOG[CLASS_TO_TROPHY[mlClass]];
  }
  return TROPHY_CATALOG.hunter;
}

/**
 * Рассчитать состояние свежести трофея по мировому времени (`game.time.worldTime`).
 * Забальзамированный трофей (`preserved: true`) никогда не портится.
 */
export function trophyFreshness(item, nowSec = game.time?.worldTime ?? 0) {
  const flag = readTrophyFlag(item) ?? {};
  const meta = classifyTrophyItem(item);
  const freshDays = Math.max(1, Math.round(Number(flag.freshDays) || meta.freshDays || 5));

  if (flag.preserved) {
    return {
      status: "preserved",
      daysLeft: null,
      freshDays,
      label: "Забальзамирован",
      tone: "gold",
      expired: false
    };
  }

  const takenAt = Number(flag.takenAt);
  if (flag.takenAt === undefined || flag.takenAt === null || !Number.isFinite(takenAt)) {
    return {
      status: "fresh",
      daysLeft: freshDays,
      freshDays,
      label: `Свежий (${freshDays} ${plural(freshDays, "день", "дня", "дней")})`,
      tone: "ok",
      expired: false
    };
  }

  const elapsedDays = Math.max(0, (Number(nowSec) - takenAt) / DAY_SECONDS);
  const remaining = freshDays - elapsedDays;

  if (remaining <= 0) {
    return {
      status: "spoiled",
      daysLeft: 0,
      freshDays,
      label: "Испортился (бонус потерян)",
      tone: "bad",
      expired: true
    };
  }
  if (remaining <= 1) {
    return {
      status: "fading",
      daysLeft: 1,
      freshDays,
      label: "На исходе (< 1 дня)",
      tone: "warn",
      expired: false
    };
  }
  const dLeft = Math.ceil(remaining);
  return {
    status: "fresh",
    daysLeft: dLeft,
    freshDays,
    label: `Свежий (${dLeft} ${plural(dLeft, "день", "дня", "дней")})`,
    tone: "ok",
    expired: false
  };
}

/** Текущий активный (закреплённый на седле/поясе) трофей персонажа и его расчётный бонус. */
export function activeTrophyFor(actor) {
  if (!actor?.items) return null;
  const item = actor.items.find(i =>
    readTrophyFlag(i)?.active === true
    && itemQty(i) > 0
    && !isAway(i, actor)
  );
  if (!item) return null;
  const meta = classifyTrophyItem(item);
  const freshness = trophyFreshness(item);
  const activeBonus = freshness.expired ? null : meta.bonus;
  return {
    item,
    id: item.id,
    name: item.name,
    img: item.img || meta.icon,
    meta,
    freshness,
    activeBonus,
    rewardPct: activeBonus?.rewardPct ? Number(activeBonus.rewardPct) : 0
  };
}

/**
 * Закрепить выбранный трофей на седле / поясе персонажа.
 * Снимает предыдущий активный трофей, достаёт предмет из контейнера/хранения,
 * фиксирует `takenAt` (если ещё не задан) и архетип `kind`.
 */
export async function equipTrophy(actor, itemId) {
  if (!actor || (!actor.isOwner && !game.user?.isGM)) {
    return refuse("Закреплять трофей может владелец персонажа или ведущий.");
  }
  const item = actor.items.get(itemId);
  if (!item) return refuse("Трофей не найден в инвентаре персонажа.");
  if (!isTrophyItem(item)) return refuse(`«${item.name}» нельзя закрепить как трофей.`);

  const meta = classifyTrophyItem(item);
  const curFlag = readTrophyFlag(item) ?? {};
  const nowSec = game.time?.worldTime ?? 0;

  const updates = [];
  for (const other of actor.items) {
    if (other.id !== item.id && readTrophyFlag(other)?.active) {
      updates.push({ _id: other.id, [`flags.${SYSTEM_ID}.trophy.active`]: false });
    }
  }

  const nextFlag = {
    ...curFlag,
    active: true,
    kind: curFlag.kind && TROPHY_CATALOG[curFlag.kind] ? curFlag.kind : meta.key,
    freshDays: Math.max(1, Math.round(Number(curFlag.freshDays) || meta.freshDays || 5)),
    takenAt: (curFlag.takenAt !== undefined && curFlag.takenAt !== null && Number.isFinite(Number(curFlag.takenAt)))
      ? Number(curFlag.takenAt)
      : nowSec,
    preserved: Boolean(curFlag.preserved)
  };

  const patch = {
    _id: item.id,
    [`flags.${SYSTEM_ID}.trophy`]: nextFlag
  };
  if (item.system?.inside) patch["system.inside"] = "";
  if (item.system?.stored) patch["system.stored"] = false;
  updates.push(patch);

  await actor.updateEmbeddedDocuments("Item", updates);
  playSound("equip-armor");

  const active = activeTrophyFor(actor);
  if (active?.freshness?.expired) {
    ui.notifications.warn(`«${item.name}» закреплён, но трофей уже испортился — забальзамируйте его, чтобы вернуть бонус.`);
  } else {
    ui.notifications.info(`«${item.name}» закреплён на седле/поясе (${meta.bonus.label}).`);
  }
  return active;
}

/** Снять активный трофей с седла / пояса (остаётся в инвентаре). */
export async function unequipTrophy(actor) {
  if (!actor || (!actor.isOwner && !game.user?.isGM)) {
    return refuse("Снимать трофей может владелец персонажа или ведущий.");
  }
  const updates = actor.items
    .filter(i => readTrophyFlag(i)?.active)
    .map(i => ({ _id: i.id, [`flags.${SYSTEM_ID}.trophy.active`]: false }));
  if (!updates.length) return false;
  await actor.updateEmbeddedDocuments("Item", updates);
  playSound("ui-click");
  ui.notifications.info("Трофей снят с седла / пояса.");
  return true;
}

function findPreservationReagents(actor) {
  return (actor?.items ?? []).filter(i => {
    if (!["component", "alchemical", "gear"].includes(i.type)) return false;
    if ((Number(i.system?.quantity) || 0) <= 0 || isAway(i, actor)) return false;
    if (isTrophyItem(i)) return false;
    const nm = normName(i.name);
    return PRESERVE_REAGENT_WORDS.some(w => nm.includes(w));
  });
}

/**
 * Забальзамировать / выделать трофей, чтобы он никогда не портился (`preserved: true`).
 * Варианты: 15 крон (у таксидермиста/травника) ИЛИ 1 ед. алхимической основы/соли/жира из сумки (или бесплатно для ГМ).
 */
export async function preserveTrophy(actor, itemId, { skipDialog = false, method = null, reagentId = "" } = {}) {
  if (!actor || (!actor.isOwner && !game.user?.isGM)) {
    return refuse("Бальзамировать трофей может владелец персонажа или ведущий.");
  }
  const item = actor.items.get(itemId);
  if (!item) return refuse("Трофей не найден в инвентаре.");
  const curFlag = readTrophyFlag(item) ?? {};
  if (curFlag.preserved) {
    ui.notifications.info(`«${item.name}» уже забальзамирован и не испортится.`);
    return true;
  }

  const reagents = findPreservationReagents(actor);
  const storageMod = await import("../character/storage.mjs").catch(() => null);
  const payPlan = storageMod?.planSpendWithConversion
    ? storageMod.planSpendWithConversion(actor, PRESERVE_COST_CROWNS)
    : { ok: (Number(actor.system?.money?.crowns) || 0) >= PRESERVE_COST_CROWNS, note: "" };

  let choice = method ? { mode: method, reagentId } : null;
  if (!skipDialog && !choice) {
    const reagentOpts = reagents.length
      ? reagents.map(r => `<option value="${esc(r.id)}">${esc(r.name)} (×${r.system?.quantity ?? 1})</option>`).join("")
      : `<option value="">— нет подходящих реагентов (спирт, соль, сало, воск) —</option>`;

    const buttons = [
      {
        action: "crowns",
        label: `За ${PRESERVE_COST_CROWNS} кр.`,
        icon: "fa-solid fa-coins",
        default: payPlan.ok,
        disabled: !payPlan.ok,
        callback: () => ({ mode: "crowns" })
      },
      {
        action: "reagent",
        label: "Реагентом (×1)",
        icon: "fa-solid fa-flask",
        default: !payPlan.ok && reagents.length > 0,
        disabled: !reagents.length,
        callback: (_ev, btn) => ({ mode: "reagent", reagentId: String(btn.form?.elements?.reagentId?.value ?? "") })
      }
    ];
    if (game.user?.isGM) {
      buttons.push({
        action: "free",
        label: "Бесплатно (ГМ)",
        icon: "fa-solid fa-wand-magic-sparkles",
        callback: () => ({ mode: "free" })
      });
    }
    buttons.push({ action: "cancel", label: "Отмена" });

    choice = await DialogV2.wait({
      window: { title: `Бальзамировать: ${item.name}`, icon: "fa-solid fa-flask-vial" },
      classes: ["vedmak", "vedmak-dialog"],
      position: { width: 460 },
      content: `<div class="vedmak-roll-dialog">
        <p>Обработка солью, спиртом и воском навсегда сохранит <b>«${esc(item.name)}»</b> — трофей не испортится и сохранит свой пассивный бонус в любом походе.</p>
        <div class="form-group">
          <label>Использовать реагент из сумки</label>
          <select name="reagentId"${reagents.length ? "" : " disabled"}>${reagentOpts}</select>
        </div>
        <p class="hint">Стоимость у травника или кожевника — ${PRESERVE_COST_CROWNS} кр.${payPlan.ok ? "" : " (в кошельке не хватает монет)"}.</p>
      </div>`,
      buttons,
      rejectClose: false
    });
  }

  if (!choice || choice === "cancel") return null;

  let costNote = "";
  if (choice.mode === "crowns") {
    if (storageMod?.spendWithConversion) {
      const res = await storageMod.spendWithConversion(actor, PRESERVE_COST_CROWNS, { notify: true });
      if (!res?.ok) return refuse(`Недостаточно монет для бальзамирования (нужно ${PRESERVE_COST_CROWNS} кр.).`);
      costNote = `${PRESERVE_COST_CROWNS} кр.${res.note ? ` (${res.note})` : ""}`;
    } else {
      const have = Number(actor.system?.money?.crowns) || 0;
      if (have < PRESERVE_COST_CROWNS) return refuse(`Недостаточно крон (нужно ${PRESERVE_COST_CROWNS} кр.).`);
      await actor.update({ "system.money.crowns": have - PRESERVE_COST_CROWNS });
      costNote = `${PRESERVE_COST_CROWNS} кр.`;
    }
  } else if (choice.mode === "reagent") {
    const r = actor.items.get(choice.reagentId) ?? reagents[0] ?? null;
    if (!r) return refuse("Подходящий реагент для бальзамирования не найден.");
    costNote = `${r.name} ×1`;
    await spendOne(r);
  } else if (choice.mode === "free") {
    if (!game.user?.isGM) return refuse("Бесплатная обработка доступна только ведущему.");
    costNote = "без затрат (ГМ)";
  } else {
    return null;
  }

  const meta = classifyTrophyItem(item);
  const nextFlag = {
    ...curFlag,
    kind: curFlag.kind && TROPHY_CATALOG[curFlag.kind] ? curFlag.kind : meta.key,
    freshDays: Math.max(1, Math.round(Number(curFlag.freshDays) || meta.freshDays || 5)),
    takenAt: Number.isFinite(Number(curFlag.takenAt)) ? Number(curFlag.takenAt) : (game.time?.worldTime ?? 0),
    preserved: true
  };
  await item.setFlag(SYSTEM_ID, "trophy", nextFlag);
  playSound("craft-alch");
  await postCard(actor, `Трофей забальзамирован`,
    `<p><b>${esc(item.name)}</b> обработан (${esc(costNote)}) и больше не испортится в пути.</p>`
    + `<p class="note dim">Пассивный эффект на седле / поясе: ${esc(meta.bonus.label)}.</p>`,
    { icon: "fa-solid fa-flask-vial" });
  return true;
}

/**
 * Пассивные бонусы активного трофея к конкретному навыку (`skillKey` из `SKILLS`).
 * Возвращает массив `[{ label, value }]` для передачи в `buildSkillParts` / `actor.rollSkill`.
 */
export function trophySkillBonuses(actor, skillKey) {
  if (!actor || !skillKey) return [];
  const active = activeTrophyFor(actor);
  if (!active || !active.activeBonus || active.freshness.expired) return [];
  const skills = active.activeBonus.skills;
  if (!Array.isArray(skills) || !skills.includes(skillKey)) return [];
  const val = Number(active.activeBonus.value) || 0;
  if (!val) return [];
  return [{ label: `Трофей: ${active.name}`, value: val }];
}

/** Процентная надбавка активного трофея к торгу / наградам за заказы (0, если нет или испортился). */
export function trophyRewardBonusPct(actor) {
  return activeTrophyFor(actor)?.rewardPct ?? 0;
}

/**
 * Компактная модель данных для блока «Трофей на седле / поясе» на вкладке снаряжения листа персонажа.
 */
export function buildTrophyContext(actor) {
  if (!actor?.items) {
    return { active: null, candidates: [], hasAny: false, hasActive: false, count: 0 };
  }
  const nowSec = game.time?.worldTime ?? 0;
  const activeRec = activeTrophyFor(actor);
  const candidates = [];

  for (const item of actor.items) {
    if (!isTrophyItem(item)) continue;
    const meta = classifyTrophyItem(item);
    const freshness = trophyFreshness(item, nowSec);
    const away = isAway(item, actor);
    const isActive = activeRec?.id === item.id;
    candidates.push({
      id: item.id,
      name: item.name,
      img: item.img || meta.icon,
      qty: itemQty(item),
      kind: meta.key,
      kindLabel: meta.categoryLabel,
      bonusLabel: meta.bonus.label,
      flavor: meta.flavor,
      freshness,
      isActive,
      isAway: away,
      preserved: freshness.status === "preserved",
      expired: freshness.expired,
      canPreserve: freshness.status !== "preserved"
    });
  }

  candidates.sort((a, b) => Number(b.isActive) - Number(a.isActive) || compareRu(a.name, b.name));

  const active = activeRec ? {
    id: activeRec.id,
    name: activeRec.name,
    img: activeRec.img,
    kind: activeRec.meta.key,
    kindLabel: activeRec.meta.categoryLabel,
    bonusLabel: activeRec.meta.bonus.label,
    flavor: activeRec.meta.flavor,
    freshness: activeRec.freshness,
    preserved: activeRec.freshness.status === "preserved",
    expired: activeRec.freshness.expired,
    canPreserve: activeRec.freshness.status !== "preserved",
    rewardPct: activeRec.rewardPct
  } : null;

  return {
    active,
    candidates,
    hasAny: candidates.length > 0,
    hasActive: Boolean(active),
    count: candidates.length
  };
}
