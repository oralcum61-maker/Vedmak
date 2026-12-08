// Правки компендиумов поверх генераторов автора. `packs-src` целиком перегенерируют скрипты
// D:\Witcher\_tools, поэтому править его руками бесполезно, а в облаке генераторов нет.
// Правки применяются в памяти: build-packs.mjs — перед сборкой LevelDB, check.mjs — перед проверкой.
// Сам packs-src остаётся выводом генераторов. Каждая правка повторяема: если её уже внесли
// в генератор, она просто пропускается.
//
// Виды правок:
//   rename — {pack, from, to}: новое имя документа; то же имя меняется всюду в компендиумах —
//            в чертежах, бестиарии, генераторах, снаряжении профессий (мастер ищет предметы по имени)
//   set    — {pack, name, set: {"путь.к.полю": значение}}: и в документе, и в копиях с тем же именем
//            в инвентаре существ бестиария
//   remove — {pack, name}: удалить документ и чертёж, который его делает
//   copy   — {pack, from, name, set}: новый документ по образцу (id — из имени, как у build-packs)
//   each   — {pack, set}: одно и то же поле всем документам пакета
//   loot   — {pack, where(doc), row: {name, quantity, uuid}}: строка добычи существам, подходящим под where, —
//            дописывается к их добыче, если такой строки ещё нет
//   deep   — {where(obj), set: {поле: значение}, fix?(obj)}: любой вложенный объект во всех пакетах, подходящий под where
//            (например, расовый навык по ключу — и в расе, и в её копиях в заготовках персонажей)

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { injectCombatTechniquesPacks } from "./combat-techniques-data.mjs";
import { injectPerformanceEnhancingPacks } from "./alchemy-expanded-data.mjs";
import { injectHuntersPathPacks } from "./hunters-path-data.mjs";
import { injectCampaignChroniclesPacks } from "./campaign-chronicles-data.mjs";
import { containerPreset } from "../module/config/containers.mjs";

const W = "systems/vedmak/assets/fan/weapons/";
const A = "systems/vedmak/assets/fan/armor/";
const H = "icons/equipment/head/";
const p = text => `<p>${text}</p>`;

/** Заглушка модуля в описании «Аристократа» и замена по книге «Лорды и земли», стр. 10 (PLAN 4.253). */
const ARISTOCRAT_STUB = "<p>Навыки профессии, снаряжение и стартовые деньги в модуле не указаны — добавьте их по книге «Лорды и земли».</p>";
const ARISTOCRAT_KIT = "<h2>Навыки, снаряжение, деньги</h2><p><b>Навыки:</b> Внимание, 1 боевой навык на выбор, Обман, Образование, Внешний вид, "
  + "Понимание людей, Лидерство, Убеждение, Верховая езда, Этикет.</p><p><b>Снаряжение (5 на выбор):</b> эсбода, модная одежда, лошадь, "
  + "невидимые чернила, дневник с замком, набор для макияжа, духи или одеколон, потайной карман, письменные принадлежности.</p>"
  + "<p><b>Стартовые деньги:</b> 200 крон × 2d6 (в среднем 1200).</p>";

/** Сохранённые части «Тома Хаоса»: [имя, значок (icons/commodities/…), что это]. */
const PRESERVED = [
  ["Сохранённая голова", "bones/skull-canine-beige.webp", "Голова чудовища, сохранённая алхимически: мозг и железы годны для пересадки."],
  ["Сохранённые крылья", "biological/wing-lizard-green.webp", "Пара крыльев чудовища с костями и мышцами, сохранённая алхимически."],
  ["Сохранённая конечность", "biological/hand-clawed-brown.webp", "Лапа, щупальце или хвост чудовища с костью и мышцами, сохранённые алхимически."]
];
/** Классы чудовищ с телом, с которого можно что-то срезать (люди, призраки и элементали — нет). */
const BODILY = ["beast", "hybrid", "vampire", "cursed", "relict", "ogroid", "necrophage", "insectoid", "draconid"];
/** Строка добычи — ссылка на компонент: id тот же, что даёт build-packs (stableId «пакет:тип:имя»). */
function preservedRow(name) {
  return { name, quantity: "1", uuid: `Compendium.vedmak.components.Item.${stableId(`components:component:${name}`)}` };
}
/** Тот же стабильный id, что у build-packs.mjs. */
function stableId(key) {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  let n = BigInt("0x" + createHash("sha1").update(key).digest("hex"));
  let out = "";
  while (out.length < 16) { out += alphabet[Number(n % 62n)]; n /= 62n; }
  return out;
}

/** Металлические компоненты, требующие кузницы в чертежах (корник, стр. 127). */
const FORGE_METALS = new Set([
  "Сталь", "Железо", "Тёмная сталь", "Тёмное железо", "Махакамская сталь", "Двимерит",
  "Махакамский двимерит", "Метеорит", "Серебро", "Третогорская сталь", "Золото",
  "Зерриканская сталь", "Сияющая сталь"
]);
/** Добавить эффект оружию, если эффекта с таким ключом ещё нет (или обновить его значение). */
const addEffect = (doc, key, value = "", source = "") => {
  const list = doc.system.effects ??= [];
  const ex = list.find(e => e.key === key);
  if (ex) { if (value && !ex.value) ex.value = value; }
  else list.push({ key, value, source, slots: 1 });
};

export const OVERRIDES = [
  /* Высший вампир: правки 12.10 сняты — homebrew v3 (PLAN 4.269) пишет регенерацию ступенями и 2/4/6 событий жизни
     прямо в источник (_tools/data/extra/vysshie-vampiry.json) */
  /* Высший вампир, homebrew v4 (PLAN 4.300): числа автоматизации и новая уязвимость; тексты — data/text-edits/vampire-v4.json.
     Число событий жизни по возрасту (2/4/6) остаётся прежним — так решил автор. */
  { op: "set", pack: "magic", name: "Ночь шипов", set: { "system.automation.damage": "5d6" } },
  { op: "set", pack: "magic", name: "Раб крови", set: { "system.duration": "1d6 раундов" } },
  { op: "set", pack: "races", name: "Высший вампир", set: {}, fix: race => {
    const traits = race.system?.traits;
    if (!Array.isArray(traits) || traits.some(t => t.name === "Уязвимость: «Лунная пыль»")) return;
    const at = traits.findIndex(t => t.name === "Уязвимость: магический огонь");
    traits.splice(at < 0 ? traits.length : at + 1, 0, { name: "Уязвимость: «Лунная пыль»",
      effect: "Бомба «Лунная пыль» на 20 раундов запрещает превращение и любую регенерацию — за ОК и в Истинной форме; вампир, уже принявший форму, остаётся в ней. Ирден и «Лунная пыль» проявляют невидимого вампира." });
  } },

  /* ---------------------------- Оружие (30.09) ---------------------------- */
  { op: "set", pack: "weapons", name: "Красная алебарда", set: { img: "icons/weapons/polearms/halberd-crescent-engraved-steel.webp" } },
  { op: "remove", pack: "weapons", name: "Партизан" },
  // Картинка кистеня — боевой молот: её получает молот горца, а он становится «Боевым молотом»
  { op: "rename", pack: "weapons", from: "Молот горца", to: "Боевой молот" },
  { op: "set", pack: "weapons", name: "Боевой молот", set: {
    img: `${W}t3-mace-knight2.webp`,
    "system.description": p("Двуручный молот с тяжёлым бойком и клювом на обухе. Бойком ломают кости сквозь доспех, клювом его пробивают.")
  } },
  { op: "set", pack: "weapons", name: "Кистень из метеоритной стали", set: { img: "icons/weapons/maces/flail-spiked-grey.webp" } },
  // Кавалерийский молот и клевец — одно и то же оружие
  { op: "remove", pack: "weapons", name: "Кавалерийский молот" },
  // Кинжал и стилет меняются картинками
  { op: "set", pack: "weapons", name: "Кинжал", set: { img: `${W}t3-knife-ritual.webp` } },
  { op: "set", pack: "weapons", name: "Стилет", set: { img: `${W}t3-knife-assassin.webp` } },
  // Эльфский зефар (стр. 83) — лук на 350 м, а генератор записал его посохом: атака шла бы без Лвк и без дистанций
  { op: "set", pack: "weapons", name: "Эльфский зефар", set: { "system.category": "bow", "system.skill": "archery" } },
  // Орион — метательная звезда, а не меч
  { op: "set", pack: "weapons", name: "Орион", set: { img: "icons/weapons/thrown/throwing-star-quad-steel.webp" } },
  // Ловушки и бомбы в «Оружии» были копиями алхимических из-за ошибки bs_items.py — исправлено в генераторе,
  // теперь они только в «Алхимии»
  { op: "copy", pack: "weapons", from: "Корд", name: "Сабля", set: {
    img: "icons/weapons/swords/scimitar-guard.webp",
    "system.description": p("Изогнутый однолезвийный клинок. Хорош для рубящих ударов с оттягом, особенно верхом.")
  } },

  /* ------------------------------ Броня: голова ------------------------------ */
  { op: "rename", pack: "armor", from: "Темерский армет", to: "Бацинет" },
  { op: "set", pack: "armor", name: "Бацинет", set: {
    img: `${H}helm-bassinet-steel.webp`,
    "system.effectsText": "",
    "system.description": p("Стальной шлем, плотно облегающий голову и спускающийся на виски и затылок. К нему крепится кольчужная бармица, прикрывающая шею и плечи. Обзор и дыхание остаются свободными.")
  } },
  { op: "rename", pack: "armor", from: "Капюшон вердэнского лучника", to: "Лёгкий подшлемник" },
  { op: "set", pack: "armor", name: "Лёгкий подшлемник", set: {
    img: `${H}cap-simple-leather-tan.webp`,
    "system.description": p("Стёганая шапочка из льна и войлока. Её носят под шлемом, чтобы смягчить удар, а когда шлема нет — как единственную защиту головы.")
  } },
  { op: "rename", pack: "armor", from: "Двуслойный капюшон", to: "Стёганый капюшон" },
  { op: "set", pack: "armor", name: "Стёганый капюшон", set: {
    img: `${H}hood-cloth-brown.webp`,
    "system.description": p("Капюшон с оплечьем из нескольких слоёв простёганной ткани. Держит скользящий удар и не стесняет движений.")
  } },
  { op: "rename", pack: "armor", from: "Каркасный шлем с полумаской", to: "Шапель" },
  { op: "set", pack: "armor", name: "Шапель", set: {
    img: `${H}helm-kettle-worn.webp`,
    "system.description": p("Железная шляпа с широкими полями. Поля отводят удары сверху, а лицо остаётся открытым — любимый шлем пехоты и городской стражи.")
  } },
  { op: "rename", pack: "armor", from: "Усиленный капюшон", to: "Салад" },
  { op: "set", pack: "armor", name: "Салад", set: {
    img: `${H}helm-sallet-steel.webp`,
    "system.description": p("Стальной шлем с вытянутым назад назатыльником, закрывающим шею. Лицо прикрывает смотровая щель или откидное забрало.")
  } },
  { op: "rename", pack: "armor", from: "Топфхельм", to: "Салад с бувигером" },
  { op: "set", pack: "armor", name: "Салад с бувигером", set: {
    img: `${H}helm-sallet-grey.webp`,
    "system.description": p("Салад вместе с бувигером — стальной пластиной, закрывающей подбородок, горло и нижнюю часть лица. Вдвоём они почти целиком заключают голову в сталь.")
  } },

  /* ------------------------------ Броня: тело ------------------------------ */
  { op: "rename", pack: "armor", from: "Аэдирнский гамбезон", to: "Укреплённый гамбезон" },
  { op: "set", pack: "armor", name: "Укреплённый гамбезон", set: {
    "system.description": p("Толстая стёганая куртка из многих слоёв ткани, простроченная плотнее обычного гамбезона и усиленная на плечах и груди. Хорошо гасит удары и не звенит на ходу.")
  } },
  { op: "rename", pack: "armor", from: "Двуслойный гамбезон", to: "Кольчужная рубаха" },
  { op: "set", pack: "armor", name: "Кольчужная рубаха", set: {
    "system.description": p("Хауберг — длинная рубаха с рукавами из тысяч склёпанных колец. Её надевают поверх стёганой поддоспешной куртки.")
  } },
  { op: "rename", pack: "armor", from: "Кожаная куртка из Лирии", to: "Полулаты" },
  { op: "set", pack: "armor", name: "Полулаты", set: {
    img: `${A}c-hv-ab-lvl2-1.webp`,
    "system.description": p("Стальная кираса с наплечниками и защитой рук поверх кольчуги. Ноги остаются в стёганых штанах, поэтому полулаты заметно легче полного доспеха.")
  } },
  // Картинки из «Ведьмака 3», выбранные автором (09.10): инвентарный вид, по центру прозрачного квадрата
  { op: "set", pack: "armor", name: "Хиндарсфьяльский тяжёлый доспех", set: { img: `${A}c-hindarsfjall-heavy-w3.webp` } },
  { op: "set", pack: "armor", name: "Нильфгаардский латный доспех", set: { img: `${A}c-nilf-plate-w3.webp` } },
  { op: "set", pack: "armor", name: "Броня реданского алебардщика", set: { img: `${A}c-redanian-halberdier-w3.webp` } },
  { op: "set", pack: "armor", name: "Латный доспех", set: { img: `${A}c-plate-w3.webp` } },
  { op: "set", pack: "armor", name: "Кольчуга гномьей работы", set: { img: `${A}c-dwarven-chainmail-w3.webp` } },

  /* ------------------------------ Броня: ноги ------------------------------ */
  { op: "rename", pack: "armor", from: "Кожаные штаны из Лирии", to: "Шинные поножи" },
  { op: "set", pack: "armor", name: "Латные поножи", set: { img: `${A}lg-plate-w3.webp` } },
  { op: "set", pack: "armor", name: "Реданские поножи", set: { img: `${A}lg-redanian-w3.webp` } },
  { op: "set", pack: "armor", name: "Шинные поножи", set: {
    img: `${A}lg-lyria-w3.webp`,
    "system.description": p("Поножи из продольных стальных полос-шин, нашитых на кожаную или стёганую основу. Прикрывают голени и бёдра, не сковывая шага.")
  } },

  /* ------------------------- Бестиарий: Энергия НИП (03.10) ------------------------- */
  // В исходном компендиуме BS & Tobi Энергия у магов и ведьмаков лежит в derivedStats.vigor.value, а max пуст —
  // генератор брал max и ставил 0: знаки и заклинания шли с перегрузкой. Генератор исправлен (bs_bestiary.py),
  // правки ниже — для уже собранного packs-src; после пересборки генератором они пропускаются как внесённые.
  { op: "set", pack: "bestiary", name: "Адепт из Бан-Арда", set: { "system.vigor": 25 } },
  { op: "set", pack: "bestiary", name: "Ведьмак школы Волка", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Ведьмак школы Грифона", set: { "system.vigor": 9 } },
  { op: "set", pack: "bestiary", name: "Ведьмак школы Змеи", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Ведьмак школы Кота", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Ведьмак школы Мантикоры", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Ведьмак школы Медведя", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Имлерих", set: { "system.vigor": 25 } },
  { op: "set", pack: "bestiary", name: "Карантир", set: { "system.vigor": 25 } },
  { op: "set", pack: "bestiary", name: "Мастер Пиромант", set: { "system.vigor": 25 } },
  { op: "set", pack: "bestiary", name: "Навигатор дикой охоты", set: { "system.vigor": 25 } },
  { op: "set", pack: "bestiary", name: "Наемник - Ведьмак школы Волка", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Наемник - Ведьмак школы Грифона", set: { "system.vigor": 9 } },
  { op: "set", pack: "bestiary", name: "Наемник - Ведьмак школы Змеи", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Наемник - Ведьмак школы Кота", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Наемник - Ведьмак школы Мантикоры", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Наемник - Ведьмак школы Медведя", set: { "system.vigor": 7 } },
  { op: "set", pack: "bestiary", name: "Некромант", set: { "system.vigor": 25 } },
  { op: "set", pack: "bestiary", name: "Нитраль", set: { "system.vigor": 25 } },
  { op: "set", pack: "bestiary", name: "Ученица из аретузы", set: { "system.vigor": 10 } },
  { op: "set", pack: "bestiary", name: "Чародей", set: { "system.vigor": 25 } },
  { op: "set", pack: "bestiary", name: "Эредин Бреакк Глас", set: { "system.vigor": 25 } },

  /* ------------------------- Бестиарий: токены можно вращать (03.10) ------------------------- */
  // Генератор ставил всем существам «запретить вращение» — жетоны сверху тогда не повернуть; исправлен и он
  { op: "each", pack: "bestiary", set: { "prototypeToken.lockRotation": false } },

  /* --------------------- Магия: неполные дары «Тома Хаоса» (04.10) --------------------- */
  // У «Укрепления» и «Зелёного ростка» при переносе из книги потерялся основной эффект (остался только
  // побочный), а «Зелёный росток» — неточный перевод «Green Thumb». Данные генератора исправлены
  // (D:\Witcher\_tools\data\tome_spells.json), правки ниже — для уже собранного packs-src;
  // после полной пересборки генератором они пропускаются как внесённые.
  { op: "rename", pack: "magic", from: "Зелёный росток", to: "Зелёный Палец" },
  { op: "set", pack: "magic", name: "Зелёный Палец", set: { "system.description":
    p("В качестве действия вы можете вырастить маленькое растение от семени до взрослого. Это позволяет вам выращивать травы и алхимические растения, но не более крупные растения, такие как деревья.")
    + p("Побочный эффект: любая алхимическая смесь, которую вы создаете с веществом растительного происхождения в качестве одного из ее ингредиентов, дает вам состояние отравления, а также ожидаемый эффект при ее использовании.") } },
  { op: "set", pack: "magic", name: "Укрепление", set: { "system.description":
    p("В качестве действия полного раунда вы можете увеличить Надёжность или ПБ предмета, к которому можно прикоснуться, на 1. Предмет может получить выгоду от Укрепления только один раз.")
    + p("Побочный эффект: если вы подходите ближе чем на 4 м к любому количеству двимерита, вы теряете весь порог энергии и должны сделать бросок Стойкости со штрафом -3 против таблицы эффектов димерита.") } },

  /* ------------------------ Проверка на ошибки (05.10) ------------------------ */
  // Эликсиры слоя BS & Tobi без действия: кнопка давала только карточку в чат, без питья, токсичности и эффекта
  // (их автоматизация в config/alchemy-auto.mjs была недостижима). Источник — bs_items.py
  { op: "set", pack: "alchemy", name: "Церебральный эликсир", set: { "system.use.action": "drink" } },
  { op: "set", pack: "alchemy", name: "Эликсир Мец", set: { "system.use.action": "drink" } },
  { op: "set", pack: "alchemy", name: "Зелье берсерка", set: { "system.use.action": "drink" } },
  // Опечатки данных модуля BS & Tobi и извлечения из PDF
  { op: "set", pack: "recipes", name: "Чертёж: Скеллигский шлем", set: { "system.time": "6 часов" } },
  { op: "rename", pack: "recipes", from: "Улучшенное ествественное оружее", to: "Улучшенное естественное оружие" },
  // «Ламия» («Лорды и земли», стр. 14): урон в модуле пуст — кровотечение 100 % срабатывало только от бонуса Тел
  { op: "set", pack: "weapons", name: "Ламия", set: {
    "system.damage": "3d6+1", "system.accuracy": -1, "system.damageTypes": ["slashing"],
    "system.reliability": { value: 5, max: 5 } } },
  // Мутагены-«цвета» модуля — добыча чудовищ (вид не назван): цвет и папка по названию, пустое действие (чтобы не тратить
  // слот мутагена на заглушку) и понятный текст вместо «N/A»; какой именно мутаген — решает ведущий
  ...[["Красный мутаген", "red", "Красные"], ["Синий мутаген", "blue", "Синие"], ["Зеленый мутаген", "green", "Зелёные"]].map(([name, color, sub]) => ({
    op: "set", pack: "alchemy", name, set: {
      folder: ["Мутагены", sub, "Домашние правила"],
      "system.mutagen.color": color, "system.mutagen.minor": "", "system.use.action": "", "system.weight": 0.5, "system.concealment": "tiny",
      "system.effect": "Мутаген этого цвета, вид не назван: какой именно и что он даёт, решает ведущий (корник, стр. 251).",
      "system.description": p("Мутаген из добычи чудовища. Какой именно мутаген этого цвета и что он даёт, решает ведущий.") } })),
  // Вживлённые глифы знаков: отдельные светящиеся медальоны в цветах 5 знаков (без дубля с базовыми знаками)
  ...[["Аард", "blue"], ["Квен", "yellow"], ["Игни", "red"], ["Ирден", "purple"], ["Аксий", "green"]].map(([sign, color]) => ({
    op: "set", pack: "magic", name: `Вживлённый глиф: ${sign}`, set: { img: `icons/commodities/treasure/token-engraved-${color}-glowing.webp` } })),

  /* ---------------- «Том Хаоса»: сохранённые части и слот зачарования (09.10) ---------------- */
  // Чертежи мутаций требуют сохранённых голову, крылья и конечность — это части чудовищ, их срезают с туши
  ...PRESERVED.map(([name, img, text]) => ({
    op: "copy", pack: "components", from: "Кости животных", name, set: {
      img: `icons/commodities/${img}`, "system.cost": 150, "system.weight": 2, "system.availability": "rare",
      "system.source": { book: "Том Хаоса", page: "" }, "system.substance": "", "system.forage": { where: "", quantity: "", dc: 0 },
      "system.description": p(`${text} Компонент чертежей мутаций «Тома Хаоса»; часть срезают с туши чудовища и сохраняют до работы.`)
    } })),
  // Голова и конечность — у всех телесных чудовищ (не люди, не призраки и не элементали), крылья — у летающих
  { op: "loot", pack: "bestiary", where: m => BODILY.includes(m.system?.monsterClass), row: preservedRow("Сохранённая голова") },
  { op: "loot", pack: "bestiary", where: m => BODILY.includes(m.system?.monsterClass), row: preservedRow("Сохранённая конечность") },
  { op: "loot", pack: "bestiary", where: m => (m.system?.abilities ?? []).some(a => /^Пол[её]т/i.test(a.name ?? "")), row: preservedRow("Сохранённые крылья") },
  // Медвежья форма берсерка («Новые профессии», «Том магии Альзура», стр. 35): оружие выдаётся на время формы
  // (character/bear-form.mjs). «Сокрушающая сила» — свойство книги, в автоматике боя её нет: пометка в описании
  { op: "copy", pack: "weapons", from: "Когти (Истинная форма)", name: "Удар когтями (Медвежья форма)", set: {
    img: "icons/creatures/claws/claw-bear-paw-swipe-brown.webp", "system.damage": "4d6+5", "system.damageTypes": ["slashing"],
    "system.effects": [], "system.attackSpeed": 2, "system.source": { book: "Новые профессии", page: "" },
    "system.description": p("Берсерк в медвежьей форме: 4d6+5, Сокрушающая сила, 2 атаки за действие. «Острые когти» прибавляют половину уровня к урону и кровопускание.")
  } },
  { op: "copy", pack: "weapons", from: "Укус (Истинная форма)", name: "Укус (Медвежья форма)", set: {
    img: "icons/creatures/abilities/fangs-teeth-bite.webp", "system.damage": "8d6", "system.damageTypes": ["piercing"],
    "system.effects": [{ key: "bleeding", value: "75%", source: "" }], "system.attackSpeed": 1,
    "system.source": { book: "Новые профессии", page: "" },
    "system.description": p("Берсерк в медвежьей форме: 8d6, Сокрушающая сила, кровопускание 75%.")
  } },
  // Чертёж «Слот зачарования» (стр. 115): изделие — пустая ячейка усиления для предмета (crafting/enhancements.mjs, вид «slot»)
  { op: "copy", pack: "enhancements", from: "Руна «Чернобог»", name: "Слот зачарования", set: {
    img: "icons/commodities/gems/gem-faceted-diamond-blue.webp", "system.kind": "slot", "system.cost": 1368, "system.weight": 0,
    "system.availability": "rare", "system.source": { book: "Том Хаоса", page: "115" }, "system.weaponEffect": { key: "", value: "" },
    "system.effect": "Добавляет оружию или броне пустую ячейку усиления — для рун и глифов. Нужны полная надёжность (у брони — полная ПБ); больше трёх ячеек у предмета не бывает.",
    "system.description": p("Метеоритная сталь и дымная пыль, вплавленные в предмет: четыре часа работы и проверка Изготовления (СЛ 25) дают ему пустую ячейку усиления. В неё войдут только руны и глифы. У предмета должны быть полная надёжность или ПБ; больше трёх ячеек не бывает.")
  } },
  // «Маг огня» («Офир и Зеррикания», стр. 26–27): «Магические способности: 0» — опечатка книги (Энергия 5, ветви
  // магические); стартовая магия как у «Мага воды» той же книги — 6 заклинаний и 2 ритуала (решение 10.10)
  { op: "set", pack: "professions", name: "Маг огня", set: {
    "system.magicQuota.spell": 6, "system.magicQuota.ritual": 2,
    "system.magicAbilities": "6 заклинаний новичка, 2 ритуала новичка"
  } },
  // «Аристократ» («Лорды и земли», стр. 10): в модуле не было навыков, снаряжения и денег — по книге (PLAN 4.253).
  // Навыки: Внимание, 1 боевой, Обман, Образование, Внешний вид, Понимание людей, Лидерство, Убеждение, Верховая езда,
  // Этикет; снаряжение — 5 из 9; 200 × 2d6 крон
  { op: "set", pack: "professions", name: "Аристократ", set: {
    "system.skills": ["awareness", "deceit", "education", "grooming", "perception", "leadership", "persuasion", "riding", "etiquette"],
    "system.skillChoices": [{ label: "Боевой навык (выберите 1)", count: 1,
      options: ["melee", "brawling", "staffSpear", "smallBlades", "swordsmanship", "athletics", "crossbow", "archery"] }],
    "system.gear": "Эсбода, Модная одежда, Лошадь, Невидимые чернила, Дневник/гроссбух, Набор для макияжа, Духи/одеколон, Потайной карман, Письменные принадлежности (выберите 5)",
    "system.gearChoice": { count: 5, options: ["Эсбода", "Модная одежда", "Лошадь", "Невидимые чернила", "Дневник/гроссбух",
      "Набор для макияжа", "Духи/одеколон", "Потайной карман", "Письменные принадлежности"] },
    "system.startingMoney": 200
  } },
  { op: "deep", set: {}, where: o => o?.key === "aristocrat" && typeof o.description === "string" && o.description.includes(ARISTOCRAT_STUB),
    fix: o => { o.description = o.description.replace(ARISTOCRAT_STUB, ARISTOCRAT_KIT); } },

  /* ------------------------ Проход по текстам: данные (PLAN 4.270, 30.11) ------------------------ */
  // «Эльфский зефар» — лук с четырьмя плечами, а в данных был посохом (категория, навык, иконка и папка Старшего Народа)
  { op: "set", pack: "weapons", name: "Эльфский зефар", set: {
    img: "icons/weapons/bows/bow-ornamental-gold-blue.webp",
    "system.category": "bow", "system.skill": "archery", folder: ["Луки", "Старший Народ"]
  } },
  // Опечатки в названиях компонентов (добыча Василиска и Песчаного червя ссылается на них по имени)
  { op: "rename", pack: "components", from: "Хвостовые перья васислиска", to: "Хвостовые перья василиска" },
  { op: "rename", pack: "components", from: "Крылья песчанного червя", to: "Крылья песчаного червя" },
  // «Блод берберки» (слой BS & Tobi) — дубль «Плода берберки» из корника: ссылки ведём на корник, дубль убираем
  { op: "deep", set: { documentUuid: "Compendium.vedmak.components.Item.Pgfb8g4ZsXQZGV5G", name: "Плод берберки",
    img: "systems/vedmak/assets/fan/components/c-berbercane.webp" },
    where: o => o?.documentUuid === "Compendium.vedmak.components.Item.NpQeUby2kOslKHNm" },
  { op: "deep", set: {}, where: o => typeof o?.content === "string" && o.content.includes("{Блод берберки}"),
    fix: o => { o.content = o.content.split("{Блод берберки}").join("{Плод берберки}"); } },
  { op: "remove", pack: "components", name: "Блод берберки" },

  /* ------------------------------ Расы и профессии: арт Гвинта ------------------------------ */
  { op: "set", pack: "races", name: "Высший вампир", set: { img: "systems/vedmak/assets/fan/people/art-race-high-vampire.webp" } },
  { op: "set", pack: "professions", name: "Странствующий рыцарь", set: { img: "systems/vedmak/assets/fan/people/art-prof-knight-errant.webp" } },

  /* ------ Бестиарий: арт Гвинта ------ */
  { op: "set", pack: "bestiary", name: "Касглидд", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/kasglidd.webp" } },
  { op: "set", pack: "bestiary", name: "Касглидд (великий)", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/kasglidd-velikii.webp" } },
  { op: "set", pack: "bestiary", name: "Краб", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/krab.webp" } },
  { op: "set", pack: "bestiary", name: "Черепаха", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/cherepakha.webp" } },
  { op: "set", pack: "bestiary", name: "Слон", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/slon.webp" } },
  { op: "set", pack: "bestiary", name: "Хирикка", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/khirikka.webp" } },
  { op: "set", pack: "bestiary", name: "Рабочий", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/rabochii.webp" } },
  { op: "set", pack: "bestiary", name: "Рыба", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/ryba.webp" } },
  { op: "set", pack: "bestiary", name: "Страус", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/straus.webp" } },
  { op: "set", pack: "bestiary", name: "Верблюд", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/verbliud.webp" } },
  { op: "set", pack: "bestiary", name: "Зебра", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/zebra.webp" } },
  { op: "set", pack: "bestiary", name: "Лев", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/lev.webp" } },
  { op: "set", pack: "bestiary", name: "Носорог", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/nosorog.webp" } },
  { op: "set", pack: "bestiary", name: "Мари Львид", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/mari-lvid.webp" } },
  { op: "set", pack: "bestiary", name: "Мари Львид (великий)", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/mari-lvid-velikii.webp" } },
  { op: "set", pack: "bestiary", name: "Мари Львид (тело)", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/mari-lvid-telo.webp" } },
  { op: "set", pack: "bestiary", name: "Мари Львид (голова)", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/mari-lvid-golova.webp" } },
  { op: "set", pack: "bestiary", name: "Ведьмак школы Медведя", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/vedmak-shkoly-medvedia.webp" } },
  { op: "set", pack: "bestiary", name: "Наемник - Ведьмак школы Медведя", set: { img: "systems/vedmak/assets/fan/bestiary/gwent/naemnik-vedmak-medvedia.webp" } },

  /* ------ Уникальные значки: татуировки и дубли ------ */
  { op: "set", pack: "magic", name: "Порча обжорства", set: { img: "icons/consumables/food/bowl-ribs-meat-rice-mash-brown-white.webp" } },
  { op: "set", pack: "armor", name: "Латы школы Улитки", set: { img: "icons/equipment/chest/breastplate-layered-grey.webp" } },
  ...[
    // Очень простые
    ["Татуировка «Пустая темница»", "icons/commodities/currency/coin-embossed-crown-gold.webp"],
    ["Татуировка «Лекарь»", "icons/skills/wounds/anatomy-organ-heart-red.webp"],
    ["Татуировка «Полная корзина»", "icons/containers/bags/coinpouch-gold-red.webp"],
    ["Татуировка «Случайный предатель»", "icons/skills/melee/blade-tip-chipped-blood-red.webp"],
    ["Татуировка «Всадник»", "icons/environment/creatures/horse-brown.webp"],
    ["Татуировка «Ремесленник»", "icons/skills/trades/smithing-tongs-metal-red.webp"],
    ["Татуировка «Сапер»", "icons/environment/traps/saw-steel.webp"],
    ["Татуировка «Завсегдатай»", "icons/consumables/drinks/alcohol-beer-stein-wooden-brown.webp"],
    ["Татуировка «Авантюрист»", "icons/environment/settlement/building-rubble.webp"],
    ["Татуировка «Нищета»", "icons/containers/bags/coinpouch-leather-grey.webp"],
    // Простые
    ["Татуировка «Самаритянин»", "icons/skills/social/diplomacy-offering-ritual.webp"],
    ["Татуировка «Преступник»", "icons/sundries/misc/key-ornate-iron-black.webp"],
    ["Татуировка «Расизм»", "icons/skills/melee/weapons-crossed-swords-black.webp"],
    ["Татуировка «Барбак»", "icons/creatures/abilities/mouth-teeth-rows-white.webp"],
    ["Татуировка «Солдат»", "icons/equipment/shield/heater-steel-sword-yellow-black.webp"],
    ["Татуировка «Путешественник»", "icons/environment/settlement/city-entrance.webp"],
    ["Татуировка «Герой»", "icons/environment/settlement/castle-gatehouse.webp"],
    ["Татуировка «Оглушитель»", "icons/skills/melee/strike-hammer-destructive-blue.webp"],
    ["Татуировка «Скиммер»", "icons/sundries/misc/key-ring-gold.webp"],
    ["Татуировка «Детектив»", "icons/magic/perception/orb-crystal-ball-scrying.webp"],
    // Средние
    ["Татуировка «Подонок»", "icons/commodities/currency/coin-engraved-jolly-roger-gold.webp"],
    ["Татуировка «Рикошет»", "icons/skills/ranged/arrow-barbed-flying-gray.webp"],
    ["Татуировка «Наемный меч»", "icons/commodities/currency/coin-embossed-sword-copper.webp"],
    ["Татуировка «Полиглот»", "icons/sundries/books/book-open-brown-black.webp"],
    ["Татуировка «Мутант»", "icons/consumables/potions/bottle-conical-corked-labeled-skull-poison-green.webp"],
    ["Татуировка «Националист»", "icons/equipment/head/crown-gold-red.webp"],
    ["Татуировка «Тень»", "icons/equipment/head/mask-plague-leather-brown.webp"],
    ["Татуировка «Наркотик»", "icons/tools/laboratory/bowl-powder-purple.webp"],
    ["Татуировка «Удачливый..?»", "icons/sundries/gaming/card-game-pink.webp"],
    ["Татуировка «Инвестор»", "icons/environment/settlement/city-hall.webp"],
    // Сложные
    ["Татуировка «Исполнитель»", "icons/tools/instruments/bell-gold.webp"],
    ["Татуировка «Командир»", "icons/sundries/gaming/chess-king-gray.webp"],
    ["Татуировка «Нейтрал»", "icons/sundries/misc/hourglass-wood.webp"],
    ["Татуировка «Экзорцист»", "icons/creatures/magical/spirit-undead-ghost-blue.webp"],
    ["Татуировка «Железный желудок»", "icons/consumables/food/cooked-grilled-ham-hock-glazed-brown.webp"],
    ["Татуировка «В яблочко»", "icons/skills/ranged/target-bullseye-archer-orange.webp"],
    ["Татуировка «Друг зверей»", "icons/environment/creatures/horse-white.webp"],
    ["Татуировка «Огнестойкий»", "icons/magic/fire/barrier-wall-flame-ring-blue.webp"],
    ["Татуировка «Милосердный»", "icons/skills/social/diplomacy-peace-alliance.webp"],
    ["Татуировка «Выживший»", "icons/magic/perception/eye-ringed-glow-angry-large-red.webp"],
    // Очень сложные
    ["Татуировка «Мститель»", "icons/creatures/reptiles/dragon-winged-blue.webp"],
    ["Татуировка «Зазывала»", "icons/commodities/currency/coin-embossed-ruby-gold.webp"],
    ["Татуировка «Живой щит»", "icons/equipment/shield/heater-embossed-gold.webp"],
    ["Татуировка «Стратег»", "icons/sundries/gaming/chess-knight-white.webp"],
    ["Татуировка «Тренер»", "icons/skills/melee/weapons-crossed-poleaxes-white.webp"],
    ["Татуировка «Честный»", "icons/skills/social/diplomacy-unity-alliance.webp"],
    ["Татуировка «Арсен Люпен»", "icons/commodities/gems/gem-cut-faceted-princess-purple.webp"],
    ["Татуировка «Перо»", "icons/commodities/materials/feather-curled-white.webp"],
    ["Татуировка «Сильнее, чем хаос»", "icons/consumables/potions/bottle-round-corked-orante-red.webp"],
    ["Татуировка «Устойчивость»", "icons/creatures/unholy/demon-female-succubus-orange.webp"],
    // Легендарные
    ["Татуировка «Одиночка»", "icons/environment/wilderness/altar-hidden.webp"],
    ["Татуировка «Посланник»", "icons/sundries/documents/document-sealed-beige-red.webp"],
    ["Татуировка «Справедливый»", "icons/creatures/reptiles/dragon-horned-blue.webp"],
    ["Татуировка «Смерть... Жизнь?»", "icons/magic/death/grave-tombstone-glow-teal.webp"],
    ["Татуировка «Дипломат»", "icons/skills/social/diplomacy-handshake-yellow.webp"],
    ["Татуировка «Пацифист»", "icons/skills/social/peace-luck-insult.webp"],
    ["Татуировка «Благословенный Герой»", "icons/equipment/head/crown-gold-blue.webp"],
    ["Татуировка «Кающийся»", "icons/magic/control/debuff-chains-blue.webp"],
    ["Татуировка «Ловец»", "icons/equipment/hand/gauntlet-armored-black.webp"],
    ["Татуировка «Умный как Дьявол»", "icons/creatures/unholy/demon-horned-winged-laughing.webp"]
  ].map(([name, img]) => ({ op: "set", pack: "gear", name, set: { img } })),

  /* ======================== Полный аудит 2 238 предметов (PLAN 4.297, v4.15.0) ======================== */

  /* --- Оружие: битые поля, недостающие эффекты/моды, дубликаты, папки Старшего Народа, иконки и описания --- */
  { op: "set", pack: "weapons", name: "Скрытый вес", set: { "system.availability": "common" } },
  /* --- Аудит корника (PLAN 4.305): эррата стр. 92 — «Телекоммуникатор» редкий (Р), не уникальный --- */
  { op: "set", pack: "gear", name: "Телекоммуникатор", set: { "system.availability": "rare" } },
  { op: "remove", pack: "weapons", name: "Клинок Видеолана", into: "Клинок из Вироледы" },
  { op: "set", pack: "weapons", name: "Клинок из Вироледы", set: {
    "system.hands": 2, "system.attackSpeed": 1, "system.availability": "unique", "system.source.page": "1",
    "system.description": p("Знаменитый клинок туссентской и нильфгаардской работы из Вироледы: отравлен и отточен так, что раны от него не затягиваются.")
      + p("<b>Свойства.</b> Отравляющее (30%) — при уроне с шансом 30% отравляет. Кровопускающее (30%) — при уроне с шансом 30% вызывает кровотечение. Сбалансированное — место критического ранения 2d6+2; при прицельной атаке тяжесть 1d6+1.")
  } },
  { op: "set", pack: "weapons", name: "Посох управителя", set: {
    "system.mods": [{ target: "bonus.hp", value: 25 }], "system.relic": true, "system.availability": "unique"
  }, fix: d => addEffect(d, "focus", "5") },
  { op: "set", pack: "weapons", name: "Посох дикой охоты", set: {
    "system.relic": true, "system.availability": "unique"
  }, fix: d => addEffect(d, "focus", "3") },
  { op: "set", pack: "weapons", name: "Снежная буря", set: {
    "system.category": "staff", folder: ["Посохи", "Домашние правила"], "system.relic": true, "system.availability": "unique"
  }, fix: d => addEffect(d, "focus", "5") },
  { op: "set", pack: "weapons", name: "Пожиратель крови", set: {
    "system.category": "axe", folder: ["Топоры", "Домашние правила"], "system.relic": true, "system.availability": "unique"
  }, fix: d => addEffect(d, "focus", "4") },
  { op: "set", pack: "weapons", name: "Звезда смерти", set: {
    "system.relic": true, "system.availability": "unique"
  }, fix: d => addEffect(d, "stun", "-2") },
  { op: "set", pack: "weapons", name: "Призрачный клинок", set: {}, fix: d => addEffect(d, "greaterFocus") },
  { op: "set", pack: "weapons", name: "Древний меч вранов", set: {
    "system.mods": [{ target: "bonus.hp", value: 25 }]
  }, fix: d => addEffect(d, "greaterFocus", "магия огня") },
  { op: "set", pack: "weapons", name: "Коса", set: { "system.attackSpeed": 1 }, fix: d => addEffect(d, "grappling") },
  { op: "set", pack: "weapons", name: "Серп друида", set: { "system.attackSpeed": 1 }, fix: d => addEffect(d, "grappling") },
  { op: "set", pack: "weapons", name: "Человеколов", set: {}, fix: d => addEffect(d, "grappling") },
  { op: "set", pack: "weapons", name: "Кнут", set: { "system.attackSpeed": 1 }, fix: d => addEffect(d, "grappling") },
  ...["Ведьмачий протез (Рука)", "Ведьмачий протез (Нога)"].map(name => ({
    op: "set", pack: "weapons", name, set: {
      "system.hands": 0, "system.weight": 2, "system.availability": "unique", "system.reliability": { value: 15, max: 15 }
    }
  })),
  { op: "set", pack: "weapons", name: "Кастет", set: { img: "icons/weapons/fist/claw-gauntlet-gray.webp" } },
  { op: "set", pack: "weapons", name: "Утяжелённая сеть", set: { "system.range": "4 м" } },
  { op: "set", pack: "weapons", name: "Жезл изгнания", set: { "system.damageTypes": ["bludgeoning"] } },
  { op: "set", pack: "weapons", name: "Лопата ключника", set: {
    "system.damageTypes": ["slashing", "piercing", "bludgeoning"], "system.relic": true, "system.availability": "unique"
  } },
  { op: "set", pack: "weapons", name: "Дубинка", set: { "system.attackSpeed": 1, "system.weight": 1, "system.cost": 50, "system.concealment": "small" } },
  ...["Вилы", "Протазан", "Дага"].map(name => ({ op: "set", pack: "weapons", name, set: { "system.attackSpeed": 1 } })),
  { op: "set", pack: "weapons", name: "Пастуший посох", set: { "system.attackSpeed": 1, "system.range": "Тел×2 м" } },
  { op: "set", pack: "weapons", name: "Кинжал из кровавого камня", set: { "system.availability": "rare" } },
  { op: "set", pack: "weapons", name: "Отравленный коготь гарпии", set: { "system.range": "Тел×4 м" } },
  ...["Арондит", "Белый хлад", "Медвежий коготь"].map(name => ({
    op: "set", pack: "weapons", name, set: { "system.relic": true, "system.availability": "unique" }
  })),
  { op: "set", pack: "weapons", name: "Клинок из Тир Тохаира", set: {
    "system.description": p("Гномы Тир Тохаира начали ковать мечи за много веков до того, как эльфы высадились на Континенте. Столь долгий опыт пошёл им на пользу. Клинки из Тир Тохаира длинные и острые, словно бритва, и по всей длине покрыты тончайшими гномьими письменами.")
  } },
  { op: "set", pack: "weapons", name: "Краснолюдский тяжёлый арбалет", set: {
    "system.description": p("Мы, краснолюды, будем посильнее людей. Может, мы и ниже, чем люди и эльфы, но уж точно крепче. Краснолюдский арбалет создан как раз с учётом нашей силушки — когда мы их продаём людям и эльфам, приходится ещё и рычаг им впаривать, чтобы натянуть могли.")
  } },
  { op: "set", pack: "weapons", name: "Стальной ведьмачий меч", set: {
    "system.description": p("Ведьмачий стальной меч, выкованный из метеоритной стали для сражений с людьми, зверями и чудовищами, не уязвимыми к серебру.")
  } },
  { op: "set", pack: "weapons", name: "Серебряный ведьмачий меч", set: {
    "system.description": p("Стальной сердечник, покрытый толстым слоем серебра: главное оружие ведьмака против чудовищ, чувствительных к этому металлу.")
  } },
  { op: "set", pack: "weapons", name: "Кирка", set: {
    "system.description": p("Рудничная кирка с заострённым стальным обухом. В руках отчаянного шахтёра или крестьянина способна пробить шлем.")
  } },
  // Все 19 видов оружия Старшего Народа (корник стр. 83) в папке «Старший Народ» вместо «Людей»
  { op: "each", pack: "weapons",
    where: d => d.system?.source?.book === "Корник" && /^8[34]$/.test(String(d.system?.source?.page)) && Array.isArray(d.folder) && d.folder.at(-1) === "Людей",
    fix: d => { d.folder = [...d.folder.slice(0, -1), "Старший Народ"]; } },

  /* --- Броня и усиления: вес, иконки, описания, Старший Народ, цена/слоты/сопротивления --- */
  { op: "set", pack: "armor", name: "Кости неверных", set: {
    img: "icons/equipment/chest/breastplate-banded-steel-studded.webp",
    "system.weight": 15, "system.availability": "unique", "system.relic": true,
    "system.description": p("Мрачный комплект средней брони из скреплённых костей и тёмной стали, закрывающий всё тело от головы до ног и сдерживающий удары любого холодного оружия.")
  } },
  { op: "set", pack: "armor", name: "Доспехи короля дикой охоты", set: {
    img: "icons/equipment/chest/breastplate-collared-steel-grey.webp",
    "system.availability": "unique", "system.relic": true,
    "system.description": p("Массивные чернёные латы короля Дикой Охоты с шипастыми наплечниками и шлемом в виде черепа. Почти непробиваемы для обычного оружия, но чудовищно тяжелы.")
  } },
  { op: "set", pack: "armor", name: "Доспехи дикой охоты", set: {
    "system.availability": "unique",
    "system.description": p("Тёмные пластинчатые доспехи всадников Дикой Охоты из народа Aen Elle, закрывающие всё тело и гасящие удары холодного оружия.")
  } },
  { op: "set", pack: "armor", name: "Доспехи военачальника дикой охоты", set: {
    "system.availability": "unique",
    "system.description": p("Усиленные тяжёлые латы полководцев Дикой Охоты, выкованные по технологиям Aen Elle: при высочайшей защите они удивительно мало стесняют движения.")
  } },
  { op: "set", pack: "armor", name: "Хиндарсфьяльский тяжёлый доспех", set: {
    "system.description": p("Пару раз всего я на островах Скеллиге бывал. Давным-давно на Хиндарсфьялле посещал храм Фрейи. Снаружи там торчали мечники в совершенно чудовищной броне: тяжёлая кольчуга до колена, кожаная куртка под ней и дублёная кожа сверху, и толстый такой широкий пояс. Думаю, удар алебарды эта дрянь точно выдержит.")
  } },
  { op: "set", pack: "armor", name: "Стёганые штаны", set: {
    "system.description": p("По сути, гамбезон для ног. Не пропустит небольшой клинок, но я бы не стал слишком сильно на такую броню полагаться. А вот над гульфиком можно изрядно поржать.")
  } },
  { op: "set", pack: "armor", name: "Хиндарсфьяльские тяжёлые шоссы", set: {
    "system.description": p("В состав тяжёлого хиндарсфьяльского доспеха входят шоссы. По сути, кольчужные штаны. Крепкие. Большинство даже не заморачиваются напяливать на ноги тяжёлую броню, но в данном случае кольчужная броня неплоха. И при этом она очень гибкая.")
  } },
  { op: "set", pack: "armor", name: "Стальной баклер", set: {
    "system.description": p("Баклер — это такой маленький щит. Всего около фута в ширину, но им можно парировать удар клинка.")
  } },
  { op: "set", pack: "armor", name: "Низушечий защитный дублет", set: {
    "system.effectsText": "Выглядит как обычный дублет; распознать броню — Внимание СЛ 20."
  } },
  { op: "set", pack: "armor", name: "Броня скоя’таэля", set: {
    "system.effectsText": "+2 к проверкам Скрытности в дикой местности."
  } },
  { op: "set", pack: "armor", name: "Драгунская броня гномьей работы", set: {
    "system.effectsText": "+2 к проверкам Верховой езды верхом на лошади."
  } },
  { op: "set", pack: "armor", name: "Скелетная павеза", set: {
    "system.effectsText": "Полное укрытие. Атака должна нанести урон больше надёжности павезы; каждый раз при уроне надёжность −1.",
    "system.availability": "rare"
  } },
  { op: "each", pack: "armor",
    where: d => d.system?.source?.book === "Корник" && /^8[34]$/.test(String(d.system?.source?.page)) && Array.isArray(d.folder) && d.folder.at(-1) === "Людей",
    fix: d => { d.folder = [...d.folder.slice(0, -1), "Старший Народ"]; } },

  { op: "set", pack: "enhancements", name: "Серебрение 10 или менее стрел", set: { "system.weight": 0.2 } },
  { op: "set", pack: "enhancements", name: "Серебрение одноручного оружия", set: { "system.cost": 240, "system.weight": 0.5 } },
  { op: "set", pack: "enhancements", name: "Камуфляж", set: { "system.cost": 50, "system.weight": 0.5 } },
  { op: "set", pack: "enhancements", name: "Глиф укрепления", set: { "system.sp": 3 } },
  { op: "set", pack: "enhancements", name: "Глиф сопротивления", set: { "system.resistances": ["elemental"] } },
  { op: "set", pack: "enhancements", name: "Шипы", set: { "system.source.book": "Компендиум BS & Tobi" } },
  { op: "set", pack: "enhancements", name: "Облегчение", set: { "system.source.book": "Компендиум BS & Tobi" } },
  { op: "set", pack: "enhancements", name: "Кольчужное", set: { "system.description": p("Кольчужные накладки для усиления уязвимых мест брони (+3 ПБ, сопротивление дробящему и режущему урону).") } },
  { op: "set", pack: "enhancements", name: "Краснолюдское", set: { "system.description": p("Накладки из махакамской стали краснолюдской работы (+5 ПБ, сопротивление режущему и колющему урону).") } },
  { op: "set", pack: "enhancements", name: "Стальное", set: { "system.description": p("Стальные усиливающие пластины (+4 ПБ, сопротивление режущему и колющему урону).") } },
  { op: "set", pack: "enhancements", name: "Клёпаная кожа", set: { "system.description": p("Накладки из кожи с металлическими заклёпками (+2 ПБ, сопротивление режущему урону).") } },
  { op: "rename", pack: "enhancements", from: "Рунное слово: Размещение", to: "Рунное слово: Умиротворение" },
  { op: "rename", pack: "enhancements", from: "Рунное слово: Стригущий", to: "Рунное слово: Рассечение" },

  /* --- Снаряжение: протезы, болты скорпио, фокусы, повозки, дубликаты, названия, категории, трофеи и иконки --- */
  { op: "set", pack: "gear", name: "Простой протез", set: {
    "system.category": "prosthetic", img: "icons/equipment/hand/gauntlet-simple-leather-brown-gold.webp"
  } },
  { op: "set", pack: "gear", name: "Качественный протез", set: {
    "system.category": "prosthetic", img: "icons/equipment/hand/gauntlet-armored-leather-brown.webp"
  } },
  ...["Волшебный протез (Нога)", "Волшебный протез (Рука)"].map(name => ({
    op: "set", pack: "gear", name, set: {
      "system.category": "prosthetic", "system.concealment": "none", "system.availability": "unique",
      "system.effect": "Конечность сохраняет полную подвижность и функции; любое снижение Скор сводится на нет. Нельзя использовать для направления Хаоса. Атаки по протезу считаются атаками по владельцу.",
      "system.description": p("Высокое качество изготовления, прочные материалы, анатомичная конструкция и простые чары позволяют этому протезу выдерживать сильные удары и выполнять сложные движения.")
        + p("<b>Эффект:</b> при ношении волшебного протеза конечность сохраняет полную подвижность и функции, а любое снижение Скор сводится на нет. Протез нельзя использовать для направления Хаоса. Любая атака, направленная против протеза, считается атакой по его владельцу.")
    }
  })),
  ...["Протез-проводник (Нога)", "Протез-проводник (Рука)"].map(name => ({
    op: "set", pack: "gear", name, set: {
      "system.category": "prosthetic", "system.focus": 2, "system.concealment": "none", "system.availability": "unique",
      "system.effect": "Полная подвижность и функции; любое снижение Скор сводится на нет. Направляет Хаос: Фокусирующее (2) и Улучшенное фокусирующее. Атаки по протезу считаются атаками по владельцу.",
      "system.description": p("Созданный Барендом Ансельбергом и Элганом из Вердена, протез-проводник стал кульминацией исследований Баренда в области протезирования, воплощённых на практике с помощью магических теорий Элгана. Несмотря на изящество и силу фокуса, он не подошёл для исходной цели — создания протеза для ведьмаков, но с тех пор изготавливается для магов.")
        + p("<b>Эффект:</b> при ношении протеза-проводника конечность сохраняет полную подвижность и функции, а любое снижение Скор сводится на нет. Протез позволяет направлять Хаос через вырезанные по всей его длине магические знаки, инкрустированные оптима матер и пятой эссенцией, и действует как Фокусирующее (2) со свойством «Улучшенное фокусирующее». Любая атака по протезу считается атакой по его владельцу.")
    }
  })),
  { op: "set", pack: "gear", name: "Протез из дерева Древнего Лешего", set: { "system.focus": 1 } },
  { op: "set", pack: "gear", name: "Стандартный болт скорпио", set: { "system.category": "ammo" } },
  { op: "set", pack: "gear", name: "Разрушающий болт скорпио", set: {
    "system.category": "ammo", "system.effect": "Болт для скорпио. Разрушающее.", "system.description": p("Болт для скорпио. Разрушающее.")
  } },
  { op: "set", pack: "gear", name: "Бронебойный болт скорпио", set: {
    "system.category": "ammo", "system.effect": "Болт для скорпио. Пробивающее броню.", "system.description": p("Болт для скорпио. Пробивающее броню.")
  } },
  { op: "set", pack: "gear", name: "Серебряный боеприпас", set: { folder: ["Боеприпасы"] } },
  { op: "set", pack: "gear", name: "Гавенкарский разбрызгивающий", set: {
    folder: ["Боеприпасы"], "system.effect": "После попадания результат атаки +3; СЛ стабилизации критического ранения +3."
  } },
  { op: "set", pack: "gear", name: "Инструменты для шитья Пряхи", set: {
    "system.focus": 2, "system.category": "valuable", folder: ["Ценности и диковины", "Домашние правила"],
    "system.effect": "Фокус (2), +2 к Проведению ритуалов (2 раза за встречу). Вышитое изображение позволяет говорить в разуме коснувшегося или его устами."
  } },
  { op: "set", pack: "gear", name: "Кукла Кухарки", set: {
    "system.focus": 2, "system.category": "valuable", folder: ["Ценности и диковины", "Домашние правила"],
    "system.effect": "Фокус (2), +2 к Сотворению заклинаний (2 раза за встречу). Час сосредоточения — причинить боль или прошептать цели через куклу."
  } },
  { op: "set", pack: "gear", name: "Деревянная ложка О’Дима", set: {
    "system.focus": 5, "system.category": "valuable", folder: ["Ценности и диковины", "Домашние правила"],
    "system.effect": "Фокус (5), +2 к Сотворению заклинаний, Наведению порчи и Проведению ритуалов; 1 раз за встречу — автоматический успех без броска."
  } },
  { op: "set", pack: "gear", name: "Ожерелье из ушей Шептухи", set: {
    "system.focus": 2,
    "system.effect": "Фокус (2), +2 к Наведению порчи (2 раза за встречу). Действием позволяет подслушать разговор рядом с заранее подложенным ухом."
  } },
  // 8 дубликатов снаряжения BS & Tobi (с перенаправлением UUID в таблицах генераторов)
  { op: "remove", pack: "gear", name: "Белый гуль", into: "Белая чайка" },
  { op: "remove", pack: "gear", name: "Бык", into: "Вол" },
  { op: "remove", pack: "gear", name: "Кожаные конские доспехи", into: "Кожаные доспехи" },
  { op: "remove", pack: "gear", name: "Кольчужные конские доспехи", into: "Кольчужные доспехи" },
  { op: "remove", pack: "gear", name: "Эльфийский инструмент", into: "Эльфский инструмент" },
  { op: "remove", pack: "gear", name: "Миниатюрный стол битвы", into: "Маленький стол войны" },
  { op: "set", pack: "gear", name: "Маленький стол войны", set: {
    "system.description": p("Стол с деревянными фигурками для разбора предстоящего боя. Раз в день, потратив полчаса на расстановку, вы можете проверить Тактику со СЛ 16 и задать ведущему до 3 вопросов (по одному за каждые 2 пункта сверх СЛ):")
      + "<ul><li>Каким будет первый ход врагов?</li><li>Насколько сильны или слабы враги по сравнению с нами?</li><li>Сколько врагов в ближайшем бою?</li><li>Какую тактику предпочтут враги?</li><li>Есть ли у врагов тайное преимущество или засада?</li><li>Какие укрытия и особенности местности можно использовать?</li></ul>"
  } },
  { op: "remove", pack: "gear", name: "Пара скоб", into: "Пара кронштейнов" },
  { op: "remove", pack: "gear", name: "Дополнительное место", into: "Дополнительная койка" },
  // 4 повозки: вес 0 (чтобы не давать −80..−160 перегруза владельцу) + чистый перевод параметров
  { op: "set", pack: "gear", name: "Эльфский гэдвх", set: {
    "system.weight": 0, "system.effect": "Управление −1; скорость животных −3; ПЗ 60; вес 400 кг; мест: 3; слотов улучшений: 5; рабочих мест: 0.",
    "system.description": p("Мест: 3 · Слотов улучшений: 5 · Рабочих мест: 0 · Вес фургона: 400 кг.") + p("Управление −1, скорость животных −3, ПЗ 60.")
  } },
  { op: "set", pack: "gear", name: "Фургон торговца", set: {
    "system.weight": 0, "system.effect": "Управление −1; скорость животных −3; ПЗ 60; вес 400 кг; мест: 1; слотов улучшений: 3; рабочих мест: 0.",
    "system.description": p("Мест: 1 · Слотов улучшений: 3 · Рабочих мест: 0 · Вес фургона: 400 кг.") + p("Управление −1, скорость животных −3, ПЗ 60.")
  } },
  { op: "set", pack: "gear", name: "Военный фургон", set: {
    "system.weight": 0, "system.effect": "Управление −2; скорость животных −5; ПЗ 100; вес 800 кг; мест: 0; слотов улучшений: 4; рабочих мест: 0.",
    "system.description": p("Мест: 0 · Слотов улучшений: 4 · Рабочих мест: 0 · Вес фургона: 800 кг.") + p("Управление −2, скорость животных −5, ПЗ 100.")
  } },
  { op: "rename", pack: "gear", from: "Пастушья хижина на колесах", to: "Пастушья хижина на колёсах" },
  { op: "set", pack: "gear", name: "Пастушья хижина на колёсах", set: {
    "system.weight": 0, "system.effect": "Управление −2; скорость животных −5; ПЗ 80; вес 600 кг; мест: 4; слотов улучшений: 2; рабочих мест: 0.",
    "system.description": p("Мест: 4 · Слотов улучшений: 2 · Рабочих мест: 0 · Вес фургона: 600 кг.") + p("Управление −2, скорость животных −5, ПЗ 80.")
  } },
  // Категории, названия, скрытность, пустые описания и перепутанные иконки снаряжения
  { op: "set", pack: "gear", name: "Жареные картофельные дольки", set: { "system.category": "food", folder: ["Еда и питьё"], "system.cost": 3, "system.weight": 0.2 } },
  { op: "rename", pack: "gear", from: "Камамбери (сыр)", to: "Камамбер (сыр)" },
  { op: "set", pack: "gear", name: "Камамбер (сыр)", set: { "system.category": "food", folder: ["Еда и питьё"], "system.cost": 8, "system.weight": 0.3 } },
  { op: "set", pack: "gear", name: "Стальное покрытие", set: {
    "system.category": "mount", folder: ["Скакуны и транспорт", "Животные и повозки"],
    "system.effect": "Полное укрытие (20 ПБ) для находящихся внутри фургона; не увеличивает ПБ самого транспорта. +20 к весу фургона."
  } },
  { op: "set", pack: "gear", name: "Кулон от проклятий", set: {
    "system.category": "valuable", folder: ["Ценности и диковины", "Магический рынок"],
    "system.effect": "Пока кулон надет, действующие на носителя порчи приостановлены (длительность чар — 1 неделя). Если к концу срока не снять все порчи, кулон ломается и накладывает проклятия на всех в 2 м."
  } },
  { op: "set", pack: "gear", name: "Крестьянская лопата", set: { "system.category": "general", folder: ["Стандартное снаряжение"] } },
  { op: "rename", pack: "gear", from: "Ривийский херес", to: "Ривийский крик" },
  { op: "set", pack: "gear", name: "Ривийский крик", set: { "system.effect": "Стойкость СЛ 8 или зависимость от алкоголя." } },
  { op: "rename", pack: "gear", from: "Реданский желудевая", to: "Реданская желудёвая" },
  { op: "rename", pack: "gear", from: "Вино \"Душевный Гийома Дюбуа\"", to: "Душевное вино Гийома Дюбуа" },
  { op: "rename", pack: "gear", from: "Ист Ист", to: "Эст-Эст" },
  { op: "rename", pack: "gear", from: "Великолепие", to: "Эрвелюце", exact: true },
  { op: "rename", pack: "gear", from: "Молоко (козлиное)", to: "Молоко (козье)" },
  { op: "rename", pack: "gear", from: "Замок Мон-Вальжан", to: "Шато Мон-Вальжан" },
  { op: "set", pack: "gear", name: "Шато Мон-Вальжан", set: { "system.cost": 8 } },
  { op: "set", pack: "gear", name: "Краснолюдский спирт", set: {
    "system.description": p("Крепкий спирт краснолюдской перегонки. Идёт как забористая выпивка и как основа для алхимических составов.")
  } },
  { op: "set", pack: "gear", name: "Лунный осколок", set: {
    "system.effect": "Ритуальный реагент («Том Хаоса»).",
    "system.description": p("Редкий магический кристалл, используемый в сложных ритуалах и некромантии («Туман прошлого», «Синтез Кадфана», «Синий сон Ханмарвина»).")
  } },
  { op: "set", pack: "gear", name: "Портальные врата", set: { "system.concealment": "none" } },
  { op: "set", pack: "gear", name: "Плащ с карманами", set: { "system.concealment": "large" } },
  { op: "set", pack: "gear", name: "Фальшивая монета", set: {
    "system.cost": 0.1, "system.effect": "Распознать подделку — Внимание или Торговля СЛ 15. Цена — 10 крон за 100 шт."
  } },
  ...["Зачарованный амулет (1 заклинание)", "Зачарованный амулет (2 заклинания)", "Зачарованный амулет (3 заклинания)", "Зачарованный амулет (4 заклинания)"].map(name => ({
    op: "set", pack: "gear", name, set: { "system.weight": 0.1, "system.concealment": "tiny" }
  })),
  { op: "set", pack: "gear", name: "Трофей: Брукса", set: { "system.availability": "rare" } },
  { op: "each", pack: "gear", where: d => d.name.startsWith("Трофей:"), fix: d => {
    d.system.concealment = "none";
    if (!d.system.effect) d.system.effect = String(d.system.description ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  } },
  { op: "set", pack: "gear", name: "Яблочный сок", set: { img: "systems/vedmak/assets/fan/bs/alcohol/apple-juice.webp" } },
  { op: "set", pack: "gear", name: "Виноградный сок", set: { img: "icons/consumables/drinks/wine-amphora-cup-gray.webp" } },
  { op: "set", pack: "gear", name: "Рыба (сушеная)", set: { img: "systems/vedmak/assets/fan/bs/food/dried-fish.webp" } },
  { op: "set", pack: "gear", name: "Рыба (жареная)", set: { img: "icons/consumables/food/plate-fish-grilled-brown.webp" } },
  { op: "set", pack: "gear", name: "Орехи", set: { img: "icons/consumables/nuts/walnut-shell-brown.webp" } },
  { op: "set", pack: "gear", name: "Медовуха", set: { img: "icons/consumables/drinks/alcohol-beer-mug-yellow.webp" } },
  { op: "set", pack: "gear", name: "Большая палатка", set: { img: "icons/environment/settlement/tent-flag.webp" } },
  { op: "set", pack: "gear", name: "Сладости", set: { img: "icons/consumables/food/dried-fruit-candy-brown.webp" } },
  { op: "set", pack: "gear", name: "Принадлежности для готовки", set: { img: "icons/tools/cooking/pot-camping-iron-black.webp" } },
  { op: "set", pack: "gear", name: "Набедренные ножны", set: { img: "icons/equipment/waist/belt-buckle-arrow-brown.webp" } },
  { op: "set", pack: "gear", name: "Шулерские кости", set: { img: "icons/sundries/gaming/dice-runed-brown.webp" } },
  { op: "set", pack: "gear", name: "Песочные часы (час)", set: { img: "icons/tools/navigation/hourglass-yellow.webp" } },
  { op: "set", pack: "gear", name: "Песочные часы (минута)", set: { img: "icons/tools/navigation/hourglass-grey.webp" } },
  // 8 сладостей со скопированным чужим описанием + ё
  { op: "rename", pack: "gear", from: "Мед", to: "Мёд", exact: true },
  { op: "rename", pack: "gear", from: "Булочка (Сладкая)", to: "Булочка (сладкая)" },
  ...[
    ["Конфета", "Медовая или ягодная сладость, завёрнутая в промасленную бумагу."],
    ["Мёд", "Горшочек свежего душистого лесного или лугового мёда."],
    ["Шоколадное суфле", "Нежное воздушное лакомство из редкого заморского какао — блюдо столичных пиров и туссентских кондитерских."],
    ["Имбирный пряник", "Пряная медовая выпечка с имбирём и гвоздикой, долго не черствеющая в дороге."],
    ["Ириска", "Тягучая сливочно-медовая конфета, любимое лакомство деревенских ярмарок."],
    ["Печенье", "Хрустящее песочное или медовое печенье к чаю и вину."],
    ["Шарлотка", "Сладкий печёный пирог с сочными яблоками и корицей."],
    ["Булочка (сладкая)", "Свежая сдобная булочка с сахарной посыпкой и изюмом."]
  ].map(([name, text]) => ({ op: "set", pack: "gear", name, set: { "system.description": p(text) } })),

  /* --- Алхимия и компоненты: длительности, папки, дубликаты масел, собирательство самоцветов, опечатки --- */
  { op: "set", pack: "alchemy", name: "Буря", set: { "system.duration": "10 минут", "system.durationMinutes": 10 } },
  { op: "set", pack: "alchemy", name: "Опиат Киновари", set: { "system.duration": "1d10 раундов", "system.weight": 0.1, "system.concealment": "tiny" } },
  { op: "set", pack: "alchemy", name: "Мутаген: Кающийся", set: {
    "system.mutagen.color": "blue", folder: ["Мутагены", "Синие"], "system.weight": 0.5, "system.concealment": "tiny",
    "system.description": p("+2 к порогу Энергии. Малая мутация: светящиеся белые отметины. Навсегда; можно принять не больше двух мутагенов.")
  } },
  { op: "set", pack: "alchemy", name: "Зелье берсерка", set: {
    "system.kind": "preparation", folder: ["Алхимические составы"], "system.duration": "1d10 раундов", "system.concealment": "tiny",
    "system.effect": "Выпив это зелье, цель должна совершить проверку Стойкости со СЛ 16. При провале она обязана в свой ход атаковать ближайшего персонажа. Каждый раунд в начале своего хода цель может снова пытаться пройти проверку Стойкости со СЛ 16. При успехе исступление утихает до следующего хода, но в следующий ход цель снова проходит проверку Стойкости. Действует 1d10 раундов.",
    "system.description": p("На Скеллиге некоторые жрут грибы «мардрём», чтобы впасть в исступление. Полагаю, это зелье — попытка какого-нибудь алхимика создать нечто подобное. В основном эту штуку используют как яд: пара капель в бокал аристократа, и он вдруг начинает махать кулаками направо и налево.")
      + p("Выпив это зелье, цель должна совершить проверку Стойкости со СЛ 16. При провале она обязана в свой ход атаковать ближайшего персонажа. Каждый раунд в начале своего хода цель может снова пытаться пройти проверку Стойкости со СЛ 16. При успехе исступление утихает до следующего хода, но в следующий ход нужна новая проверка. Действует 1d10 раундов.")
  } },
  { op: "set", pack: "alchemy", name: "Эликсир Мец", set: {
    "system.kind": "preparation", folder: ["Алхимические составы"], "system.concealment": "tiny",
    "system.effect": "Излечивает Бич Катрионы.", "system.description": p("Редкий алхимический состав, излечивающий Бич Катрионы.")
  } },
  { op: "set", pack: "alchemy", name: "Мытые коренья", set: { "system.use.action": "apply", "system.weight": 0.1, "system.concealment": "tiny" } },
  { op: "set", pack: "alchemy", name: "Летняя мазь", set: { "system.duration": "24 часа", "system.durationMinutes": 1440, "system.concealment": "tiny" } },
  { op: "set", pack: "alchemy", name: "Трупный яд", set: { "system.duration": "До первого урона", "system.concealment": "tiny" } },
  { op: "set", pack: "alchemy", name: "Церебральный эликсир", set: { "system.concealment": "tiny", "system.availability": "rare" } },
  { op: "set", pack: "alchemy", name: "Дьявольский мускус", set: {
    "system.effect": "Сила +3 на 5 минут; когда действие кончается — тошнота."
  }, fix: d => { if (d.system.changes?.[0]) d.system.changes[0].value = 3; } },
  { op: "set", pack: "alchemy", name: "Солнце Зеррикании", set: { "system.use.range": "Тел×4 м" } },
  { op: "set", pack: "alchemy", name: "Помощник сыщика", set: { "system.use.charges": 10 } },
  { op: "set", pack: "alchemy", name: "Отравленная помада", set: { "system.use.charges": 3 } },
  { op: "set", pack: "alchemy", name: "Безоар из черта", set: { "system.cost": 325, "system.weight": 1, "system.availability": "rare", "system.concealment": "tiny" } },
  { op: "set", pack: "alchemy", name: "Анаболические стероиды", set: { "system.durationMinutes": 10 } },
  { op: "set", pack: "alchemy", name: "Мангуст", set: { "system.durationMinutes": 30 } },
  { op: "set", pack: "alchemy", name: "Путник", set: { "system.durationMinutes": 1440 } },
  { op: "set", pack: "alchemy", name: "Мутаген: Альп", set: { "system.mutagen.minor": "Тёмные вены" } },
  ...[
    ["Полуночник (Эфир + Аер)", "1 час"], ["Устрашитель (Фульгор + Киноварь)", "1 час"],
    ["Укрепитель (Купорос + Ребис)", "1 час"], ["Возбудитель (Киноварь + Солнце)", "10 раундов"], ["Селестин", "2d10 минут"]
  ].map(([name, duration]) => ({ op: "set", pack: "alchemy", name, set: { "system.duration": duration } })),
  // Удаление дублей масел (сначала формула, чтобы перенаправить таблицу генератора, затем сами масла и встроенные копии)
  { op: "remove", pack: "recipes", name: "Формула: Масло против призраков", into: "Формула: Масло против духов" },
  { op: "remove", pack: "alchemy", name: "Масло против элементалей", into: "Масло против духов стихий", replaceEmbedded: true },
  { op: "remove", pack: "alchemy", name: "Масло против призраков", into: "Масло против духов", replaceEmbedded: true },
  // Заполнить пустые description у 25+ предметов алхимии из их system.effect
  { op: "each", pack: "alchemy",
    where: d => !String(d.system?.description ?? "").replace(/<[^>]+>/g, "").trim() && String(d.system?.effect ?? "").trim(),
    fix: d => { d.system.description = d.system.effect.trim().split(/\n\s*\n+/).map(s => p(s.trim())).join(""); } },

  // Компоненты: закрыть эксплойт бесплатного сбора совершенных самоцветов и частей чудовищ + правки названий и метаданных
  ...["Совершенный самоцвет", "Совершенный Сапфир", "Совершенный Изумруд", "Совершенный Аметист",
    "Совершенный Янтарь", "Совершенный Алмаз", "Совершенный Рубин"].map(name => ({
    op: "set", pack: "components", name, set: { "system.forage.quantity": "", "system.forage.dc": 0, "system.availability": "unique" }
  })),
  ...["Кости животных", "Чешуя драконида", "Перья", "Волчья шкура", "Пятая эссенция", "Призрачная пыль"].map(name => ({
    op: "set", pack: "components", name, set: { "system.forage.quantity": "" }
  })),
  { op: "rename", pack: "components", from: "Очищенный Киноварь", to: "Очищенная киноварь" },
  { op: "rename", pack: "components", from: "Очищенный Солнце", to: "Очищенное солнце" },
  { op: "rename", pack: "components", from: "Когти ослизка", to: "Когти ослизга" },
  { op: "set", pack: "components", name: "Когти ослизга", set: { "system.forage.where": "Ослизг" } },
  { op: "set", pack: "components", name: "Клыки веспертыля", set: { "system.forage.where": "Веспертиль" } },
  { op: "set", pack: "components", name: "Кровь гернихоры", set: { "system.forage.where": "Гернихора" } },
  { op: "set", pack: "components", name: "Кость хирикки", set: { "system.forage.where": "Хирикка", "system.availability": "unique" } },
  { op: "rename", pack: "components", from: "Голосовые связки беанн'ши", to: "Голосовые связки беанн’ши" },
  { op: "set", pack: "components", name: "Голосовые связки беанн’ши", set: { "system.forage.where": "Беанн’ши" } },
  { op: "set", pack: "components", name: "Череп мари львид", set: { "system.forage.where": "Мари Львид" } },
  { op: "set", pack: "components", name: "Яд кракена", set: { "system.forage.where": "Кракен" } },
  { op: "set", pack: "components", name: "Голосовые связки ослизга", set: { "system.forage.where": "Ослизг" } },
  ...["Мех", "Шкура"].map(name => ({
    op: "set", pack: "components", name, set: {
      "system.group": "hides", folder: ["Ремесленные компоненты", "Шкуры и части животных", "Домашние правила"],
      "system.forage.where": "Животные", "system.cost": 10
    }
  })),
  { op: "set", pack: "components", name: "Явер", set: { "system.weight": 0.1 } },
  { op: "set", pack: "components", name: "Бечёвка", set: { "system.availability": "common" } },
  { op: "set", pack: "components", name: "Коготь жагницы", set: { "system.cost": 80 } },
  { op: "set", pack: "components", name: "Кошачий мозг", set: { "system.weight": 0.1 } },
  ...["Черная жемчужина", "Ноготь Скрытого", "Рог единорога", "Кровь Дагона", "Зубы Свальблода",
    "Глаза кейрана", "Глаз Дагона", "Мясо кейрана", "Чешуя золотого дракона", "Яйцо гидры",
    "Мясо жиритвы", "Мясо гиппокампа"].map(name => ({
    op: "set", pack: "components", name, set: { "system.availability": "unique" }
  })),
  ...["Сапфир", "Изумруд", "Алмаз"].map(name => ({
    op: "set", pack: "components", name, set: { "system.source.book": "Компендиум BS & Tobi" }
  })),

  /* --- Рецепты: удаление 21 дубликата (с перенаправлением генераторов), починка сломанных рецептов --- */
  ...[
    ["Чертеж: Лунная пыль", "Формула: «Лунная пыль»"],
    ["Чертеж: Сон дракона", "Формула: «Сон дракона»"],
    ["Чертеж: Северный ветер", "Формула: «Северный ветер»"],
    ["Чертеж: Танцующая звезда", "Формула: «Танцующая звезда»"],
    ["Чертеж: Самум", "Формула: «Самум»"],
    ["Чертеж: Двимеритовая бомба", "Формула: Двимеритовая бомба"],
    ["Чертеж: Картечь", "Формула: «Картечь»"],
    ["Чертеж усиления: Дополнительный слот улучшения", "Чертёж: Слот зачарования"],
    ["Чертеж: Сеть охотника на чудовищ", "Чертёж: Сеть охотника на монстров"],
    ["Чертеж: Краснолюдские пробивные боеприпасы (x5)", "Чертёж: Краснолюдские пробивные (×5)"],
    ["Чертеж: Эльфские ввинчивающиеся боеприпасы (х5)", "Чертёж: Эльфские ввинчивающиеся (×5)"],
    ["Чертеж: Взрывные боеприпасы (х5)", "Чертёж: Взрывные (×5)"],
    ["Чертеж: Разделяющиеся боеприпасы (х5)", "Чертёж: Разделяющиеся (×5)"],
    ["Чертеж: Выслеживающие боеприпасы (х5)", "Чертёж: Выслеживающие (×5)"],
    ["Чертеж: Броня скоя'таэлей", "Чертёж: Броня скоя’таэля"],
    ["Чертеж: Эльфийский мессер", "Чертёж: Эльфский мессер"],
    ["Чертеж: Эльфийский щит", "Чертёж: Эльфский щит"],
    ["Чертеж усиления: Тканевое", "Чертёж: Усиление «Ткань»"],
    ["Чертеж усиления: Эльфийское", "Чертёж: Усиление «Эльфское»"],
    ["Формула: Эликсир живучести", "Формула: Зелье живучести"],
    ["Формула: Эликсир выносливости", "Формула: Зелье выносливости"]
  ].map(([name, into]) => ({ op: "remove", pack: "recipes", name, into })),
  ...["Формула: Зелье живучести", "Формула: Зелье выносливости", "Формула: Зелье Раффара Белого"].map(name => ({
    op: "set", pack: "recipes", name, set: { "system.cost": 400, "system.category": "elixirs", folder: ["Формулы", "Эликсиры", "Мастер"] }
  })),
  { op: "set", pack: "recipes", name: "Чертёж: Посох с крюком", set: {}, fix: d => {
    const out = [];
    for (const c of d.system.components ?? []) {
      const ex = out.find(x => x.name === c.name);
      if (ex) ex.quantity += c.quantity; else out.push({ ...c });
    }
    d.system.components = out;
    if (typeof d.system.description === "string") {
      d.system.description = d.system.description.replace("Сталь ×1, ", "Сталь ×3, ").replace(", Сталь ×2", "");
    }
  } },
  { op: "set", pack: "recipes", name: "Формула: Церебральный эликсир", set: {
    "system.kind": "formula", "system.skill": "alchemy", "system.category": "elixirs",
    folder: ["Формулы", "Эликсиры", "Мастер"], img: "icons/sundries/documents/blueprint-recipe-alchemical.webp", "system.weight": 0
  } },
  { op: "rename", pack: "recipes", from: "Чертеж: Алебардя-секач", to: "Чертёж: Алебарда-секач" },
  { op: "rename", pack: "recipes", from: "Чертеж: Волшебный протез", to: "Чертёж: Волшебный протез" },
  { op: "set", pack: "recipes", name: "Чертёж: Волшебный протез", set: {
    "system.dc": 20, "system.category": "other", folder: ["Чертежи", "Прочее", "Мастер"],
    "system.needsForge": true, "system.surcharge": 375, "system.weight": 0
  } },
  { op: "rename", pack: "recipes", from: "Чертеж: Ковирский ламинированный лук", to: "Чертёж: Ковирский ламинированный лук" },
  { op: "set", pack: "recipes", name: "Чертёж: Ковирский ламинированный лук", set: {
    "system.category": "weapons", "system.level": "grandmaster", folder: ["Чертежи", "Оружие", "Великий мастер"],
    img: "icons/sundries/documents/blueprint-axe.webp", "system.needsForge": true, "system.surcharge": 990, "system.weight": 0
  } },
  { op: "rename", pack: "recipes", from: "Чертеж: Головоломка", to: "Чертёж: Головоломка" },
  { op: "set", pack: "recipes", name: "Чертёж: Головоломка", set: {
    "system.category": "other", folder: ["Чертежи", "Прочее", "Мастер"], "system.surcharge": 700, "system.weight": 0
  } },
  { op: "set", pack: "recipes", name: "Чертеж: Ведьмачий протез", set: { "system.result.type": "weapon" } },
  { op: "set", pack: "recipes", name: "Формула: Эликсир Мец", set: { "system.time": "1 час" } },
  { op: "set", pack: "recipes", name: "Чертёж: Утяжелённая сеть", set: { "system.level": "novice", folder: ["Чертежи", "Оружие", "Новичок"] } },
  { op: "set", pack: "recipes", name: "Чертёж: Сеть охотника на монстров", set: { "system.needsForge": false } },
  { op: "set", pack: "recipes", name: "Формула: Последняя надежда", set: { "system.level": "master", folder: ["Формулы", "Эликсиры", "Мастер"] } },
  { op: "set", pack: "recipes", name: "Формула: Опиат Киновари", set: { "system.level": "journeyman" } },
  // Ё в сохранённых частях чертежей мутаций + флаг кузницы на металлических чертежах + доплата BS & Tobi
  { op: "each", pack: "recipes", where: d => (d.system?.components ?? []).some(c => /^Сохраненн/.test(c.name)), fix: d => {
    for (const c of d.system.components) c.name = c.name.replace(/^Сохраненн/, "Сохранённ");
  } },
  { op: "each", pack: "recipes",
    where: d => d.system?.kind === "blueprint" && !d.system.needsForge && (d.system.components ?? []).some(c => FORGE_METALS.has(c.name)),
    set: { "system.needsForge": true } },
  { op: "each", pack: "recipes",
    where: d => d.system?.kind === "blueprint" && !d.system.surcharge && d.system.cost > 0 && (d.system.components ?? []).length > 0,
    fix: d => { d.system.surcharge = Math.round(d.system.cost / 2); } },

  /* --- Магия: дубликаты, защиты порч, потолки Вын, автоурон баффов, пустые шансы, Друидский тотем --- */
  { op: "remove", pack: "magic", name: "Оживление брони", into: "Живой доспех" },
  { op: "rename", pack: "magic", from: "Кипящая кровь", to: "Кипящая кровь (вампирская)", where: d => d.system?.kind === "vampire" },
  { op: "each", pack: "magic", where: d => d.system?.kind === "hex" && d.system?.defense === "none", set: { "system.defense": "resistMagic" } },
  { op: "each", pack: "magic",
    where: d => (d.system?.automation?.statuses ?? []).some(s => s.status && !String(s.chance ?? "").trim()),
    fix: d => { for (const s of d.system.automation.statuses) if (s.status && !String(s.chance ?? "").trim()) s.chance = "100"; } },
  { op: "set", pack: "magic", name: "Божественное перо", set: { "system.maxCost": 16 } },
  { op: "set", pack: "magic", name: "Осквернение Бигелоу", set: { "system.maxCost": 10 } },
  { op: "set", pack: "magic", name: "Слово призыва", set: { "system.maxCost": 10 } },
  { op: "set", pack: "magic", name: "Мистический туман", set: { "system.defense": "resistMagic" } },
  { op: "set", pack: "magic", name: "Темная сущность", set: { "system.maintainCost": 10 } },
  ...["Божественная аура", "Шокирующий удар", "Обжигающее прикосновение", "Поглощение элементов", "Огни смерти"].map(name => ({
    op: "set", pack: "magic", name, set: { "system.automation.damage": "", "system.automation.statuses": [] }
  })),
  { op: "set", pack: "magic", name: "Сокрушительный Топот", set: { "system.automation.damageType": "bludgeoning" } },
  { op: "set", pack: "magic", name: "Камень Флеглеорнос", set: { "system.automation.damageType": "bludgeoning" } },
  { op: "set", pack: "magic", name: "Друидский тотем", set: {
    "system.description": p("«Друидский тотем» позволяет пожертвовать посохом из дуба и омелы, создав волшебный тотем, связывающий вас с миром природы. Посаженный в землю посох вырастает в двухметровый тотем (20 ПЗ), напоминающий местную флору. В пределах 1 мили от тотема вы всегда считаетесь имеющим Фокусировку (4), все животные дружественны к вам и вашим союзникам, а также действует бонус местности (активным может быть лишь один тотем — новый превращает прежний в обычное растение):")
      + "<ul><li><b>Поля:</b> ваша Скорость (Скор) равна 12.</li>"
      + "<li><b>Горы:</b> сопротивление дробящему, режущему и колющему урону.</li>"
      + "<li><b>Под землёй:</b> улучшенное ночное зрение и +4 к проверкам Скрытности.</li>"
      + "<li><b>Лес:</b> плоды, выращенные в области тотема, дают Регенерацию 3 на 1 час.</li>"
      + "<li><b>Болота:</b> невосприимчивость к отравлению и болезням.</li>"
      + "<li><b>Берег:</b> дыхание под водой без штрафов к бою и движению в воде.</li>"
      + "<li><b>Пустыня:</b> невосприимчивость к жаре, безошибочный поиск воды; раз в день вода из области тотема восстанавливает всю потраченную Вын.</li>"
      + "<li><b>Тундра:</b> невосприимчивость к снегу и льду, нельзя поджечь или заморозить, сопротивление урону от огня и льда.</li></ul>"
  } },
  { op: "set", pack: "magic", name: "Магическая кузница", set: {
    "system.description": p("Создаёт волшебный огонь, очищающий металл. Когда в это пламя помещают слитки, их примеси выгорают, облегчая восстановление после неудачи в ремесле: на этапе восстановления все использованные очищенные слитки возвращаются автоматически. Кроме того, пламя служит походной кузницей для изготовления предметов, но не действует на двимерит.")
  } },
  { op: "set", pack: "magic", name: "Теневые щупальца", set: {
    "system.description": p("Чёрные эбонитовые щупальца вырываются из земли и хватают цель за ноги. Цель схвачена и должна пройти проверку Уклонения/Изворотливости против исходного результата Сотворения заклинаний, иначе получит 20 урона от щупалец. Затраты ПЗ: 2d6.")
  } },

  /* --- Профессии и расы: 10-й навык Мастера рун, механика Истока, стартовые деньги, моды и canUseMagic рас --- */
  { op: "set", pack: "professions", name: "Мастер рун", set: {}, fix: d => {
    if (!d.system.skills.includes("perception")) d.system.skills.push("perception");
  } },
  { op: "set", pack: "professions", name: "Исток", set: { "system.definingSkill.mechanic": "vigorPer1" } },
  { op: "set", pack: "professions", name: "Жрец (Том Хаоса)", set: { "system.startingMoney": 75 } },
  { op: "set", pack: "professions", name: "Друид", set: { "system.startingMoney": 75 } },
  { op: "set", pack: "professions", name: "Танцор клинка", set: { "system.allowedRaces": ["elf"] } },
  // 8 рас из «Журнала Весемира»: убрать ошибочный постоянный бонус skills.wilderness +2 (по правилам он ситуативный)
  ...["Дриада", "Нереида", "Наяда", "Морской народ", "Морская ведьма (фукусья)", "Гамадриада", "Лимониада", "Ореада"].map(name => ({
    op: "set", pack: "races", name, set: {}, fix: d => {
      d.system.mods = (d.system.mods ?? []).filter(m => m.target !== "skills.wilderness");
    }
  })),
  ...["Краснолюд", "Огр", "Тролль", "Скальный тролль", "Высший вампир"].map(name => ({
    op: "set", pack: "races", name, set: { "system.canUseMagic": false }
  })),
  { op: "set", pack: "races", name: "Стучак", set: {
    "system.mods": [{ target: "skills.staffSpear", value: 2 }, { target: "skills.crossbow", value: 2 }]
  } },

  /* ====================== Блок A (выпуск 4.16.0): магия, еда, мутации, бестиарий ====================== */

  /* --- A1. Автоматизация урона и Вын для 31 атакующего заклинания + 5 бонусных правок магии --- */
  ...[
    ["Бронвинский лук", "4d6", "piercing", "", false, true, "", []],
    ["Дыхание огня", "3d6", "elemental", "", false, false, "", [{ status: "burning", chance: "100" }]],
    ["Струя воды", "4d6", "bludgeoning", "", false, true, "", [{ status: "prone", chance: "100" }]],
    ["Обвал Беккера", "6d6", "bludgeoning", "torso", false, true, "", [{ status: "prone", chance: "100" }]],
    ["Рой Яведа", "1d6", "piercing", "torso", true, false, "", [{ status: "poisoned", chance: "100" }]],
    ["Шаровая молния", "3d6", "elemental", "torso", false, false, "", []],
    ["Невидимая лента", "3d6", "slashing", "", false, true, "", []],
    ["Прикосновение молнии", "1d6", "elemental", "", false, false, "", []],
    ["Рука бури", "7d6", "bludgeoning", "torso", false, false, "", [{ status: "prone", chance: "100" }]],
    ["Потоп Ис", "5d6", "bludgeoning", "torso", false, false, "", []],
    ["Сагитта Аурея", "7d6", "elemental", "", false, false, "", []],
    ["Пламя Кората", "", "elemental", "", false, false, "2d6", []],
    ["Извлечение Айнфры", "", "elemental", "", false, false, "8d6", []],
    ["Свет покаяния", "", "elemental", "", false, false, "2d6", []],
    ["Небольшое извержение", "(min(@margin, 10))d6 + (min(@margin, 10))d6", "bludgeoning", "", false, true, "", []],
    ["Снежки Хевенна", "(min(@margin, 10))d6", "bludgeoning", "", false, true, "", []],
    ["Теневые щупальца", "20", "elemental", "", false, false, "", [{ status: "grappled", chance: "100" }]],
    ["Нападение природы", "4d6", "slashing", "", false, true, "", []],
    ["Волан (Воздух)", "(@sta)d6", "elemental", "torso", false, false, "", [{ status: "disoriented", chance: "50" }]],
    ["Винтир (Вода)", "(@sta)d6", "elemental", "torso", false, false, "", [{ status: "frozen", chance: "50" }]],
    ["Аагни (Смешанные)", "(@sta)d6", "elemental", "", false, false, "", [{ status: "burning", chance: "25" }, { status: "prone", chance: "10 * @sta" }]],
    ["Струя кислоты (Смешанные)", "(@sta)d6", "elemental", "", false, false, "", []],
    ["Цепная молния (Воздух)", "(@sta)d6", "elemental", "", false, false, "", [{ status: "disoriented", chance: "75" }]],
    ["Ледяной шквал (Вода)", "(@sta)d6", "elemental", "", false, false, "", [{ status: "frozen", chance: "75" }]],
    ["Поток (Вода)", "(@sta)d6", "bludgeoning", "", false, true, "", [{ status: "prone", chance: "100" }]],
    ["Черная молния (Некромантия)", "(@sta)d6", "elemental", "", false, false, "", [{ status: "disoriented", chance: "100" }]],
    ["Поток крови (Некромантия)", "(@sta)d6", "elemental", "", false, false, "", [{ status: "prone", chance: "100" }]],
    ["Черный огонь (Некромантия)", "(2 * @sta)d6", "elemental", "", false, false, "", [{ status: "burning", chance: "75" }]],
    ["Хлад смерти (Некромантия)", "(@sta)d6", "elemental", "", false, false, "", [{ status: "frozen", chance: "100" }]],
    ["Струя гнили (Некромантия)", "(@sta)d6", "elemental", "", false, false, "", []],
    ["Кровавая печать смерти", "8d6", "elemental", "", true, false, "", []]
  ].map(([name, damage, damageType, location, ignoreArmor, canCrit, staDamage, statuses]) => ({
    op: "set", pack: "magic", name, set: {
      "system.automation.damage": damage,
      "system.automation.damageType": damageType,
      "system.automation.location": location,
      "system.automation.ignoreArmor": ignoreArmor,
      "system.automation.canCrit": canCrit,
      "system.automation.staDamage": staDamage,
      "system.automation.statuses": statuses,
      "system.automation.statusRounds": ""
    }
  })),
  // 5 бонусных правок автоматизации магии (Том Альзура)
  { op: "set", pack: "magic", name: "Хлориник (Смешанный)", set: {
    "system.automation.statuses": [{ status: "blind", chance: "10" }, { status: "poisoned", chance: "10 * @sta" }]
  } },
  { op: "set", pack: "magic", name: "Порыв души (Некромантия)", set: {}, fix: d => {
    const list = d.system.automation.statuses ??= [];
    if (!list.some(s => s.status === "prone")) list.push({ status: "prone", chance: "10 * @sta" });
  } },
  { op: "set", pack: "magic", name: "Черный щит (Некромантия)", set: { "system.automation.shieldPerSta": 10 } },
  { op: "set", pack: "magic", name: "Гелиотроп (Земля)", set: { "system.automation.shieldPerSta": 5 } },
  { op: "set", pack: "magic", name: "Большое исцеление", set: { "system.automation.regen": { hp: 10, rounds: "1d6" } } },

  /* --- A2. Реалистичные цены и вес для 64 продуктов питания BS & Tobi --- */
  ...[
    ["Вода", 1, 0.5], ["Молоко (коровье)", 2, 0.5], ["Молоко (козье)", 3, 0.5],
    ["Яблочный сок", 3, 0.5], ["Виноградный сок", 4, 0.5], ["Малиновый сок", 4, 0.5],
    ["Яйцо", 1, 0.1], ["Слива", 1, 0.1], ["Лук репчатый", 1, 0.1],
    ["Яблоко", 1, 0.2], ["Груша", 1, 0.2], ["Огурец", 1, 0.2],
    ["Грибы", 2, 0.2], ["Черника", 2, 0.2], ["Малина", 2, 0.2], ["Клубника", 2, 0.2], ["Орехи", 2, 0.2],
    ["Виноград", 3, 0.2], ["Оливки", 3, 0.2], ["Сухофрукты", 3, 0.2], ["Банан", 4, 0.2], ["Фруктовое асорти", 5, 0.3],
    ["Подгоревший хлеб", 1, 0.3], ["Подгоревшая сладкая булочка", 1, 0.1],
    ["Хлеб", 2, 0.4], ["Булочка", 2, 0.1], ["Печеное яблоко", 2, 0.2], ["Печеная картошка", 2, 0.2],
    ["Картофель (приготовленный)", 3, 0.3], ["Круасан", 4, 0.1], ["Медовые соты", 5, 0.3], ["Тортик", 7, 0.4],
    ["Сливочное масло", 4, 0.2], ["Сыр", 5, 0.3], ["Багет с сыром", 4, 0.3], ["Бутерброд с ветчиной", 5, 0.3],
    ["Багет с рыбой", 5, 0.3], ["Сэндвич с курицей", 6, 0.3], ["Сэндвич с курицей-гриль", 7, 0.3],
    ["Луковый Суп", 6, 0.4], ["Клецки", 6, 0.4], ["Рататуй", 7, 0.4],
    ["Луковый пирог со сливками", 8, 0.4], ["Рыбный пирог", 8, 0.4],
    ["Рыба (свежая)", 4, 0.5], ["Рыба (сушеная)", 5, 0.3], ["Рыба (жареная)", 7, 0.4],
    ["Куриная ножка", 5, 0.3], ["Запеченная куриная ножка", 6, 0.3], ["Утиная ножка", 8, 0.3],
    ["Курица", 8, 0.5], ["Запеченая курица", 10, 0.5], ["Мясо (жареное)", 9, 0.4],
    ["Свинина (копченая)", 9, 0.4], ["Свиные рулетики", 10, 0.4], ["Свинина на гриле", 10, 0.4],
    ["Жареная ветчина", 10, 0.5], ["Паштет из зайца", 10, 0.3], ["Баранья ножка", 11, 0.5],
    ["Тушеная баранина", 11, 0.5], ["Тушеная говядина", 12, 0.5], ["Фондю", 12, 0.5],
    ["Фазан (жареный)", 15, 0.5], ["Рог изобилия", 25, 1]
  ].map(([name, cost, weight]) => ({
    op: "set", pack: "gear", name, set: { "system.cost": cost, "system.weight": weight }
  })),

  /* --- A3. 11 рецептов мутаций «Тома Хаоса» (стр. 134–138): базовая СЛ 15, 24 часа, страницы, снятие псевдо-компонента --- */
  ...[
    ["Амфибийная адаптация", "137"],
    ["Бронированная адаптация", "137"],
    ["Композитный иммунитет", "137"],
    ["Композитная регенеративная мощность", "137"],
    ["Увеличение придатка", "137"],
    ["Приращивание дополнительной головы", "137"],
    ["Приращивание дополнительной конечности", "137"],
    ["Приращивание крыльев", "137"],
    ["Улучшенное естественное оружие", "137"],
    ["Сделать совместимым", "138"],
    ["Максимизировать массу", "138"]
  ].map(([name, page]) => ({
    op: "set", pack: "recipes", name, set: {
      "system.dc": 15,
      "system.time": "24 часа",
      "system.source.page": page
    }, fix: d => {
      // «Талант мутации 5 уровня (Маг)» — требование способности, а не физический предмет инвентаря
      if (Array.isArray(d.system?.components)) {
        d.system.components = d.system.components.filter(c => !/^Талант мутации/i.test(c?.name ?? ""));
      }
    }
  })),

  /* --- A4. Новые канонические предметы/компоненты для добычи бестиария (уникальные значки) --- */
  { op: "copy", pack: "gear", from: "Кандалы", name: "Двимеритовые оковы", set: {
    img: "icons/sundries/survival/cuffs-hand.webp",
    "system.cost": 420, "system.weight": 2, "system.availability": "rare",
    "system.source": { book: "Корник", page: "93" },
    "system.effect": "Блокируют магию (как двимерит); высвободиться: Взлом замков СЛ 22 или Сила СЛ 24; Скор ≤ 3.",
    "system.description": p("Тяжёлые кандалы из двимеритового сплава, применяемые охотниками за чародеями и инквизицией. Пока они надеты, узник не может творить заклинания, ритуалы и знаки, а его Скорость ограничена до 3.")
  } },
  { op: "copy", pack: "components", from: "Глаз беса", name: "Рога рогатого", set: {
    img: "icons/commodities/bones/horn-curved-grey-purple.webp",
    "system.cost": 166, "system.weight": 1, "system.availability": "rare",
    "system.group": "alchemy", "system.substance": "fulgur",
    "system.source": { book: "Том Хаоса", page: "210" },
    "system.forage": { where: "Рогатые", quantity: "1d6/3", dc: 0 },
    "system.description": p("Витые рога одержимого рогатого, пропитанные остатками демонического Хаоса. Источник алхимической субстанции Фульгор."),
    folder: ["Алхимические ингредиенты", "Фульгор"]
  } },
  ...[
    ["Зубы водной бабы", "icons/commodities/bones/bone-jaw-teeth-green.webp", 25, 0.2, "rare", "Водные бабы", "Кривые почерневшие зубы водной бабы, применяемые в ремесле и зельеварении."],
    ["Панцирь василиска", "icons/commodities/biological/shell-conch-gray.webp", 60, 1.5, "rare", "Василиски", "Прочные чешуйчатые щитки василиска, пригодные для усиления доспехов."],
    ["Кожа кейрана", "icons/commodities/leather/fur-pelt-spotted-brown.webp", 120, 2, "unique", "Кейраны", "Толстая непробиваемая шкура речного чудовища кейрана."],
    ["Сердце дракопахи", "icons/commodities/biological/organ-heart-black.webp", 85, 1, "rare", "Дракопахи", "Массивное сердце дракопахи — редкий алхимический и ремесленный трофей."],
    ["Слюна крысолака", "icons/commodities/biological/tongue-brown.webp", 30, 0.1, "rare", "Крысолаки", "Едкая слюна крысолака, добываемая из его желез после гибели чудовища."],
    ["Печень зверя", "icons/commodities/biological/organ-liver-red.webp", 15, 0.5, "common", "Крупные звери", "Крупная печень хищного зверя, используемая травниками и алхимиками."],
    ["Крысиные уши", "icons/commodities/leather/fur-pelt-brown.webp", 5, 0.1, "common", "Крысы и псевдокрысы", "Обычный мелкий трофей и подтверждение истребления вредителей."]
  ].map(([name, img, cost, weight, availability, where, desc]) => ({
    op: "copy", pack: "components", from: "Глаз беса", name, set: {
      img, "system.cost": cost, "system.weight": weight, "system.availability": availability,
      "system.group": "hides", "system.substance": "",
      "system.source": { book: "Журнал Весемира", page: "" },
      "system.forage": { where, quantity: "", dc: 0 },
      "system.description": p(desc),
      folder: ["Ремесленные компоненты", "Шкуры и части животных"]
    }
  })),

  /* --- A5. Бестиарий: статы, дубликат Гюнтера, классы, тела, атаки, заклинания, тексты, добыча --- */
  { op: "remove", pack: "bestiary", name: "Гюнтер о'дим", into: "Стеклянный человек" },
  { op: "rename", pack: "bestiary", from: "Каменьщик", to: "Каменщик", exact: true },
  { op: "rename", pack: "bestiary", from: "Ученица из аретузы", to: "Ученица из Аретузы", exact: true },
  { op: "rename", pack: "bestiary", from: "Археспора (зеленая)", to: "Археспора (зелёная)", exact: true },

  // Исправление сломанных параметров (0 Скор, 0 ПЗ, 0 Вын, 0 Эмп, 0 Броня)
  { op: "set", pack: "bestiary", name: "Краб", set: { "system.stats.spd.base": 1, "system.bonus.run": 0 } },
  ...["Демон", "Допплер"].map(name => ({
    op: "set", pack: "bestiary", name, set: {
      "system.stats.ref.base": 5, "system.stats.dex.base": 5, "system.stats.body.base": 5,
      "system.stats.spd.base": 5, "system.stats.cra.base": 5, "system.stats.will.base": 5,
      "system.hp": { value: 25, max: 25 }, "system.sta": { value: 25, max: 25 }
    }
  })),
  { op: "set", pack: "bestiary", name: "Элементаль земли", set: {
    "system.hp": { value: 110, max: 110 }, "system.sta": { value: 55, max: 55 }, "system.bonus.hp": 55, "system.bonus.sta": 0
  }, fix: d => {
    // Убрать дубликаты оружия: оставить 4 уникальных удара (Удар 8d6, Метание валуна 6d6, Разрушительный топот 6d6, Кольцо камней 4d6)
    const seen = new Set();
    d.items = (d.items ?? []).filter(it => {
      if (it.type !== "weapon") return true;
      if (it.name === "Разрушительный топот" && it.system?.damage === "4d6") return false;
      if (it.name === "Кольцо камней" && String(it.system?.damage) === "0") return false;
      if (seen.has(it.name)) return false;
      seen.add(it.name);
      return true;
    });
  } },
  { op: "set", pack: "bestiary", name: "Крокодил", set: {
    "system.hp": { value: 100, max: 100 }, "system.sta": { value: 50, max: 50 }, "system.bonus.hp": 50, "system.bonus.sta": 0
  } },
  { op: "set", pack: "bestiary", name: "Кит", set: {
    "system.hp": { value: 100, max: 100 }, "system.sta": { value: 50, max: 50 }, "system.bonus.hp": 50, "system.bonus.sta": 0
  } },
  { op: "set", pack: "bestiary", name: "Чур", set: {
    "system.hp": { value: 60, max: 60 }, "system.sta": { value: 30, max: 30 }, "system.bonus.hp": 30, "system.bonus.sta": 0
  } },
  { op: "set", pack: "bestiary", name: "Катакан", set: { "system.stats.emp.base": 3 } },
  { op: "set", pack: "bestiary", name: "Азар Явед", set: { "system.armor": 10 } },

  // Недостающие встроенные атаки у 6 не-гуманоидов бестиария (Том Хаоса стр. 205; Журнал Весемира стр. 46–97)
  ...[
    ["Живые Доспехи", "Кулак", "systems/vedmak/assets/fan/bestiary/attacks/punch.webp", "1d6+2", 15, 1, 2, "Том Хаоса", "205",
      p("Удар бронированным кулаком (2 СА). По способности «Мастер оружия» живые доспехи также владеют любым одноручным (2 СА) или двуручным (1 СА) оружием.")],
    ["Прибожек", "Кулак", "systems/vedmak/assets/fan/bestiary/attacks/punch.webp", "1d6-2", 5, 1, 1, "A Witcher's Journal", "87", ""],
    ["Демон", "Удар (по облику)", "systems/vedmak/assets/fan/bestiary/attacks/punch.webp", "1d6", 10, 1, 1, "Журнал Весемира", "46–47",
      p("Базовая рукопашная атака (Тел 5 → 1d6). Вселяясь или принимая чужой облик (способность «Копирование»), демон перенимает вооружение и атаки выбранной формы.")],
    ["Допплер", "Удар (по облику)", "systems/vedmak/assets/fan/bestiary/attacks/punch.webp", "1d6", 10, 1, 1, "Журнал Весемира", "50–51",
      p("Базовая рукопашная атака в естественном облике (Тел 5 → 1d6). В чужом облике (способность «Мимик») допплер копирует вооружение и атаки цели.")],
    ["Джинн", "Стихийный удар", "systems/vedmak/assets/fan/bestiary/attacks/psychic-impulse.webp", "2d6", 0, 0, 1, "Журнал Весемира", "70–71",
      p("Порыв стихийной силы в ближнем бою. Основное оружие джинна — его заклинания; эта атака используется вплотную или под действием двимерита.")],
    ["Стеклянный человек", "Удар (вне времени)", "systems/vedmak/assets/fan/bestiary/attacks/punch.webp", "1d6+2", 10, 1, 1, "Журнал Весемира", "96–97",
      p("Гюнтер О’Дим не боец (Тел 7 → 1d6+2) — его поле битвы слова и сделки. При необходимости он способен нанести мгновенный удар в остановленном времени.")]
  ].map(([name, wName, img, damage, rel, hands, attackSpeed, book, page, description]) => ({
    op: "set", pack: "bestiary", name, set: {}, fix: d => {
      d.items ??= [];
      if (d.items.some(i => i.type === "weapon")) return;
      d.items.push({
        _id: stableId(`bestiary:${name}:weapon:${wName}`),
        name: wName,
        type: "weapon",
        img,
        system: {
          description, quantity: 1, weight: 0, cost: 0,
          availability: "everywhere", concealment: "none", equipped: true,
          source: { book, page },
          category: "natural", skill: "brawling", accuracy: 0,
          damage, damageTypes: ["bludgeoning"],
          reliability: { value: rel, max: rel },
          hands, range: "", attackSpeed, effects: [],
          enhancementSlots: 0, silverDamage: "", relic: false, mods: [],
          oil: { name: "", target: "", until: 0 }, crossbowMods: []
        }
      });
    }
  })),

  // Аудит R3 (DATA-3): «Восприимчивость к электричеству» — особая способность (вывод из строя от >10 урона молнией,
  // она есть в списке способностей существа), а не ×2 урона: типа урона «электричество» в системе нет, и ключ
  // "electricity" в susceptibilities только утекал английским словом на лист. Убираем его.
  ...["Голем", "Древень", "Плакучая ива", "Древень-бес", "Древень-богомол", "Древень-вепрь"].map(name => ({
    op: "set", pack: "bestiary", name, set: {}, fix: d => {
      d.system.susceptibilities = (d.system.susceptibilities ?? []).filter(k => k !== "electricity");
    }
  })),
  // Уязвимость ×2 к огню и явная уязвимость Допплера к серебру
  ...["Скрытый", "Скульптор смерти", "Шёпот смерти", "Рыцарь смерти"].map(name => ({
    op: "set", pack: "bestiary", name, set: {}, fix: d => {
      d.system.susceptibilities ??= [];
      if (!d.system.susceptibilities.includes("fire")) d.system.susceptibilities.push("fire");
    }
  })),
  { op: "set", pack: "bestiary", name: "Допплер", set: { "system.materialWeakness": "silver" } },

  // Встроенные канонические заклинания для 3 чистых чародеев без атак и заклинаний (Саволла, Азар Явед, Джинн)
  ...[
    ["Саволла", ["Шквал Бронвина", "Статическая буря", "Телекинез", "Гром Альзура", "Удушение", "Телепортация", "Телепатия", "Мысленный приказ", "Вечный зуд", "Теневая порча"]],
    ["Азар Явед", ["Энье", "Огненное клеймо", "Волна огня", "Пылающий вихрь", "Огонь Мельгара", "Телепортация", "Телепатия", "Магический портал", "Вечный зуд", "Теневая порча"]],
    ["Джинн", ["Шквал Бронвина", "Статическая буря", "Телекинез", "Гром Альзура", "Удушение", "Гроза"]]
  ].map(([name, spellNames]) => ({
    op: "set", pack: "bestiary", name, set: {}, fix: (d, packs) => {
      d.items ??= [];
      for (const sName of spellNames) {
        if (d.items.some(i => i.type === "spell" && i.name === sName)) continue;
        const src = (packs.magic ?? []).find(m => m.name === sName);
        if (!src) continue;
        const copy = structuredClone(src);
        delete copy.folder;
        copy._id = stableId(`bestiary:${name}:spell:${sName}`);
        d.items.push(copy);
      }
    }
  })),
  // Покаянник: Телепортация — врождённая способность (vigor: 0), убрать ошибочный item spell
  { op: "set", pack: "bestiary", name: "Покаянник", set: {}, fix: d => {
    d.items = (d.items ?? []).filter(i => !(i.type === "spell" && i.name === "Телепортация"));
  } },
  // Гернихора: развести одинаковые имена «Атака» (2d6 vs 3d6 с болезнью)
  { op: "set", pack: "bestiary", name: "Гернихора", set: {}, fix: d => {
    const diseased = (d.items ?? []).find(i => i.type === "weapon" && i.name === "Атака" && i.system?.damage === "3d6");
    if (diseased) diseased.name = "Заражённый укус";
  } },

  // 17 неверных monsterClass (+ папки) и 12 неверных bodyType: "humanoid" -> "monster"
  { op: "set", pack: "bestiary", name: "Альп", set: { "system.monsterClass": "vampire", folder: ["Вампиры"] } },
  ...["Василиск", "Дракопах", "Вилохвост", "Гидра", "Королевская виверна", "Вигилозавр", "Воин вранов"].map(name => ({
    op: "set", pack: "bestiary", name, set: { "system.monsterClass": "draconid", folder: ["Дракониды"] }
  })),
  ...["Гаргулья", "Джинн", "Древень", "Плакучая ива", "Древень-бес", "Древень-богомол", "Древень-вепрь", "Защитник леса"].map(name => ({
    op: "set", pack: "bestiary", name, set: { "system.monsterClass": "elementa", folder: ["Духи стихий"] }
  })),
  { op: "set", pack: "bestiary", name: "Дубовик", set: { "system.monsterClass": "relict", folder: ["Реликты"] } },
  ...[
    "Орденская гончая", "Хирикка", "Гигантская пиявка", "Кракен", "Грязевой осьминог",
    "Единорог", "Амарок", "Наблюдатель", "Альгуль", "Хиронекс", "Гравейр", "Гаргулья"
  ].map(name => ({
    op: "set", pack: "bestiary", name, set: { "system.bodyType": "monster" }
  })),

  // Починка утечек английского, битых описаний, OCR и регенерации в бестиарии
  { op: "set", pack: "bestiary", name: "Вол", set: {}, fix: d => {
    const a = (d.system.abilities ?? []).find(x => x.name === "Charge");
    if (a) {
      a.name = "Атака с разбега";
      a.description = p("Является действием полного хода. Если цель окажется более чем в 10 метрах от вола, он может совершить атаку рогами с разбега со штрафом −4, нанося 8d6 урона и отбрасывая цель на 3 метра. Если цель при отлёте во что-то врезается, она получает таранящий урон, как от лошади.");
    }
  } },
  { op: "set", pack: "bestiary", name: "Мантикора", set: {}, fix: d => {
    const w = (d.items ?? []).find(i => i.type === "weapon" && i.name === "Удар с разбега");
    if (w) {
      w.system.description = p("Находясь в воздухе, мантикора может в качестве действия полного хода сложить крылья и спикировать на цель в пределах 10 метров, совершив проверку атаки когтями. При провале защиты цель получает 2d6 урона в туловище за каждые 2 метра пикирования, сбита с ног и обездвижена. При успешном блоке цель избегает урона, но проходит встречную проверку Силы или сбита с ног и обездвижена. При успешном уклонении, изменении позиции или парировании мантикора врезается в землю, получает 4d6 урона по обеим ногам и проходит испытание Устойчивости.") + p("Опрокидывающее (100%). Обездвиживающее (100%).");
    }
  } },
  ...["Медведь", "Гигантский медведь"].map(name => ({
    op: "set", pack: "bestiary", name, set: {}, fix: d => {
      const w = (d.items ?? []).find(i => i.type === "weapon" && i.name === "Удар сверху");
      if (w?.system?.description) w.system.description = w.system.description.replace(/\s*effect\./g, "");
    }
  })),
  { op: "set", pack: "bestiary", name: "Скрытый", set: { "system.info.intelligence": "Разумный", "system.info.senses": "Ночное зрение, Отслеживание по запаху" }, fix: d => {
    if (typeof d.system.info?.susceptText === "string") {
      d.system.info.susceptText = d.system.info.susceptText
        .replace(/Элексир «Черная кровь»/g, "Эликсир «Чёрная кровь»")
        .replace(/Элексир/g, "Эликсир")
        .replace(/Отстутствие/g, "Отсутствие");
    }
    if (typeof d.system.info?.immunityText === "string") {
      d.system.info.immunityText = d.system.info.immunityText.replace(/обнаржуние/g, "обнаружение");
    }
    for (const a of d.system.abilities ?? []) {
      if (typeof a.name === "string") a.name = a.name.replace(/Отстутствие/g, "Отсутствие");
    }
  } },
  { op: "set", pack: "bestiary", name: "Рыцарь смерти", set: { "system.info.intelligence": "Разумный", "system.info.senses": "Превосходное ночное зрение" }, fix: d => {
    const a = (d.system.abilities ?? []).find(x => x.name === "Бессмертный");
    if (a && !/20\s*ПЗ/i.test(a.description ?? "")) {
      a.description = (a.description ?? "") + p("Регенерация: восстанавливает 20 ПЗ за раунд.");
    }
  } },
  { op: "set", pack: "bestiary", name: "Шёпот смерти", set: {}, fix: d => {
    const a = (d.system.abilities ?? []).find(x => x.name === "Бессмертный");
    if (a && !/20\s*ПЗ/i.test(a.description ?? "")) {
      a.description = (a.description ?? "") + p("Регенерация: восстанавливает 20 ПЗ за раунд.");
    }
  } },
  { op: "set", pack: "bestiary", name: "Высший демон", set: { "system.description": "" }, fix: d => {
    d.system.abilities ??= [];
    if (!d.system.abilities.some(x => x.name === "Регенерация")) {
      d.system.abilities.push({ name: "Регенерация", description: p("Высший демон восстанавливает 5 ПЗ за раунд.") });
    }
    if (!d.system.abilities.some(x => x.name === "Магический выдох")) {
      d.system.abilities.push({
        name: "Магический выдох",
        description: p("Является действием полного хода. Высший демон выдыхает 10-метровый конус магической стихии. Все в области поражения должны совершить проверку Изменения позиции против атаки демона с основой 20 (или укрыться за павезой).")
      });
    }
  } },
  { op: "set", pack: "bestiary", name: "Пряха", set: {
    "system.description": p("Хоть Пряха и самая младшая из трёх ведьм, она ни на йоту не менее уродлива и зла, чем её старшие сёстры. Именно она соткала их волшебный гобелен из человеческих волос, собранных во время церемоний «остригания» в качестве подарка от детей из близлежащих деревень. Этот гобелен был способом общения прислужников Хозяек Леса со своими божествами и приношения им подаяний.")
  }, fix: d => {
    const a = (d.system.abilities ?? []).find(x => x.name === "Призыв чудовища");
    if (a?.description) a.description = p("Пряха может потратить 3 хода, чтобы призвать всех чудовищ в радиусе 20 метров сражаться за неё. Они продолжат сражаться, даже если она умрёт.");
  } },
  { op: "set", pack: "bestiary", name: "Шептуха", set: {
    "system.description": p("Ведьмы Велена были не просто старыми — они были буквально древними, существовали со времён правления первых человеческих королей и, возможно, даже со времён прихода эльфов. Из трёх ужасных сестёр Шептуха самая древняя, или, по крайней мере, так утверждают легенды, рассказываемые шёпотом жителями у болот. Шёпотом, потому что она потребовала дань в виде человеческих ушей, которые развесила на деревьях и через которые, используя первобытную магию, слышит всё, что происходит на болоте.")
  } },
  { op: "set", pack: "bestiary", name: "Павлин", set: { "system.description": "" }, fix: d => {
    const fl = (d.system.abilities ?? []).find(x => /^пол[её]т$/i.test(x.name));
    if (fl) {
      fl.name = "Полёт";
      fl.description = p("В качестве перемещения павлин может взлететь. Павлина можно сбить, дезориентировав его или нанеся более 5 урона одной атакой. Если павлин сбит, он должен пройти проверку Атлетики со СЛ 12, иначе получит урон от падения, соответствующий высоте в метрах, с которой упал.");
    }
    const wild = (d.system.abilities ?? []).find(x => x.name === "Дикий");
    if (wild) wild.description = p("При проверке Внимания и Выживания в дикой природе павлины получают ИНТ 7 за инстинкты.");
  } },
  { op: "set", pack: "bestiary", name: "Страус", set: { "system.description": "" } },
  { op: "set", pack: "bestiary", name: "Джинн", set: {}, fix: d => {
    const a = (d.system.abilities ?? []).find(x => x.name === "Ярость");
    if (a?.description) a.description = a.description.replace(/альгуля/gi, "джинна");
  } },
  { op: "set", pack: "bestiary", name: "Гончая Дикой Охоты", set: {}, fix: d => {
    const a = (d.system.abilities ?? []).find(x => /ледяная стихия/i.test(x.name));
    if (a) {
      a.name = "Ледяная стихия";
      a.description = p("Если гончая находится в заснеженной местности, она усиливает своё тело и получает +2 к Ловкости и +2 к Телосложению.");
    }
  } },
  { op: "set", pack: "bestiary", name: "Баргест", set: {}, fix: d => {
    d.system.abilities = (d.system.abilities ?? []).filter(a => !(a.name === "Атака с разбега" && !a.description));
  } },
  { op: "set", pack: "bestiary", name: "Саволла", set: {}, fix: d => {
    for (const a of d.system.abilities ?? []) {
      if (a.description) a.description = a.description.replace(/\s*Card Game\b/g, "").replace(/\(ст\.167\)/g, "(стр. 167)");
    }
  } },
  { op: "set", pack: "bestiary", name: "Грязевой осьминог", set: {}, fix: d => {
    if (d.system.witcherKnowledge) d.system.witcherKnowledge = d.system.witcherKnowledge.replace(/^<p>s mud\.<\/p>/i, "");
  } },
  { op: "set", pack: "bestiary", name: "Наяда", set: {}, fix: d => {
    for (const a of d.system.abilities ?? []) {
      if (a.description) a.description = a.description.replace(/\s*Dryads on the Netflix show\.?/gi, "");
    }
  } },
  { op: "set", pack: "bestiary", name: "Щука", set: {}, fix: d => {
    if (d.system.witcherKnowledge) d.system.witcherKnowledge = d.system.witcherKnowledge.replace(/<p>Name Эффе<\/p>\s*$/i, "");
  } },
  { op: "set", pack: "bestiary", name: "Свальблод", set: {}, fix: d => {
    if (d.system.witcherKnowledge) {
      d.system.witcherKnowledge = d.system.witcherKnowledge
        .replace(/Last Svalblod[\s\S]*?The Witcher[^<]*/gi, "")
        .replace(/TЭмп/g, "Тёмп");
    }
  } },
  // 6 разрывов строки в «Дикий» («Выживания в дикой» / «Resi Вын nc»)
  ...[
    ["Амфисбена", 7, "амфисбены"],
    ["Хиронекс", 6, "хиронексы"],
    ["Гловоглаз", 7, "гловоглазы"],
    ["Гидра", 7, "гидры"],
    ["Грязевой осьминог", 6, "грязевые осьминоги"],
    ["Королевская виверна", 7, "королевские виверны"]
  ].map(([name, intVal, plural]) => ({
    op: "set", pack: "bestiary", name, set: {}, fix: d => {
      d.system.abilities = (d.system.abilities ?? []).filter(a => a.name !== "Выживания в дикой" && a.name !== "Resi Вын nc");
      const wild = d.system.abilities.find(a => a.name === "Дикий");
      if (wild) wild.description = p(`При проверке Внимания и Выживания в дикой природе ${plural} получают ИНТ ${intVal} за инстинкты.`);
    }
  })),

  // Универсальный проход по всему бестиарию (421 существо):
  // 1) починка 6 prototypeToken mystery-man.svg;
  // 2) декодирование всех 645 HTML-сущностей (&mdash; &rsquo; &raquo; &laquo; &hellip;);
  // 3) очистка мусорных описаний (Родольф Казмер, art credits, НЕТ), мусорных/дублирующихся способностей и OCR;
  // 4) резолв всех 122+ неразрешённых строк добычи + дедупликация добычи.
  { op: "each", pack: "bestiary", fix: (d, packs) => {
    // 1. Токен из портрета, если всё ещё mystery-man.svg
    if (d.img && d.prototypeToken?.texture?.src === "icons/svg/mystery-man.svg") {
      d.prototypeToken.texture.src = d.img;
    }

    // 2. HTML-сущности
    const decodeEnt = s => typeof s === "string"
      ? s.replaceAll("&mdash;", "—").replaceAll("&rsquo;", "’").replaceAll("&raquo;", "»").replaceAll("&laquo;", "«").replaceAll("&hellip;", "…")
      : s;
    for (const k of ["description", "commonKnowledge", "witcherKnowledge"]) {
      if (typeof d.system[k] === "string") d.system[k] = decodeEnt(d.system[k]);
    }
    if (typeof d.system.witcherKnowledge === "string") {
      d.system.witcherKnowledge = d.system.witcherKnowledge.replace(/Oгры/g, "Огры");
    }

    // 3. Мусорные описания (подписи цитат, art credits, НЕТ)
    const plainDesc = (d.system.description ?? "").replace(/<[^>]+>/g, "").trim();
    if (/^(?:[–—-]?\s*Родольф Казмер|The Witcher Card Games?|DeviantArt[\s\S]*|НЕТ)$/i.test(plainDesc)) {
      d.system.description = "";
    }

    // 4. Способности: OCR, мусорные фрагменты, дедупликация (с сохранением наиболее полного текста)
    if (Array.isArray(d.system.abilities)) {
      const cleaned = [];
      for (const a of d.system.abilities) {
        if (!a) continue;
        a.name = decodeEnt(String(a.name ?? "").trim());
        a.description = decodeEnt(String(a.description ?? ""));
        if (a.name === "." || (a.name === "НЕТ" && /Card Game/i.test(a.description))) continue;
        // Очистка мусорных 1-словных фрагментов в описании слабости/способностей
        const aPlain = a.description.replace(/<[^>]+>/g, "").trim();
        if (/^(?:и|\.|,\s*(?:рыбы|крабы|черепахи|страусы|павлины[\s\S]*|верблюды|хирикка))$/i.test(aPlain)) {
          a.description = "";
        }
        // OCR-опечатки
        a.description = a.description
          .replace(/Сопротивление marии/g, "Сопротивление магии")
          .replace(/\b(?:dlO|IdlO|ldlO)\b/g, "1d10")
          .replace(/\s+со и(<\/p>)?$/g, "$1")
          .replace(/\(с указанной\)/g, "(с указанной СА)");
        // Нормализация названий слабостей
        a.name = a.name
          .replace(/^Элексир «Черная кровь»$/i, "Эликсир «Чёрная кровь»")
          .replace(/^Масло против драконоидов$/i, "Масло против драконидов")
          .replace(/^Масло против огроидов$/i, "Масло против огров")
          .replace(/Отстутствие/g, "Отсутствие");
        // Пропустить точные дубликаты по имени (для Бруксы/Высшего вампира не удаляем первую копию до applyTextEdits,
        // а объединяем/убираем только если тексты совпадают или один пустой)
        const prevIdx = cleaned.findIndex(x => x.name.toLowerCase() === a.name.toLowerCase());
        if (prevIdx >= 0) {
          const prev = cleaned[prevIdx];
          const pTxt = prev.description.replace(/<[^>]+>/g, "").trim();
          const cTxt = a.description.replace(/<[^>]+>/g, "").trim();
          if (!cTxt) continue;
          if (!pTxt) { cleaned[prevIdx] = a; continue; }
          if (a.name === "Щупальца" && cTxt !== pTxt) {
            prev.description = `${prev.description}${a.description}`;
            continue;
          }
          // Не схлопываем «Превосходная невидимость» до applyTextEdits, если тексты различаются переносом строки
          if (pTxt === cTxt) continue;
          // Оставить более длинную формулировку (например, «Проклятие вендиго» и прочие дубликаты)
          if (a.name !== "Превосходная невидимость") {
            if (cTxt.length > pTxt.length) cleaned[prevIdx] = a;
            continue;
          }
        }
        cleaned.push(a);
      }
      d.system.abilities = cleaned;
    }

    // 5. Добыча: очистка мусора, резолв UUID по всем пакетам, дедупликация
    if (Array.isArray(d.system.loot)) {
      const lookupUuid = (packName, itemName) => {
        const list = packs[packName] ?? [];
        const target = list.find(x => x.name === itemName);
        if (!target) return "";
        const docType = packName === "generators" ? "RollTable" : (ACTOR_PACKS.includes(packName) ? "Actor" : "Item");
        const id = target._id ?? stableId(`${packName}:${target.type}:${target.name}`);
        return `Compendium.vedmak.${packName}.${docType}.${id}`;
      };

      const LOOT_MAP = {
        "Безопасное хранилище": ["gear", "Хранилище"],
        "Боевая повозка": ["gear", "Военный фургон"],
        "Болты с широким наконечником": ["gear", "Боеприпасы с широким наконечником"],
        "Вишневая наливка на спирту": ["gear", "Вишневая настойка"],
        "Военная перемётная сумка": ["gear", "Военная перемётная сума"],
        "Глаз главоглаза": ["components", "Глаза главоглаза или эндриаги"],
        "Дополнительный слот улучшения": ["enhancements", "Слот зачарования"],
        "Железное покрытие": ["gear", "Железная обшивка"],
        "Жемчужина": ["components", "Жемчуг"],
        "Зубы веспертыля": ["components", "Клыки веспертыля"],
        "Когти ослизга": ["components", "Когти ослизга"],
        "Колеса с зубцами": ["gear", "Колеса с зубьями"],
        "Кости язычников": ["armor", "Кости неверных"],
        "Кристаллический посох": ["weapons", "Посох с кристаллом"],
        "Медвежья лапа": ["weapons", "Медвежий коготь"],
        "Мембрана крыла": ["components", "Перепонка крыла"],
        "Наливка из мандрагоры": ["gear", "Мандрагоровая настойка"],
        "Одеяло": ["gear", "Походная постель"],
        "Пастушья хижина": ["gear", "Пастушья хижина на колёсах"],
        "Перемётная сумка": ["gear", "Перемётная сума"],
        "Помощник следователя": ["alchemy", "Помощник сыщика"],
        "Протез, простой": ["gear", "Простой протез"],
        "Реданская желудевая": ["gear", "Реданская желудёвая"],
        "Реданское Светлое": ["gear", "Реданский лагер"],
        "Рунный камень Даждьбога": ["enhancements", "Руна «Даждьбог»"],
        "Скрытый отсек": ["gear", "Потайное отделение"],
        "Стеганные штаны": ["armor", "Стёганые штаны"],
        "Темерийский армет": ["armor", "Бацинет"],
        "Торговая повозка": ["gear", "Фургон торговца"],
        "Трофей игоши": ["gear", "Трофей: Игоша"],
        "Укрепленное покрытие": ["gear", "Укрепленная обшивка"],
        "Усиление из клёпаной кожи": ["enhancements", "Клёпаная кожа"],
        "Усиление из укреплённой кожи": ["enhancements", "Укреплённая кожа"],
        "Фьорано": ["gear", "Вино Фиорано"],
        "Хитин главоглаза": ["components", "Хитин"],
        "Шкура медведя": ["components", "Медвежья шкура"],
        "Экстракт главоглаза": ["components", "Экстракт яда"],
        "Эльфский Гедвч": ["gear", "Эльфский гэдвх"],
        "Эрвелюс": ["gear", "Эрвелюце"],
        "Эст-Эст": ["gear", "Эст-Эст"],
        "Яйцо драконоида": ["components", "Яйцо дракопахи"],
        "Яйцо королевской виверны": ["components", "Яйцо виверны"],
        // Новые канонические предметы/компоненты
        "Рога рогатого": ["components", "Рога рогатого"],
        "Двимеритовые оковы": ["gear", "Двимеритовые оковы"],
        "Двимеритовые кандалы": ["gear", "Двимеритовые оковы"],
        "Зубы водной быбы": ["components", "Зубы водной бабы"],
        "Зубы водной бабы": ["components", "Зубы водной бабы"],
        "Панцирь василиска": ["components", "Панцирь василиска"],
        "Кожа кейрана": ["components", "Кожа кейрана"],
        "Сердце дракопахи": ["components", "Сердце дракопахи"],
        "Слюна крысолака": ["components", "Слюна крысолака"],
        "Звериная печень": ["components", "Печень зверя"],
        "Печень зверя": ["components", "Печень зверя"],
        "Уши крысы": ["components", "Крысиные уши"],
        "Крысиные уши": ["components", "Крысиные уши"],
        // Ближайшие канонические эквиваленты
        "Мех хирикки": ["components", "Мех"],
        "Перо павлина": ["components", "Перья"],
        "Чёрная волчья шкура": ["components", "Волчья шкура"],
        "Шкура берсерка": ["components", "Медвежья шкура"],
        "Шкура льва": ["components", "Шкура"],
        "Слоновая кость": ["components", "Кости животных"],
        "Яд арахноморфа": ["components", "Экстракт яда"],
        "Яд ламии": ["components", "Экстракт яда"],
        "Прах": ["components", "Дымная пыль"],
        "Ранец": ["gear", "Наплечная сумка"],
        "Карман ранца": ["gear", "Потайной карман"],
        "Помино": ["gear", "Вино"],
        "Сангреаль": ["gear", "Вино"],
        "Ривийское фруктовое": ["gear", "Пиво"],
        "Сушеное мясо": ["gear", "Сухой паёк (на 1 день)"],
        // Таблицы случайной добычи (generators)
        "Странные предметы": ["generators", "Магические предметы"],
        "Странные вещи": ["generators", "Магические предметы"],
        "Обычные безделушки": ["generators", "Обычные предметы"]
      };

      const NYMPH_SUBTYPES = new Set(["Дриада", "Нереида", "Наяда", "Гамадриада", "Лимониада", "Ореада"]);
      const outLoot = [];
      const seenKey = new Set();
      for (const row of d.system.loot) {
        if (!row) continue;
        let name = String(row.name ?? "").trim();
        let qty = String(row.quantity ?? "1").trim() || "1";
        let uuid = String(row.uuid ?? "").trim();

        // Мусорные строки парсера
        if (name === "При проверке" || name === "только" || name === "О’Дима") continue;
        if (name === "Специфическая добыча" && NYMPH_SUBTYPES.has(d.name)) continue;

        // Склейка разбитых строк и валют
        if (name === "Дымная пыль (x3d10) The") {
          name = "Дымная пыль"; qty = "3d10"; uuid = lookupUuid("components", "Дымная пыль");
        } else if (name === "Деревянная ложка" && d.name === "Стеклянный человек") {
          name = "Деревянная ложка О’Дима"; uuid = lookupUuid("gear", "Деревянная ложка О’Дима");
        } else if (name === "Кроный" || name === "Реданские кроны") {
          name = "Кроны"; uuid = "";
        } else if (name === "The Dragon’s Horde") {
          name = "Сокровищница дракона"; uuid = lookupUuid("generators", "Полностью случайный лут");
        } else if (name === "Снаряженное Оружие") {
          name = "Снаряжённое оружие";
        } else if (name === "Крысиные уши" && d.name === "Крысолак") {
          name = "Ухо крысолака"; uuid = lookupUuid("components", "Ухо крысолака");
        } else if (!uuid && LOOT_MAP[name]) {
          const [pk, canon] = LOOT_MAP[name];
          const resolved = lookupUuid(pk, canon);
          if (resolved) { name = canon; uuid = resolved; }
        }

        const dedup = `${name.toLowerCase()}|${uuid}`;
        if (seenKey.has(dedup)) continue;
        seenKey.add(dedup);
        outLoot.push({ name, quantity: qty, uuid });
      }
      d.system.loot = outLoot;
    }
  } },

  /* --- Таблицы: названия без англицизмов и опечаток (id сохраняются) --- */
  ...[
    ["Крит. провал атака/защита без оружия", "Критический провал: атака/защита без оружия"],
    ["Крит. провал атаки ближнего боя", "Критический провал: атака ближнего боя"],
    ["Крит. провал дистанционная атака", "Критический провал: дистанционная атака"],
    ["Крит. провал защита оружием", "Критический провал: защита оружием"],
    ["Лёгкие крит. вунды", "Лёгкие критические ранения"],
    ["Средние крит. вунды", "Средние критические ранения"],
    ["Тяжёлых крит. вунды", "Тяжёлые критические ранения"],
    ["Смертельных крит. вунды", "Смертельные критические ранения"],
    ["Маг. провал", "Магический провал"],
    ["Потеря упр. скакуном (Наездник)", "Потеря управления скакуном (наездник)"],
    ["Потеря упр. скакуном (Скакун)", "Потеря управления скакуном (скакун)"],
    ["Потеря упр. транспортом", "Потеря управления транспортом"],
    ["Урон частям монстров", "Урон по частям чудовищ"]
  ].map(([from, to]) => ({ op: "rename", pack: "tables", from, to, exact: true })),

  /* ------------- Стандартные SVG Foundry (icons/svg/*) — на рисованные значки и свои медальоны (PLAN 4.306) ------------- */
  // Строки таблиц: d20 ядра (чёрный на тёмном фоне не виден) — кованая d10 системы; в «Ведьмаке» бросают d10
  { op: "deep", set: { img: "systems/vedmak/assets/glyphs/die-ok.svg" },
    where: o => "range" in (o ?? {}) && ["icons/svg/d20-black.svg", "icons/svg/d20-grey.svg", "icons/svg/circle.svg"].includes(o.img) },
  { op: "deep", set: { img: "icons/magic/death/undead-ghost-scream-teal.webp" },
    where: o => "range" in (o ?? {}) && o.img === "icons/svg/mystery-man.svg" },
  // Сами таблицы: генераторы и жизненный путь — свиток, «Исключительные» — демон, «Ведьмачьи знаки» — Аард
  { op: "deep", set: { img: "icons/sundries/scrolls/scroll-worn-tan.webp" },
    where: o => Array.isArray(o?.results) && ["icons/svg/d20-black.svg", "icons/svg/d20-grey.svg", "icons/svg/circle.svg"].includes(o.img) },
  { op: "deep", set: { img: "icons/creatures/unholy/demon-horned-winged-laughing.webp" },
    where: o => Array.isArray(o?.results) && o.img === "icons/svg/biohazard.svg" },
  { op: "deep", set: { img: "systems/vedmak/assets/fan/magic/sg-aard.webp" },
    where: o => Array.isArray(o?.results) && o.img === "icons/svg/explosion.svg" },
  // Существа без портрета — силуэт ядра заменён: демоны «Тома Хаоса», звери — рисунки Foundry, слон — свой медальон
  ...[
    ["Касглидд", "icons/creatures/unholy/demon-horned-black-yellow.webp"],
    ["Касглидд (великий)", "icons/creatures/unholy/demon-winged-horned-orange.webp"],
    ["Краб", "icons/environment/creatures/crustacean-crab-yellow.webp"],
    ["Черепаха", "icons/creatures/reptiles/turtle-shell-glowing-green.webp"],
    ["Хирикка", "icons/creatures/mammals/cat-hunched-glowing-red.webp"],
    ["Слон", "systems/vedmak/assets/icons/beast-elephant.svg"]
  ].map(([name, img]) => ({ op: "set", pack: "bestiary", name, set: { img, "prototypeToken.texture.src": img } })),
  // Ёмкости по описаниям (PLAN 4.332): «вмещает 15 кг небольших предметов» и т. п. — вместимость и предел размера;
  // таблица — module/config/containers.mjs (её же берут разовая правка мира и хук создания вещи)
  ...[
    "Корзина", "Поясная сумка", "Мешок", "Наплечная сумка", "Потайной карман", "Деревянный сундук", "Большой деревянный сундук",
    "Скрытый сундук", "Перемётная сума", "Военная перемётная сума", "Чехол для лука", "Плащ с карманами", "Потайное отделение",
    "Хранилище", "Выдвижной Желоб"
  ].map(name => {
    const p = containerPreset({ name });
    return { op: "set", pack: "gear", name, set: { "system.container.mode": "on", "system.container.capacity": p.capacity, "system.container.maxSize": p.maxSize } };
  })
];

/* -------------------------------------------------------------------------- */

const ACTOR_PACKS = ["bestiary"];

function setPath(obj, key, value) {
  const parts = key.split(".");
  let o = obj;
  for (const k of parts.slice(0, -1)) o = (o[k] ??= {});
  o[parts.at(-1)] = value;
}

/** Заменить подстроку (или точное совпадение при exact=true) во всех строках документа (рекурсивно). */
function replaceStrings(value, from, to, exact = false) {
  if (typeof value === "string") return exact ? (value === from ? to : value) : (value.includes(from) ? value.split(from).join(to) : value);
  if (Array.isArray(value)) return value.map(v => replaceStrings(v, from, to, exact));
  if (value && typeof value === "object") {
    for (const k of Object.keys(value)) value[k] = replaceStrings(value[k], from, to, exact);
  }
  return value;
}

/** Копии предмета с тем же именем в инвентаре существ. */
function embeddedCopies(packs, name) {
  return ACTOR_PACKS.flatMap(pk => (packs[pk] ?? []).flatMap(actor => (actor.items ?? []).filter(i => i.name === name)));
}

/**
 * Применить правки к загруженным источникам компендиумов.
 * @param {Record<string, object[]>} packs — имя пакета → массив документов (меняется на месте)
 * @returns {{applied: number, skipped: string[]}}
 */
export function applyOverrides(packs) {
  let applied = 0;
  const skipped = [];
  const find = (pack, name, where) => (packs[pack] ?? []).find(d => d.name === name && (!where || where(d)));

  for (const o of OVERRIDES) {
    const docs = packs[o.pack];
    if (!docs && o.op !== "deep") { skipped.push(`${o.op} ${o.pack}: пакета нет`); continue; }

    if (o.op === "rename") {
      const doc = find(o.pack, o.from, o.where);
      if (!doc) {
        if (!find(o.pack, o.to, o.where)) skipped.push(`rename ${o.pack}: нет «${o.from}»`);
        continue;
      }
      if (o.where) doc.name = o.to;
      else for (const list of Object.values(packs)) for (const d of list) replaceStrings(d, o.from, o.to, !!o.exact);
      applied++;
    } else if (o.op === "set") {
      const doc = find(o.pack, o.name, o.where);
      if (!doc) { skipped.push(`set ${o.pack}: нет «${o.name}»`); continue; }
      for (const target of [doc, ...embeddedCopies(packs, o.name)]) {
        for (const [key, value] of Object.entries(o.set ?? {})) {
          if (key === "folder" && target !== doc) continue;
          setPath(target, key, structuredClone(value));
        }
        o.fix?.(target, packs);
      }
      applied++;
    } else if (o.op === "each") {
      for (const doc of packs[o.pack] ?? []) {
        if (o.where && !o.where(doc)) continue;
        for (const [key, value] of Object.entries(o.set ?? {})) setPath(doc, key, structuredClone(value));
        o.fix?.(doc, packs);
      }
      applied++;
    } else if (o.op === "remove") {
      const i = docs.findIndex(d => d.name === o.name && (!o.where || o.where(d)));
      if (i < 0) continue;
      const old = docs[i];
      if (o.into) {
        const targetPack = o.intoPack ?? o.pack;
        const keep = find(targetPack, o.into);
        if (keep) {
          const oldDocType = ACTOR_PACKS.includes(o.pack) ? "Actor" : "Item";
          const newDocType = ACTOR_PACKS.includes(targetPack) ? "Actor" : "Item";
          const oldId = old._id ?? stableId(`${o.pack}:${old.type}:${old.name}`);
          const newId = keep._id ?? stableId(`${targetPack}:${keep.type}:${keep.name}`);
          const oldUuid = `Compendium.vedmak.${o.pack}.${oldDocType}.${oldId}`;
          const newUuid = `Compendium.vedmak.${targetPack}.${newDocType}.${newId}`;
          const rewire = v => {
            if (Array.isArray(v)) { v.forEach(rewire); return; }
            if (!v || typeof v !== "object") return;
            if (v.documentUuid === oldUuid) { v.documentUuid = newUuid; v.name = keep.name; if (keep.img) v.img = keep.img; }
            if (v.uuid === oldUuid) { v.uuid = newUuid; if (v.name === old.name) v.name = keep.name; }
            for (const k of Object.keys(v)) {
              if (typeof v[k] === "string" && v[k].includes(oldUuid)) v[k] = v[k].split(oldUuid).join(newUuid);
              else rewire(v[k]);
            }
          };
          for (const list of Object.values(packs)) rewire(list);
          if (o.replaceEmbedded) {
            for (const pk of ["bestiary", "pregens"]) {
              for (const actor of packs[pk] ?? []) {
                for (let idx = 0; idx < (actor.items ?? []).length; idx++) {
                  if (actor.items[idx].name === o.name) {
                    const copy = structuredClone(keep);
                    copy._id = actor.items[idx]._id;
                    if (actor.items[idx].system?.quantity != null && copy.system?.quantity != null) {
                      copy.system.quantity = actor.items[idx].system.quantity;
                    }
                    actor.items[idx] = copy;
                  }
                }
              }
            }
          }
        }
      }
      docs.splice(i, 1);
      // Чертёж, который делает удалённый предмет (если предмет не заменён другим с тем же назначением)
      if (!o.into) {
        const recipes = packs.recipes ?? [];
        for (let j = recipes.length - 1; j >= 0; j--) if (recipes[j].system?.result?.name === o.name) recipes.splice(j, 1);
      }
      applied++;
    } else if (o.op === "loot") {
      for (const doc of docs) {
        if (!o.where(doc)) continue;
        const loot = doc.system.loot ??= [];
        if (!loot.some(l => l.name === o.row.name)) loot.push(structuredClone(o.row));
      }
      applied++;
    } else if (o.op === "deep") {
      let n = 0;
      const walk = v => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (!v || typeof v !== "object") return;
        if (o.where(v)) { for (const [key, value] of Object.entries(o.set)) setPath(v, key, structuredClone(value)); o.fix?.(v); n++; return; }
        for (const x of Object.values(v)) walk(x);
      };
      for (const list of Object.values(packs)) walk(list);
      if (n) applied++; else skipped.push("deep: совпадений нет");
    } else if (o.op === "copy") {
      if (find(o.pack, o.name)) continue;
      const src = find(o.pack, o.from);
      if (!src) { skipped.push(`copy ${o.pack}: нет «${o.from}»`); continue; }
      const doc = structuredClone(src);
      delete doc._id;
      doc.name = o.name;
      for (const [key, value] of Object.entries(o.set ?? {})) setPath(doc, key, structuredClone(value));
      docs.splice(docs.indexOf(src) + 1, 0, doc);
      applied++;
    }
  }
  applied += injectCombatTechniquesPacks(packs);
  applied += injectPerformanceEnhancingPacks(packs);
  applied += injectHuntersPathPacks(packs);
  applied += injectCampaignChroniclesPacks(packs);
  applied += relinkForeignComponents(packs);
  applied += fixMonsterWeaponReliability(packs);
  return { applied, skipped };
}

/** Аудит R3 (DATA-4): естественные атаки чудовищ с надёжностью «10/0» — максимум как значение (как у остальных). */
function fixMonsterWeaponReliability(packs) {
  let fixed = 0;
  for (const d of packs.bestiary ?? []) {
    for (const i of d.items ?? []) {
      const r = i?.type === "weapon" ? i.system?.reliability : null;
      if (r && !(r.max > 0) && r.value > 0) { r.max = r.value; fixed++; }
    }
  }
  return fixed;
}

/**
 * Аудит R3 (DATA-2): ссылки журналов на чужой компендиум «the-ultimate-witcher.komponenty» (журнал «Собирательство»)
 * переводятся на компоненты системы по подписи ссылки; не нашли — остаётся просто текст подписи.
 * @returns {number} число исправленных ссылок
 */
function relinkForeignComponents(packs) {
  const norm = s => String(s ?? "").toLowerCase().replace(/ё/g, "е").replace(/\s*-\s*/g, "-").replace(/\s+/g, " ").trim();
  const ALIASES = { "листья вольчего алоэ": "листья волчьего алоэ" };
  const index = new Map();
  for (const pack of ["components", "alchemy", "gear"]) {
    for (const d of packs[pack] ?? []) if (d?._id && !index.has(norm(d.name))) index.set(norm(d.name), `Compendium.vedmak.${pack}.Item.${d._id}`);
  }
  const re = /@(?:UUID|Compendium)\[[^\]]*the-ultimate-witcher\.komponenty[^\]]*\](?:\{([^}]*)\})?/g;
  let fixed = 0;
  for (const doc of packs.rules ?? []) {
    for (const page of doc.pages ?? []) {
      const html = page?.text?.content;
      if (typeof html !== "string" || !html.includes("the-ultimate-witcher.komponenty")) continue;
      page.text.content = html.replace(re, (_m, label = "") => {
        fixed++;
        const key = norm(label);
        const uuid = index.get(ALIASES[key] ?? key);
        return uuid ? `@UUID[${uuid}]{${label}}` : label;
      });
    }
  }
  return fixed;
}

/* ------------------------------ Правки текстов (PLAN 4.270) ------------------------------ */

const EDITS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "text-edits");

/**
 * Правки текстов поверх генераторов: data/text-edits/*.json — {"edits": [{"from": "…", "to": "…"}]}. Поле, равное
 * «from» целиком (после обрезки пробелов), заменяется на «to» во всех пакетах сразу — так правка доходит и до копий
 * (готовые персонажи, инвентарь существ). Правка, которой нечего менять, попадает в отчёт «устарела»: текст
 * генератора изменился, её надо пересмотреть.
 * @param {Record<string, object[]>} packs
 * @returns {{applied: number, fields: number, unused: string[]}}
 */
export function applyTextEdits(packs) {
  const map = new Map();
  if (fs.existsSync(EDITS_DIR)) {
    for (const f of fs.readdirSync(EDITS_DIR).filter(f => f.endsWith(".json") && f !== "index.json").sort()) {
      const data = JSON.parse(fs.readFileSync(path.join(EDITS_DIR, f), "utf8"));
      for (const e of data.edits ?? []) if (e.from && e.to && e.from !== e.to) map.set(e.from.trim(), { to: e.to, file: f, used: 0 });
    }
  }
  if (!map.size) return { applied: 0, fields: 0, unused: [] };
  let fields = 0;
  const walk = value => {
    if (typeof value === "string") {
      const hit = map.get(value.trim());
      if (!hit) return value;
      hit.used++; fields++;
      return hit.to;
    }
    if (Array.isArray(value)) { for (let i = 0; i < value.length; i++) value[i] = walk(value[i]); return value; }
    if (value && typeof value === "object") for (const k of Object.keys(value)) value[k] = walk(value[k]);
    return value;
  };
  for (const list of Object.values(packs)) for (const doc of list) walk(doc);
  const all = [...map.values()];
  return { applied: all.filter(e => e.used).length, fields,
    unused: [...map.entries()].filter(([, e]) => !e.used).map(([from, e]) => `${e.file}: «${from.slice(0, 50)}…»`) };
}
