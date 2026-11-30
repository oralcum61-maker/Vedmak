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

export const OVERRIDES = [
  /* Высший вампир: правки 12.10 сняты — homebrew v3 (PLAN 4.269) пишет регенерацию ступенями и 2/4/6 событий жизни
     прямо в источник (_tools/data/extra/vysshie-vampiry.json) */

  /* ---------------------------- Оружие (30.09) ---------------------------- */
  { op: "set", pack: "weapons", name: "Красная алебарда", set: { img: "icons/weapons/polearms/halberd-crescent-engraved-steel.webp" } },
  { op: "remove", pack: "weapons", name: "Партизан" },
  // Картинка кистеня — боевой молот: её получает молот горца, а он становится «Боевым молотом»
  { op: "rename", pack: "weapons", from: "Молот горца", to: "Боевой молот" },
  { op: "set", pack: "weapons", name: "Боевой молот", set: {
    img: `${W}t3-mace-knight2.webp`,
    "system.description": p("Одноручный молот с тяжёлым бойком и клювом на обухе. Бойком ломают кости сквозь доспех, клювом его пробивают.")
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
  { op: "set", pack: "recipes", name: "Чертеж: Краснолюдские пробивные боеприпасы (x5)", set: { "system.dc": 18 } },
  { op: "set", pack: "recipes", name: "Чертёж: Скеллигский шлем", set: { "system.time": "6 часов" } },
  { op: "rename", pack: "recipes", from: "Улучшенное ествественное оружее", to: "Улучшенное естественное оружие" },
  // «Ламия» («Лорды и земли», стр. 14): урон в модуле пуст — кровотечение 100 % срабатывало только от бонуса Тел
  { op: "set", pack: "weapons", name: "Ламия", set: {
    "system.damage": "3d6+1", "system.accuracy": -1, "system.damageTypes": ["slashing"],
    "system.reliability": { value: 5, max: 5 } } },
  // Мутагены-«цвета» модуля — добыча чудовищ (вид не назван): цвет по названию (у синего и зелёного стоял красный)
  // и понятный текст вместо «N/A»; какой именно мутаген — решает ведущий
  ...[["Красный мутаген", "red"], ["Синий мутаген", "blue"], ["Зеленый мутаген", "green"]].map(([name, color]) => ({
    op: "set", pack: "alchemy", name, set: {
      "system.mutagen.color": color, "system.mutagen.minor": "",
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
    "system.description": p("Метеоритная сталь и дымная пыль, вплавленные в предмет: четыре часа работы и проверка Ремесла (СЛ 25) дают ему пустую ячейку усиления. В неё войдут только руны и глифы. У предмета должны быть полная надёжность или ПБ; больше трёх ячеек не бывает.")
  } },
  // «Маг огня» («Офир и Зеррикания», стр. 26–27): «Магические способности: 0» — опечатка книги (Энергия 5, ветви
  // магические); стартовая магия как у «Мага воды» той же книги — 6 заклинаний и 2 ритуала (решение 10.10)
  { op: "set", pack: "professions", name: "Маг огня", set: { "system.magicQuota.spell": 6, "system.magicQuota.ritual": 2 } },
  // «Аристократ» («Лорды и земли», стр. 10): в модуле не было навыков, снаряжения и денег — по книге (PLAN 4.253).
  // Навыки: Внимание, 1 боевой, Обман, Образование, Внешний вид, Понимание людей, Лидерство, Убеждение, Верховая езда,
  // Этикет; снаряжение — 5 из 9; 200 × 2d6 крон
  { op: "set", pack: "professions", name: "Аристократ", set: {
    "system.skills": ["awareness", "deceit", "education", "grooming", "perception", "leadership", "persuasion", "riding", "etiquette"],
    "system.skillChoices": [{ label: "Боевой навык (выберите 1)", count: 1,
      options: ["melee", "brawling", "staffSpear", "smallBlades", "swordsmanship", "athletics", "crossbow", "archery"] }],
    "system.gearChoice": { count: 5, options: ["Эсбода", "Модная одежда", "Лошадь", "Невидимые чернила", "Дневник/гроссбух",
      "Набор для макияжа", "Духи/одеколон", "Потайной карман", "Письменные принадлежности"] },
    "system.startingMoney": 200
  } },
  { op: "deep", set: {}, where: o => o?.key === "aristocrat" && typeof o.description === "string" && o.description.includes(ARISTOCRAT_STUB),
    fix: o => { o.description = o.description.replace(ARISTOCRAT_STUB, ARISTOCRAT_KIT); } },

  /* ------------------------ Проход по текстам: данные (PLAN 4.270, 30.11) ------------------------ */
  // «Эльфский зефар» — лук с четырьмя плечами, а в данных был посохом (категория, навык Древковое оружие, папка)
  { op: "set", pack: "weapons", name: "Эльфский зефар", set: { "system.category": "bow", "system.skill": "archery", folder: ["Луки", "Людей"] } },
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
  ].map(([name, img]) => ({ op: "set", pack: "gear", name, set: { img } }))
];

/* -------------------------------------------------------------------------- */

const ACTOR_PACKS = ["bestiary"];

function setPath(obj, key, value) {
  const parts = key.split(".");
  let o = obj;
  for (const k of parts.slice(0, -1)) o = (o[k] ??= {});
  o[parts.at(-1)] = value;
}

/** Заменить подстроку во всех строках документа (рекурсивно). */
function replaceStrings(value, from, to) {
  if (typeof value === "string") return value.includes(from) ? value.split(from).join(to) : value;
  if (Array.isArray(value)) return value.map(v => replaceStrings(v, from, to));
  if (value && typeof value === "object") {
    for (const k of Object.keys(value)) value[k] = replaceStrings(value[k], from, to);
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
  const find = (pack, name) => (packs[pack] ?? []).find(d => d.name === name);

  for (const o of OVERRIDES) {
    const docs = packs[o.pack];
    if (!docs && o.op !== "deep") { skipped.push(`${o.op} ${o.pack}: пакета нет`); continue; }

    if (o.op === "rename") {
      const doc = find(o.pack, o.from);
      if (!doc) {
        if (!find(o.pack, o.to)) skipped.push(`rename ${o.pack}: нет «${o.from}»`);
        continue;
      }
      for (const list of Object.values(packs)) for (const d of list) replaceStrings(d, o.from, o.to);
      applied++;
    } else if (o.op === "set") {
      const doc = find(o.pack, o.name);
      if (!doc) { skipped.push(`set ${o.pack}: нет «${o.name}»`); continue; }
      for (const target of [doc, ...embeddedCopies(packs, o.name)]) {
        for (const [key, value] of Object.entries(o.set)) {
          if (key === "folder" && target !== doc) continue;
          setPath(target, key, structuredClone(value));
        }
      }
      applied++;
    } else if (o.op === "each") {
      for (const doc of packs[o.pack] ?? []) for (const [key, value] of Object.entries(o.set)) setPath(doc, key, structuredClone(value));
      applied++;
    } else if (o.op === "remove") {
      const i = docs.findIndex(d => d.name === o.name);
      if (i < 0) continue;
      docs.splice(i, 1);
      // Чертёж, который делает удалённый предмет
      const recipes = packs.recipes ?? [];
      for (let j = recipes.length - 1; j >= 0; j--) if (recipes[j].system?.result?.name === o.name) recipes.splice(j, 1);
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
  return { applied, skipped };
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
