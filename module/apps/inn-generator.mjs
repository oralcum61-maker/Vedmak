// Генератор заведений по официальному дополнению «Покидая Дорогу» (Generator_Tavern-1.pdf):
// тип заведения (1d6), размер, доступные комнаты и расценки, 6 услуг с проверкой 1d10 против СЛ,
// особенность Континента (2 × 1d10), вывеска, причуда (2d6) и интересный посетитель (2d6).

import { esc, once } from "../util.mjs";
import { postTemplateCard } from "../core/cards.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export const INN_TYPES = {
  auto:    { label: "Случайно (1d6)" },
  brothel: { label: "Бордель",        single: "2d6", double: "",    dorm: "",    common: false, desc: "Заведение плотских утех под началом хозяйки или хозяина." },
  club:    { label: "Закрытый клуб",  single: "1d6", double: "1d6", dorm: "",    common: false, desc: "Частное или получастное заведение: вход по паролю, значку или рекомендации." },
  inn:     { label: "Постоялый двор", single: "2d6", double: "2d6", dorm: "2d6", common: true,  desc: "Придорожная или окраинная гостиница, нередко укреплённая от разбойников и чудовищ." },
  hostel:  { label: "Ночлежка",       single: "1d6", double: "1d6", dorm: "1d6", common: false, desc: "Скромное городское пристанище: берут недорого и лишних вопросов не задают." },
  tavern:  { label: "Таверна",        single: "1d6", double: "",    dorm: "",    common: true,  desc: "Шумное питейное заведение с горячей похлёбкой, выпивкой и игрой за столами." }
};

export const INN_SIZES = {
  small:  { label: "Малое (−2 комн.)", mod: -2 },
  medium: { label: "Среднее",          mod: 0 },
  large:  { label: "Большое (+1d6)",   mod: "1d6" }
};

// Таблица СЛ услуг (стр. 3): 1d10 должен превзойти СЛ (или сравняться — по правилу проверок системы >= СЛ; в книге «превосходит СЛ», оставляем > dc, 0 = недоступно)
const SERVICE_DCS = {
  brothel: { bath: 5, smith: 0, fence: 6, gambling: 4, booths: 4, stable: 6 },
  club:    { bath: 5, smith: 0, fence: 7, gambling: 3, booths: 3, stable: 5 },
  inn:     { bath: 7, smith: 6, fence: 9, gambling: 4, booths: 7, stable: 2 },
  hostel:  { bath: 0, smith: 0, fence: 7, gambling: 6, booths: 6, stable: 8 },
  tavern:  { bath: 0, smith: 0, fence: 0, gambling: 2, booths: 0, stable: 5 }
};

export const INN_SERVICES = [
  { key: "bath",     label: "Ванна / баня",     basePrice: "8–16 кр." },
  { key: "smith",    label: "Кузнец",           basePrice: "32 кр. + ремонт" },
  { key: "fence",    label: "Скупщик краденого", basePrice: "⅓ цены добычи" },
  { key: "gambling", label: "Азартные игры",    basePrice: "ставки за столом" },
  { key: "booths",   label: "Частные кабинки",  basePrice: "3 кр." },
  { key: "stable",   label: "Конюшня",          basePrice: "2 кр./ночь" }
];

const FEATURE_TRAITS = [
  null,
  { label: "Дешёвое",        mult: 0.5, note: "вдвое дешевле обычного" },
  { label: "Дорогое",        mult: 2.0, note: "вдвое дороже обычного" },
  { label: "Огромное",       mult: 1.0, note: "просторные залы и пристройки" },
  { label: "Тесное",         mult: 1.0, note: "низкие своды, плечом к плечу" },
  { label: "Сомнительное",   mult: 0.8, note: "косые взгляды и тёмные углы" },
  { label: "Роскошное",      mult: 1.5, note: "ковры, серебро и вышколенная прислуга" },
  { label: "Тёплое и уютное", mult: 1.0, note: "жаркий очаг и сухие лавки" },
  { label: "Холодное и сырое", mult: 0.9, note: "сквозняки из всех щелей" },
  { label: "Переоценённое",  mult: 2.0, note: "дерут вдвое, а качество грошовое" },
  { label: "Старинное",      mult: 1.0, note: "стоит здесь со времён первых королей" }
];

const FEATURE_SUBJECTS = [
  null, "местное пиво", "крепкий спирт", "винный погреб", "стряпня и жаркое",
  "баня и купели", "гостевые покои", "колоритный хозяин", "суровый вышибала",
  "резная мебель и убранство", "тайное дно (подполье)"
];

const QUIRKS_2D6 = {
  2:  "Во дворе или зале стоит малый Камень Силы, рождающий мимолётные иллюзии и сполохи.",
  3:  "Под столами или на привязи живёт диковинный питомец — приручённый зверь или мелкое чудовище.",
  4:  "Заведением владеют нелюди из Старших Народов (краснолюды, эльфы, гномы или низушки).",
  5:  "Над входом скрипит особенно скабрёзная и запоминающаяся расписная вывеска.",
  6:  "В углу надрывается бездарный штатный трубадур, от которого вянут уши.",
  7:  "Раз в месяц (в полнолуние) устраивается пьяный праздник — выпивка без счёта за малую плату.",
  8:  "Здесь ежегодно проводят окружной турнир по гвинту с призовым кошельком.",
  9:  "Въевшийся странный запах (трав, серы, рыбы или дыма), который ничем не выветрить.",
  10: "На каждом столе стоит медный колокольчик для вызова прислуги.",
  11: "Стены увешаны диковинными диковинами, старым оружием и дорожными трофеями.",
  12: "Под балками или у стойки выставлено странное чучело редкого зверя или чудовища."
};

const VISITORS_2D6 = {
  2:  "Странствующий вран или боболак, не говорящий ни на Всеобщем, ни на Старшей Речи.",
  3:  "Другой ведьмак на Пути — хмуро сушит плащ у очага и присматривается к заказам.",
  4:  "Заморский купец из Офира, Ковира или Зеррикании с вооружённой охраной.",
  5:  "Разыскиваемый беглец, жадно допивающий последнюю кружку перед облавой стражи.",
  6:  "Местный обедневший дворянин со свитой оборванных прихлебателей.",
  7:  "Шайка уличных сорванцов, высматривающих чей бы кошелёк срезать.",
  8:  "Встревоженный кмет, разыскивающий сбежавшую призовую свинью.",
  9:  "Разъярённый кабан, ворвавшийся с улицы и крушащий лавки со столами.",
  10: "Странствующий бард в поисках громкой истории для новой баллады.",
  11: "Чародей, только что шагнувший из портала в дорожной пыли дальних земель.",
  12: "Разумное чудовище под личиной гостя — суккуб, допплер или принаряженный тролль."
};

const NAME_PATTERNS = [
  ["Поющий", "Сломанный", "Ржавый", "Золотой", "Серебряный", "Червленый", "Весёлый", "Усталый", "Пьяный", "Хитрый", "Старый", "Северный", "Южный"],
  ["меч", "кубок", "василиск", "кабан", "селезень", "форель", "единорог", "грифон", "барабан", "фонарь", "перекрёсток", "кошель", "петух"]
];
const NAME_PLACES = [
  "У моста", "На семи ветрах", "Под дубом", "У старой мельницы", "Лисья нора",
  "Медвежий угол", "Королевский тракт", "Последний грош", "Три ворона", "Семь кошек"
];

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** Итог броска формулы (число). */
async function rollTotal(formula) {
  const r = await new Roll(formula).evaluate();
  return r.total;
}

/** Привести размер/уровень поселения карты (village, town, city, capital…) к размеру заведения и флагу крупного города. */
export function normalizeInnSize(size = "medium") {
  const k = String(size ?? "").trim().toLowerCase();
  if (["small", "village", "hamlet", "fort", "outpost", "camp", "minor"].includes(k)) {
    return { sizeKey: "small", bigCity: false };
  }
  if (["large", "city", "capital", "metropolis", "major", "free_city"].includes(k)) {
    return { sizeKey: "large", bigCity: true };
  }
  return { sizeKey: "medium", bigCity: false };
}

/** Сгенерировать заведение по правилам «Покидая Дорогу». */
export async function generateEstablishment({ typeKey = "auto", sizeKey = "medium", bigCity = false, placeName = "" } = {}) {
  let resolvedType = typeKey;
  if (!INN_TYPES[resolvedType] || resolvedType === "auto") {
    const d6 = await rollTotal("1d6");
    resolvedType = d6 === 1 ? "brothel" : d6 === 2 ? "club" : d6 <= 4 ? "inn" : d6 === 5 ? "hostel" : "tavern";
  }
  const tCfg = INN_TYPES[resolvedType];
  const sCfg = INN_SIZES[sizeKey] ?? INN_SIZES.medium;

  const calcRooms = async formula => {
    if (!formula) return 0;
    let n = await rollTotal(formula);
    if (sCfg.mod === "1d6") n += await rollTotal("1d6");
    else if (typeof sCfg.mod === "number" && sCfg.mod !== 0) n = Math.max(1, n + sCfg.mod);
    return n;
  };

  const single = await calcRooms(tCfg.single);
  const double = await calcRooms(tCfg.double);
  const dorm = await calcRooms(tCfg.dorm);
  const commonBeds = tCfg.common ? await rollTotal("2d6") : 0;

  const fRoll1 = await rollTotal("1d10");
  const fRoll2 = await rollTotal("1d10");
  const trait = FEATURE_TRAITS[fRoll1] ?? FEATURE_TRAITS[1];
  const subject = FEATURE_SUBJECTS[fRoll2] ?? FEATURE_SUBJECTS[1];

  const cityExtra = bigCity ? await rollTotal("2d6") : 0;
  const price = base => Math.max(1, Math.round((base + cityExtra) * trait.mult));

  const rooms = [];
  if (single > 0) rooms.push({ label: "Одноместные комнаты", count: single, basePrice: 40 + cityExtra, unitPrice: price(40), price: `${price(40)} кр./ночь` });
  if (double > 0) rooms.push({ label: "Двухместные комнаты", count: double, basePrice: 25 + cityExtra, unitPrice: price(25), price: `${price(25)} кр./ночь` });
  if (dorm > 0) rooms.push({ label: "Общие спальни (по 4 места)", count: dorm, basePrice: 8 + cityExtra, unitPrice: price(8), price: `${price(8)} кр./койка` });
  if (commonBeds > 0) rooms.push({ label: "Общий зал (после закрытия)", count: `${commonBeds} мест`, basePrice: 3 + cityExtra, unitPrice: price(3), price: `${price(3)} кр./ночь` });

  const defaultRoomCost = dorm > 0 ? price(8)
    : double > 0 ? price(25)
    : single > 0 ? price(40)
    : commonBeds > 0 ? price(3)
    : price(10);

  const dcs = SERVICE_DCS[resolvedType] ?? SERVICE_DCS.tavern;
  const services = [];
  for (const srv of INN_SERVICES) {
    const dc = dcs[srv.key] ?? 0;
    if (!dc) {
      services.push({ ...srv, dc: 0, roll: null, ok: false });
      continue;
    }
    const r = await rollTotal("1d10");
    services.push({ ...srv, dc, roll: r, ok: r > dc });
  }

  const qRoll = await rollTotal("2d6");
  const vRoll = await rollTotal("2d6");

  const name = Math.random() < 0.3
    ? `«${pick(NAME_PLACES)}»`
    : `«${pick(NAME_PATTERNS[0])} ${pick(NAME_PATTERNS[1])}»`;

  return {
    name,
    placeName: String(placeName ?? "").trim(),
    typeKey: resolvedType,
    typeLabel: tCfg.label,
    typeDesc: tCfg.desc,
    sizeKey,
    sizeLabel: sCfg.label,
    bigCity: !!bigCity,
    priceMult: trait.mult,
    defaultRoomCost,
    feature: `${trait.label} заведение — славится: ${subject} (${trait.note})`,
    rooms,
    services,
    availableServices: services.filter(s => s.ok),
    quirkRoll: qRoll,
    quirk: QUIRKS_2D6[qRoll] ?? "",
    visitorRoll: vRoll,
    visitor: VISITORS_2D6[vRoll] ?? "",
    notes: ""
  };
}

/** Опубликовать сгенерированное заведение карточкой в чат. */
export async function postEstablishmentToChat(inn) {
  if (!inn) return;
  const roomsText = inn.rooms.length
    ? inn.rooms.map(r => `${r.label}: ${r.count} (${r.price})`).join(" · ")
    : "Ночлега нет";
  const srvText = inn.availableServices.length
    ? inn.availableServices.map(s => `${s.label} (${s.basePrice})`).join(", ")
    : "Только выпивка и простой стол";
  const lines = [
    `${inn.typeDesc}`,
    `Особенность: ${inn.feature}.`,
    `Ночлег: ${roomsText}.`,
    `Услуги: ${srvText}.`,
    inn.quirk ? `Причуда: ${inn.quirk}` : "",
    inn.visitor ? `За дверью: ${inn.visitor}` : "",
    inn.notes ? `Заметка: ${inn.notes}` : ""
  ].filter(Boolean);
  return postTemplateCard({
    template: "systems/vedmak/templates/chat/alchemy.hbs",
    data: {
      title: inn.name,
      subtitle: [inn.placeName, inn.typeLabel, inn.sizeLabel, inn.bigCity ? "крупный город" : ""].filter(Boolean).join(" · "),
      lines,
      buttons: []
    }
  });
}

/** Сохранить заведение отдельной записью журнала в папку «Заведения». */
export async function saveEstablishmentJournal(inn) {
  if (!inn || !game.user?.isGM) return null;
  const folder = game.folders.find(f => f.type === "JournalEntry" && f.name === "Заведения")
    ?? await Folder.create({ name: "Заведения", type: "JournalEntry", color: "#5c4328" });
  const roomsRows = inn.rooms.map(r => `<li><b>${esc(r.label)}:</b> ${esc(String(r.count))} — ${esc(r.price)}</li>`).join("");
  const srvRows = inn.availableServices.map(s => `<li><b>${esc(s.label)}</b> — ${esc(s.basePrice)}</li>`).join("");
  const content = `
    ${inn.placeName ? `<p><b>Поселение:</b> ${esc(inn.placeName)}</p>` : ""}
    <p><em>${esc(inn.typeLabel)} (${esc(inn.sizeLabel)}${inn.bigCity ? ", крупный город" : ""})</em> — ${esc(inn.typeDesc)}</p>
    <h3>Особенность и атмосфера</h3>
    <p>${esc(inn.feature)}.</p>
    ${inn.quirk ? `<p><b>Причуда (${inn.quirkRoll}):</b> ${esc(inn.quirk)}</p>` : ""}
    ${inn.visitor ? `<p><b>Интересный гость (${inn.visitorRoll}):</b> ${esc(inn.visitor)}</p>` : ""}
    <h3>Комнаты и ночлег</h3>
    ${roomsRows ? `<ul>${roomsRows}</ul>` : "<p>Ночлег не предусмотрен.</p>"}
    <h3>Доступные услуги</h3>
    ${srvRows ? `<ul>${srvRows}</ul>` : "<p>Дополнительных услуг нет.</p>"}
    ${inn.notes ? `<h3>Заметки ведущего</h3><p>${esc(inn.notes)}</p>` : ""}
  `;
  const doc = await JournalEntry.create({
    name: inn.name.replace(/^[«"]|[»"]$/g, ""),
    folder: folder.id,
    pages: [{ name: inn.name, type: "text", text: { format: 1, content } }]
  });
  ui.notifications?.info?.(`Заведение «${doc.name}» сохранено в журнал.`);
  return doc;
}

const SERVICE_ITEM_PRICES = {
  bath:   { name: "Услуга: Ванна / баня",      cost: 12, img: "icons/consumables/food/bowl-stew-brown.webp" },
  smith:  { name: "Услуга: Кузнец при дворе",  cost: 32, img: "icons/tools/smithing/hammer-sledge-steel-grey.webp" },
  booths: { name: "Услуга: Частная кабинка",   cost: 3,  img: "icons/environment/settlement/tavern.webp" },
  stable: { name: "Услуга: Конюшня (ночь)",    cost: 2,  img: "icons/environment/creatures/horse-brown.webp" }
};

/** Создать актёра-лавку (`type: "loot"`, профиль `innkeeper`) с меню, комнатами и услугами сгенерированной корчмы. */
export async function createInnShop(inn) {
  if (!inn || !game.user?.isGM) return null;
  const baseName = String(inn.name || "Корчма").replace(/^[«"]|[»"]$/g, "").trim() || "Корчма";
  const actorName = inn.placeName ? `${baseName} (${inn.placeName})` : baseName;
  const settlementSize = inn.sizeKey === "large" ? "city" : (inn.sizeKey === "small" ? "village" : "town");
  const markup = Math.max(50, Math.min(250, Math.round((Number(inn.priceMult) || 1) * 100)));
  const folder = game.folders.find(f => f.type === "Actor" && f.name === "Лавки и корчмы")
    ?? await Folder.create({ name: "Лавки и корчмы", type: "Actor", color: "#5c4328" });

  const roomsRows = (inn.rooms ?? []).map(r => `<li><b>${esc(r.label)}:</b> ${esc(String(r.count))} — ${esc(r.price)}</li>`).join("");
  const srvRows = (inn.availableServices ?? []).map(s => `<li><b>${esc(s.label)}</b> — ${esc(s.basePrice)}</li>`).join("");
  const description = [
    `<p><em>${esc(inn.typeLabel)} (${esc(inn.sizeLabel)}${inn.bigCity ? ", крупный город" : ""})</em> — ${esc(inn.typeDesc)}</p>`,
    `<p><b>Особенность:</b> ${esc(inn.feature)}.</p>`,
    inn.quirk ? `<p><b>Причуда:</b> ${esc(inn.quirk)}</p>` : "",
    roomsRows ? `<h4>Ночлег</h4><ul>${roomsRows}</ul>` : "",
    srvRows ? `<h4>Услуги</h4><ul>${srvRows}</ul>` : "",
    inn.notes ? `<p><b>Заметки:</b> ${esc(inn.notes)}</p>` : ""
  ].filter(Boolean).join("");

  const shop = await Actor.create({
    name: actorName,
    type: "loot",
    img: "systems/vedmak/assets/fan/people/art-prof-bard.webp",
    folder: folder.id,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
    system: {
      kind: "shop",
      shopProfile: "innkeeper",
      settlementSize,
      markup,
      buyback: 50,
      merchantSkill: inn.sizeKey === "large" ? 14 : (inn.sizeKey === "small" ? 10 : 12),
      money: { crowns: inn.sizeKey === "large" ? 900 : (inn.sizeKey === "small" ? 200 : 450) },
      description
    }
  });
  if (!shop) return null;

  // Базовое наполнение трактирщика из компендиумов по размеру поселения
  try {
    await game.vedmak?.shop?.stockShop?.(shop, { profile: "innkeeper", size: settlementSize, replace: true });
  } catch (err) {
    console.warn("vedmak | createInnShop stockShop:", err);
  }

  // Добавляем фирменное меню, комнаты и доступные услуги корчмы (без дублей по названию)
  const existingNames = new Set(shop.items.map(i => i.name.trim().toLowerCase()));
  const extraItems = [];
  const pushItem = data => {
    const key = data.name.trim().toLowerCase();
    if (existingNames.has(key)) return;
    existingNames.add(key);
    extraItems.push(data);
  };

  const menu = [
    { name: "Кружка эля", category: "food", cost: 2, weight: 0.5, quantity: 12, img: "icons/consumables/drinks/alcohol-beer-stein-wooden-brown.webp" },
    { name: "Горячая похлёбка с хлебом", category: "food", cost: 3, weight: 0.5, quantity: 10, img: "icons/consumables/food/soup-broth-bowl-wooden-yellow.webp" },
    { name: "Жаркое с кореньями", category: "food", cost: 6, weight: 0.5, quantity: 6, img: "icons/consumables/food/steak-cooked-grilled-brown.webp" },
    { name: "Дорожный паёк корчмаря", category: "food", cost: 5, weight: 0.5, quantity: 8, img: "icons/consumables/grains/bread-loaf-boule-rustic-brown.webp" }
  ];
  if (inn.sizeKey !== "small" || (Number(inn.priceMult) || 1) >= 1.2) {
    menu.push(
      { name: "Кувшин вина", category: "food", cost: 8, weight: 1, quantity: 6, img: "icons/consumables/drinks/wine-amphora-cup-gray.webp" },
      { name: "Крепкая настойка", category: "food", cost: 10, weight: 0.5, quantity: 4, img: "icons/consumables/drinks/alcohol-jug-spirits-brown.webp" }
    );
  }
  if (inn.sizeKey === "large" || (Number(inn.priceMult) || 1) >= 1.5) {
    menu.push(
      { name: "Туссентское вино (выдержанное)", category: "food", cost: 20, weight: 1, quantity: 3, img: "icons/consumables/drinks/wine-amphora-clay-red.webp" }
    );
  }
  for (const m of menu) {
    pushItem({
      name: m.name, type: "gear", img: m.img,
      system: { category: m.category, cost: m.cost, weight: m.weight, quantity: m.quantity, availability: "everywhere" }
    });
  }

  for (const r of inn.rooms ?? []) {
    pushItem({
      name: `Ночлег: ${r.label}`,
      type: "gear",
      img: "icons/sundries/misc/key-steel.webp",
      system: {
        category: "lodging",
        cost: Number(r.basePrice) || Number(r.unitPrice) || 10,
        weight: 0,
        quantity: Math.max(1, parseInt(r.count, 10) || 4),
        description: `<p>Свободно: ${esc(String(r.count))}. Расценка заведения: ${esc(r.price)}.</p>`
      }
    });
  }

  for (const srv of inn.availableServices ?? []) {
    const spec = SERVICE_ITEM_PRICES[srv.key];
    if (!spec) continue;
    pushItem({
      name: spec.name,
      type: "gear",
      img: spec.img,
      system: { category: "service", cost: spec.cost, weight: 0, quantity: 10, description: `<p>Услуга заведения «${esc(baseName)}» (${esc(srv.basePrice)}).</p>` }
    });
  }

  if (extraItems.length) {
    await shop.createEmbeddedDocuments("Item", extraItems);
  }
  shop.sheet?.render(true);
  ui.notifications?.info?.(`Создана лавка корчмы «${shop.name}» (${shop.items.size} поз., наценка ${markup}%).`);
  return shop;
}

/* -------------------------------------------------------------------------- */
/*  Отдельное окно конструктора заведений (мост с vedmak-map и макросы)        */
/* -------------------------------------------------------------------------- */

export class InnGeneratorApp extends HandlebarsApplicationMixin(ApplicationV2) {

  static DEFAULT_OPTIONS = {
    id: "vedmak-inn-generator",
    classes: ["vedmak", "vedmak-dialog", "vd-inn-app"],
    window: { title: "Конструктор заведений", icon: "fa-solid fa-signs-post", resizable: true },
    position: { width: 640, height: "auto" },
    actions: {
      rollInn: InnGeneratorApp.#onRollInn,
      postInn: InnGeneratorApp.#onPostInn,
      saveInn: InnGeneratorApp.#onSaveInn,
      createInnShop: InnGeneratorApp.#onCreateInnShop,
      campHere: InnGeneratorApp.#onCampHere
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/inn-generator.hbs" }
  };

  opts = { placeName: "", typeKey: "auto", sizeKey: "medium", bigCity: false };
  inn = null;

  static open(opts = {}) {
    const app = foundry.applications.instances.get("vedmak-inn-generator") ?? new InnGeneratorApp();
    if (opts && typeof opts === "object") {
      if (opts.placeName !== undefined) app.opts.placeName = String(opts.placeName ?? "").trim();
      if (opts.typeKey && INN_TYPES[opts.typeKey]) app.opts.typeKey = opts.typeKey;
      if (opts.size !== undefined || opts.sizeKey !== undefined) {
        const norm = normalizeInnSize(opts.sizeKey ?? opts.size);
        app.opts.sizeKey = norm.sizeKey;
        if (opts.bigCity === undefined) app.opts.bigCity = norm.bigCity;
      }
      if (opts.bigCity !== undefined) app.opts.bigCity = !!opts.bigCity;
    }
    app.render({ force: true });
    return app;
  }

  /** Открыть конструктор для поселения с карты (предзаполнив название и размер и сразу сгенерировав заведение). */
  static async openForPlace({ placeName = "", size = "medium", typeKey = "auto", bigCity } = {}) {
    const app = foundry.applications.instances.get("vedmak-inn-generator") ?? new InnGeneratorApp();
    const norm = normalizeInnSize(size);
    app.opts = {
      placeName: String(placeName ?? "").trim(),
      typeKey: INN_TYPES[typeKey] ? typeKey : "auto",
      sizeKey: norm.sizeKey,
      bigCity: bigCity !== undefined ? !!bigCity : norm.bigCity
    };
    app.inn = await generateEstablishment(app.opts);
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    return {
      opts: this.opts,
      inn: this.inn,
      isGM: !!game.user?.isGM,
      types: Object.entries(INN_TYPES).map(([key, cfg]) => ({ key, label: cfg.label, selected: key === this.opts.typeKey })),
      sizes: Object.entries(INN_SIZES).map(([key, cfg]) => ({ key, label: cfg.label, selected: key === this.opts.sizeKey }))
    };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (!root) return;
    root.querySelector('input[name="placeName"]')?.addEventListener("input", e => {
      this.opts.placeName = e.target.value.trim();
      if (this.inn) this.inn.placeName = this.opts.placeName;
    });
    root.querySelector('select[name="typeKey"]')?.addEventListener("change", e => { this.opts.typeKey = e.target.value; });
    root.querySelector('select[name="sizeKey"]')?.addEventListener("change", e => { this.opts.sizeKey = e.target.value; });
    root.querySelector('input[name="bigCity"]')?.addEventListener("change", e => { this.opts.bigCity = !!e.target.checked; });
    root.querySelector('input[name="innName"]')?.addEventListener("input", e => { if (this.inn) this.inn.name = e.target.value; });
    root.querySelector('textarea[name="innNotes"]')?.addEventListener("input", e => { if (this.inn) this.inn.notes = e.target.value; });
  }

  static async #onRollInn() {
    await once(this, "rollInn", async () => {
      this.inn = await generateEstablishment(this.opts);
      this.render();
    });
  }

  static async #onPostInn() {
    if (!this.inn) return;
    await once(this, "postInn", () => postEstablishmentToChat(this.inn));
  }

  static async #onSaveInn() {
    if (!this.inn) return;
    await once(this, "saveInn", () => saveEstablishmentJournal(this.inn));
  }

  static async #onCreateInnShop() {
    if (!this.inn || !game.user?.isGM) return;
    await once(this, "createInnShop", () => createInnShop(this.inn));
  }

  static #onCampHere() {
    if (!this.inn) return;
    const roomCost = Number.isFinite(Number(this.inn.defaultRoomCost))
      ? Number(this.inn.defaultRoomCost)
      : (Number(this.inn.rooms?.[0]?.unitPrice) || 10);
    game.vedmak?.camp?.open?.({ mode: "tavern", roomCost, innName: this.inn.name });
  }
}

export function openInnForPlace(opts = {}) {
  return InnGeneratorApp.openForPlace(opts);
}
