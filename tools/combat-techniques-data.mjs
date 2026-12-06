// Контент компендиумов опционального хоумрула «Боевые приёмы для НРИ „Ведьмак“».
// Внедряется в память перед сборкой LevelDB (tools/build-packs.mjs) и статической проверкой (tools/check.mjs)
// через tools/pack-overrides.mjs. Все документы помечены флагом flags.vedmak.homebrew = "combatTechniques".

const BOOK = "Боевые приёмы";
const TAG = "combatTechniques";
const hbFlags = (extra = {}) => ({ vedmak: { homebrew: TAG, ...extra } });
const p = (...parts) => parts.filter(Boolean).map(t => `<p>${t}</p>`).join("");

const EMPTY_SUBSTANCES = {
  vitriol: 0, rebis: 0, aether: 0, quebrith: 0,
  hydragenum: 0, vermilion: 0, sol: 0, caelum: 0, fulgur: 0
};

const FORGE_METALS = new Set([
  "Сталь", "Железо", "Тёмная сталь", "Тёмное железо", "Махакамская сталь",
  "Двимерит", "Махакамский двимерит", "Метеорит", "Серебро",
  "Третогорская сталь", "Золото", "Зерриканская сталь", "Сияющая сталь"
]);

const TIERS = {
  novice: { folder: ["Новичок"], days: "4 дня", ip: 10, dc: 14, checksNeeded: 2 },
  adept:  { folder: ["Адепт"],   days: "1 неделя", ip: 20, dc: 18, checksNeeded: 4 },
  expert: { folder: ["Эксперт"], days: "3 недели", ip: 30, dc: 22, checksNeeded: 6 }
};

function makeTechnique(t) {
  const cfg = TIERS[t.tier];
  return {
    name: t.name,
    type: "technique",
    img: t.img,
    folder: t.folder ?? cfg.folder,
    system: {
      description: p(t.desc),
      key: t.key,
      tier: t.tier,
      isReaction: !!t.isReaction,
      isMovement: !!t.isMovement,
      isSchool: !!t.isSchool,
      schoolKey: t.schoolKey ?? "",
      alt: !!t.alt,
      staCost: t.staCost ?? 0,
      trigger: t.trigger ?? "Пассивный",
      learned: true,
      training: {
        days: cfg.days,
        ip: cfg.ip,
        dc: cfg.dc,
        checksNeeded: cfg.checksNeeded,
        checksPassed: 0,
        checksText: t.checksText,
        skills: t.skills
      },
      mods: t.mods ?? [],
      source: { book: BOOK, page: String(t.page) }
    },
    flags: hbFlags()
  };
}

function makeWeapon(w) {
  return {
    name: w.name,
    type: "weapon",
    img: w.img,
    folder: w.folder,
    system: {
      description: p(...(Array.isArray(w.desc) ? w.desc : [w.desc])),
      quantity: 1,
      weight: w.weight,
      cost: w.cost,
      availability: w.availability ?? "unique",
      concealment: w.concealment ?? "none",
      equipped: false,
      stored: false,
      source: { book: BOOK, page: String(w.page) },
      category: w.category ?? "sword",
      skill: w.skill ?? "swordsmanship",
      accuracy: w.accuracy ?? 0,
      damage: w.damage,
      damageTypes: w.damageTypes,
      reliability: { value: w.reliability, max: w.reliability },
      hands: w.hands ?? 1,
      range: w.range ?? "",
      attackSpeed: 1,
      effects: (w.effects ?? []).map(e => ({ key: e.key, value: e.value ?? "", source: "", slots: 0 })),
      enhancementSlots: w.enhancementSlots ?? 0,
      silverDamage: w.silverDamage ?? "",
      relic: false,
      mods: [],
      oil: { name: "", target: "", until: 0 },
      crossbowMods: []
    },
    flags: hbFlags(w.witcherWeapon ? { witcherWeapon: true } : {})
  };
}

function makeArmor(a) {
  const sp = {};
  for (const loc of ["head", "torso", "rightArm", "leftArm", "rightLeg", "leftLeg"]) {
    const val = a.covers.includes(loc) ? a.sp : 0;
    sp[loc] = { value: val, max: val };
  }
  return {
    name: a.name,
    type: "armor",
    img: a.img,
    folder: ["Комплекты ведьмаков (хоумрул)"],
    system: {
      description: p(a.lore, a.effectsText),
      quantity: 1,
      weight: a.weight,
      cost: a.cost,
      availability: "unique",
      concealment: "none",
      equipped: false,
      stored: false,
      source: { book: BOOK, page: "12" },
      weightClass: a.weightClass,
      isShield: false,
      sp,
      reliability: { value: 0, max: 0 },
      encumbrance: a.encumbrance,
      enhancementSlots: a.enhancementSlots ?? 3,
      resistances: {
        slashing: false, piercing: false, bludgeoning: false,
        elemental: false, bleeding: false, poison: false
      },
      effectsText: a.effectsText,
      relic: false,
      mods: [],
      enhancements: []
    },
    flags: hbFlags({
      witcherSet: a.setKey,
      witcherSetSlot: a.slot,
      ...(a.hasVisor ? { hasVisor: true, visorDown: false } : {})
    })
  };
}

function makeRecipe(r) {
  const components = r.components.map(([name, quantity]) => ({ name, quantity }));
  const needsForge = r.needsForge ?? components.some(c => FORGE_METALS.has(c.name));
  const compLine = `Компоненты: ${components.map(c => `${c.name} ×${c.quantity}`).join(", ")}.`;
  const descParts = [compLine];
  if (needsForge) descParts.push("Нужна кузница (металлические компоненты).");
  return {
    name: `Чертёж: ${r.resultName}`,
    type: "recipe",
    img: r.img,
    folder: r.folder,
    system: {
      description: p(...descParts),
      kind: "blueprint",
      category: r.category,
      level: r.level,
      dc: r.dc,
      time: r.time,
      skill: "crafting",
      components,
      substances: { ...EMPTY_SUBSTANCES },
      result: { name: r.resultName, type: r.resultType, quantity: 1 },
      surcharge: r.surcharge,
      cost: r.cost ?? 0,
      needsForge,
      memorized: false,
      quantity: 1,
      weight: 0,
      source: { book: BOOK, page: String(r.page) }
    },
    flags: hbFlags()
  };
}

/* ========================================================================== */
/*  A. 56 боевых приёмов (стр. 3–6)                                           */
/* ========================================================================== */

const TECHNIQUES = [
  /* ----------------------------- Новичок (26) ----------------------------- */
  {
    key: "aggressiveReposition", tier: "novice", page: 3,
    name: "Агрессивное изменение позиции",
    img: "icons/skills/movement/figure-running-gray.webp",
    isReaction: true, staCost: 1,
    trigger: "Враг отступает Изменением позиции",
    checksText: "Атлетика ×2", skills: ["athletics"],
    desc: "Всякий раз, когда вы атакуете противника и он применяет против вас Изменение позиции, отступая, вы можете потратить реакцию и 1 Вын, чтобы преследовать его на расстоянии до половины вашей Скор. Эту реакцию можно выполнить между ударами быстрой атаки."
  },
  {
    key: "blockAndStrike", tier: "novice", page: 3,
    name: "Блок и удар",
    img: "icons/skills/melee/shield-block-bash-yellow.webp",
    isReaction: true, staCost: 1,
    trigger: "Успешный блок или парирование щитом",
    checksText: "Ближний бой ×2", skills: ["melee"],
    desc: "Когда вы успешно блокируете или парируете атаку щитом, вы можете потратить 1 Вын и реакцию, чтобы один раз атаковать тем оружием, что держите в другой руке. Противник не может использовать для защиты от этой атаки оружие, которое вы только что заблокировали или парировали; удар наносит обычный урон."
  },
  {
    key: "fistFighting", tier: "novice", page: 3,
    name: "Кулачный бой",
    img: "icons/skills/melee/unarmed-punch-fist-yellow-red.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный",
    checksText: "Борьба ×2", skills: ["brawling"],
    desc: "Ваши удары руками получают +1 к точности и +2 к урону."
  },
  {
    key: "brilliantDistraction", tier: "novice", page: 3,
    name: "Блестящее отвлечение",
    img: "icons/skills/melee/sword-echo-stylized-tan.webp",
    isReaction: false, staCost: 0,
    trigger: "Успешный финт",
    checksText: "любой фехтовальный навык ×1, Обман ×1", skills: ["anyFencing", "deceit"],
    desc: "Когда вы успешно проводите финт, выберите одно оружие жертвы (включая щит, если он есть). Противник не может использовать это оружие, чтобы блокировать или парировать ваш второй удар быстрой атаки, и теряет все преимущества боя парным оружием до начала вашего следующего хода."
  },
  {
    key: "distanceControl", tier: "novice", page: 3,
    name: "Контроль дистанции",
    img: "icons/skills/melee/strike-polearm-light-orange.webp",
    isReaction: true, staCost: 2,
    trigger: "Враг входит/выходит из зоны Длинного оружия",
    checksText: "Владение древковым оружием ×2", skills: ["staffSpear"],
    desc: "Используя реакцию и потратив 2 Вын, вы можете атаковать любым оружием ближнего боя с эффектом Длинное (или большей досягаемостью) любого противника, который пытается войти в пределы досягаемости вашего оружия или выйти из них, нанося обычный урон. Если у вашего оружия есть эффект Разбег, вы применяете его дополнительный урон против атакующего с разбега врага."
  },
  {
    key: "counterattack", tier: "novice", page: 3,
    name: "Контратака",
    img: "icons/skills/melee/swords-parry-block-yellow.webp",
    isReaction: true, staCost: 2,
    trigger: "Успешное парирование атаки",
    checksText: "Борьба ×1, любой другой фехтовальный навык ×1", skills: ["brawling", "anyFencing"],
    desc: "Когда вы парируете атаку, вы можете использовать реакцию и потратить 2 Вын, чтобы атаковать того же противника ударом рукой, ударом ногой, ударом эфесом, толчком или захватом. Противник не может использовать только что парированное оружие для защиты от этой атаки."
  },
  {
    key: "mercilessStrike", tier: "novice", page: 3,
    name: "Удар без пощады",
    img: "icons/skills/melee/strike-sword-blood-red.webp",
    isReaction: true, staCost: 2,
    trigger: "Сбили с ног соседнего врага",
    checksText: "любой фехтовальный навык ×1, Храбрость ×1", skills: ["anyFencing", "courage"],
    desc: "Всякий раз, когда вы сбиваете с ног соседнего противника, вы можете потратить 2 Вын и использовать реакцию, чтобы нанести по нему сильную атаку."
  },
  {
    key: "slashAndThrust", tier: "novice", page: 3,
    name: "Рубка и укол",
    img: "icons/skills/melee/blade-tips-double-blue.webp",
    isReaction: false, staCost: 0,
    trigger: "Быстрая атака разными типами урона",
    checksText: "любой фехтовальный навык ×2", skills: ["anyFencing"],
    desc: "Выполняя два удара быстрой атаки одним и тем же оружием, способным наносить разные типы урона, вы получаете +1 ко второму броску атаки, если два удара различаются по типу (например, режущий и колющий удары мечом)."
  },
  {
    key: "dirtyFighting", tier: "novice", page: 3,
    name: "Грязный бой",
    img: "icons/skills/wounds/injury-eyes-blood-red.webp",
    isReaction: false, staCost: 3,
    trigger: "Способность «Прямо в глаз»",
    checksText: "Прямо в глаз ×1, Ловкость рук ×1", skills: ["sleight"],
    desc: "Вы можете потратить 3 Вын, чтобы применить способность «Прямо в глаз» вместо одного из ударов быстрой атаки. Кроме того, вы можете выполнить «Прямо в глаз» как сильную атаку (со штрафом −5 вместо −3), нанося при попадании двойной урон."
  },
  {
    key: "bladeRelease", tier: "novice", page: 3,
    name: "Освобождение клинка",
    img: "icons/skills/melee/sword-damaged-bent.webp",
    isReaction: true, staCost: 1,
    trigger: "Вашу атаку парировали / Отбив и удар",
    checksText: "любой фехтовальный навык ×1, Уклонение/Изворотливость ×1", skills: ["anyFencing", "dodge"],
    desc: "Если вашу атаку парировали, вы можете использовать реакцию и потратить 1 Вын, чтобы избежать ошеломления. Этот приём также позволяет избежать эффектов вражеского действия «Отбив и удар»."
  },
  {
    key: "dualWeaponDefense", tier: "novice", page: 4,
    name: "Защита парным оружием",
    img: "icons/skills/melee/swords-parry-block-blue.webp",
    isReaction: true, staCost: 2,
    trigger: "Вас атакуют при двух оружиях в руках",
    checksText: "любой фехтовальный навык ×2", skills: ["anyFencing"],
    desc: "Если вас атакуют, когда у вас в руках два разных вида оружия (щит считается оружием), вы можете использовать реакцию и потратить 2 Вын, чтобы блокировать атаку сразу обоими предметами. Если преуспел хотя бы один блок, атака отменяется как обычно. Если преуспели оба блока, защита считается парированием: противник оказывается ошеломлён, а ваше оружие не теряет надёжность."
  },
  {
    key: "desperateDefense", tier: "novice", page: 4,
    name: "Отчаянная защита",
    img: "icons/magic/defensive/barrier-shield-dome-deflect-blue.webp",
    isReaction: true, staCost: 3,
    trigger: "Вас атакуют",
    checksText: "любой фехтовальный навык ×1, Атлетика ×1", skills: ["anyFencing", "athletics"],
    desc: "Когда вас атакуют, вы можете использовать реакцию и потратить 3 Вын, чтобы объединить блокирование или парирование с уклонением. Если любая из двух защит преуспела, вы избегаете атаки. Уклонением может быть как обычное Уклонение, так и Изменение позиции."
  },
  {
    key: "hipThrow", tier: "novice", page: 4,
    name: "Бросок через бедро",
    img: "icons/skills/wounds/injury-body-pain-gray.webp",
    isReaction: true, staCost: 2,
    trigger: "Успешный Толчок, Захват, Разоружение, удар рукой или эфесом",
    checksText: "Борьба ×1, Сила ×1", skills: ["brawling", "physique"],
    desc: "Всякий раз, когда вы успешно выполняете против врага Толчок, Захват, Разоружение, удар рукой или удар эфесом, вы можете использовать реакцию и потратить 2 Вын, чтобы немедленно попытаться выполнить Подсечку / Бросок. Если перед этим вы использовали Толчок, вы сами решаете, упадёт ли враг до того, как его оттолкнёт, или после. Если вы удерживали врага в Захвате, при успехе Броска вы должны либо отпустить его, либо упасть вместе с ним."
  },
  {
    key: "infantryDrill", tier: "novice", page: 4,
    name: "Пехотная выучка",
    img: "icons/skills/melee/strike-weapon-polearm-ice-blue.webp",
    isReaction: true, staCost: 2,
    trigger: "Взяли в Захват конного врага",
    checksText: "Тактика ×1, Храбрость ×1", skills: ["tactics", "courage"],
    desc: "Всякий раз, когда вы берёте в Захват конного противника, вы можете потратить 2 Вын и использовать реакцию, чтобы попытаться стащить его из седла. Вы должны превзойти его проверку Верховой езды своей проверкой Силы. При успехе вы сдёргиваете врага из седла, и он падает с высоты 2 метра."
  },
  {
    key: "lunge", tier: "novice", page: 4,
    name: "Выпад",
    img: "icons/skills/melee/strike-sword-stabbed-brown.webp",
    isReaction: false, isMovement: true, staCost: 3,
    trigger: "Пожертвовать перемещением в атаку",
    checksText: "любой фехтовальный навык ×1, Атлетика ×1", skills: ["anyFencing", "athletics"],
    desc: "Совершая обычную атаку любым оружием, кроме лёгких клинков, вы можете пожертвовать своим перемещением и потратить 3 Вын, чтобы увеличить досягаемость этой атаки на 1 метр. Эффект действует на все удары в рамках этого действия (например, на оба удара быстрой атаки)."
  },
  {
    key: "mordhau", tier: "novice", page: 4,
    name: "Мордшлаг",
    img: "icons/skills/melee/hand-grip-hammer-spiked-blue.webp",
    isReaction: false, staCost: 1,
    trigger: "Сильная атака мечом / Двуручник",
    checksText: "Владение мечом ×2", skills: ["swordsmanship"],
    desc: "Атакуя мечом с помощью сильной атаки или способности Двуручник, вы можете потратить 1 Вын, чтобы нанести дробящий урон и ошеломить противника. Такая атака не может вызвать отравление или кровотечение."
  },
  {
    key: "protector", tier: "novice", page: 4,
    name: "Защитник",
    img: "icons/magic/defensive/armor-shield-barrier-steel.webp",
    isReaction: true, staCost: 2,
    trigger: "Попадание по соседнему союзнику (или в ½ Скор)",
    checksText: "Храбрость ×2", skills: ["courage"],
    desc: "Всякий раз, когда противник попадает по соседнему союзнику, вы можете потратить 2 Вын и совершить проверку Храбрости со СЛ 16. При успехе вы выступаете в качестве живого щита (ОКП, с. 155–156), принимая удар на себя. Если союзник в пределах половины вашей Скор, можно потратить реакцию, чтобы подбежать и защитить его."
  },
  {
    key: "swordGrappling", tier: "novice", page: 4,
    name: "Борьба на мечах",
    img: "icons/skills/melee/hand-grip-sword-orange.webp",
    isReaction: true, staCost: 2,
    trigger: "Попадание ударом эфесом",
    checksText: "Борьба ×1, любой другой фехтовальный навык ×1", skills: ["brawling", "anyFencing"],
    desc: "Всякий раз, когда вы попадаете ударом эфесом, вы можете использовать реакцию и потратить 2 Вын, чтобы немедленно попытаться выполнить Захват, Толчок, Разоружение или Подсечку / Бросок против этого противника. Если он пытался блокировать или парировать ваш удар эфесом, он не может использовать это же оружие для блокирования или парирования вашего особого приёма."
  },
  {
    key: "shieldCover", tier: "novice", page: 4,
    name: "Прикрытие щитом",
    img: "icons/skills/melee/shield-block-gray-yellow.webp",
    isReaction: true, staCost: 2,
    trigger: "Блокируемая атака по соседнему союзнику (или в ½ Скор)",
    checksText: "Ближний бой ×2", skills: ["melee"],
    desc: "Если вы вооружены щитом, вы можете потратить 2 Вын, чтобы заблокировать любую блокируемую атаку, направленную на соседнего союзника. При провале союзник всё ещё может попытаться защититься самостоятельно, но со штрафом −2. Если союзник в пределах ½ Скор, можно потратить реакцию, чтобы подбежать и заблокировать."
  },
  {
    key: "sharpshooter", tier: "novice", page: 4,
    name: "Меткий стрелок",
    img: "icons/skills/ranged/target-bullseye-arrow-yellow.webp",
    isReaction: false, staCost: 3,
    trigger: "Способность «Точный прицел»",
    checksText: "Точный прицел ×2", skills: ["archery"],
    desc: "Используя способность «Точный прицел», вы можете потратить 3 Вын, чтобы совершать проверку против Лвк × 2 противника вместо Лвк × 3."
  },
  {
    key: "sniper", tier: "novice", page: 4,
    name: "Снайпер",
    img: "icons/skills/targeting/crosshair-scope-sniper-green.webp",
    isReaction: false, staCost: 3,
    trigger: "Способность «Прицеливание»",
    checksText: "Прицеливание ×2", skills: ["archery"],
    desc: "Используя способность «Прицеливание», вы можете потратить 3 Вын, чтобы совершать проверку против Реа × 2 противника вместо Реа × 3."
  },
  {
    key: "overcome", tier: "novice", page: 4,
    name: "Превозмогание",
    img: "icons/skills/wounds/blood-cells-vessel-red-orange.webp",
    isReaction: true, staCost: 0,
    trigger: "Получение смертельного урона",
    checksText: "Крепче стали ×1, Храбрость ×1", skills: ["courage"],
    desc: "Всякий раз, когда вы получаете смертельный урон, вы можете использовать реакцию, чтобы восстановить Выносливость и Решимость в размере вашего параметра Отдых."
  },
  {
    key: "unbreakableDefense", tier: "novice", page: 4,
    name: "Несокрушимая защита",
    img: "icons/skills/melee/shield-block-bash-blue.webp",
    isReaction: true, staCost: 1,
    trigger: "Успешное блокирование атаки",
    checksText: "Храбрость ×2", skills: ["courage"],
    desc: "Всякий раз, когда вы успешно блокируете атаку, вы можете использовать реакцию и потратить 1 Вын, чтобы совершить проверку Храбрости против того же результата атаки. При успехе вы игнорируете любое снижение надёжности оружия или щита. При блоке без оружия вы вдвое уменьшаете урон по руке и предотвращаете снижение прочности брони."
  },
  {
    key: "swordAndBuckler", tier: "novice", page: 4,
    name: "Меч и баклер",
    img: "icons/skills/melee/sword-shield-stylized-white.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный",
    checksText: "Владение мечом ×2", skills: ["swordsmanship"],
    desc: "Вы можете использовать навык Владение мечом для блокирования, парирования и атаки щитом с любым лёгким щитом."
  },
  {
    key: "seizeTheCenter", tier: "novice", page: 4,
    name: "Захват центра",
    img: "icons/skills/melee/weapons-crossed-swords-yellow.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный (Отбив и удар мечом)",
    checksText: "Владение мечом ×2", skills: ["swordsmanship"],
    desc: "Вы можете использовать любой меч для выполнения действия «Отбив и удар» без обычного штрафа −3 на отбив."
  },
  {
    key: "quickWits", tier: "novice", page: 4,
    name: "Быстрая сообразительность",
    img: "icons/skills/movement/feet-winged-boots-glowing-yellow.webp",
    isReaction: false, staCost: 2,
    trigger: "Проверка «Тактического преимущества»",
    checksText: "Атлетика ×1, Тактическое преимущество ×1", skills: ["athletics", "tactics"],
    desc: "Всякий раз, когда вы совершаете проверку способности «Тактическое преимущество», вы можете потратить 2 Вын, чтобы дополнительно переместиться на половину своей Скор."
  },

  /* ------------------------------ Адепт (15) ------------------------------ */
  {
    key: "berserkAdrenaline", tier: "adept", page: 5,
    name: "Берсерк",
    img: "icons/skills/melee/strike-axe-blood-red.webp",
    isReaction: true, staCost: 0,
    trigger: "В состоянии Неистовства или Ярости",
    checksText: "Стойкость ×2, Ярость или Неистовство ×2", skills: ["endurance"],
    desc: "Находясь в состоянии Неистовства (как воин) или Ярости (как ведьмак), вы можете потратить реакцию, чтобы получить 1 кость адреналина."
  },
  {
    key: "bull", tier: "adept", page: 5,
    name: "Буйвол",
    img: "icons/creatures/mammals/ox-bull-horned-glowing-orange.webp",
    isReaction: false, staCost: 2,
    trigger: "Враг заблокировал сильную атаку / Двуручник",
    checksText: "любой фехтовальный навык ×1, Сила ×3", skills: ["anyFencing", "physique"],
    desc: "Если противник успешно блокирует вашу сильную атаку или атаку способностью Двуручник, вы ошеломляете его и можете потратить 2 Вын, чтобы нанести 1d6 несмертельного урона, игнорирующего броню."
  },
  {
    key: "cataphract", tier: "adept", page: 5,
    name: "Катафрактарий",
    img: "icons/skills/melee/strike-spear-red.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный (верхом с копьём)",
    checksText: "Верховая езда ×2, Владение древковым оружием ×2", skills: ["riding", "staffSpear"],
    desc: "Находясь верхом, вы можете атаковать двуручными копьями и кавалерийскими копьями без штрафов к проверкам управления."
  },
  {
    key: "mountedSkirmisher", tier: "adept", page: 5,
    name: "Конный застрельщик",
    img: "icons/skills/ranged/person-archery-bow-attack-orange.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный (верхом с луком/арбалетом)",
    checksText: "Верховая езда ×2, Стрельба из лука или Стрельба из арбалета ×2", skills: ["riding", "archery", "crossbow"],
    desc: "Вы можете заряжать луки и арбалеты и стрелять из них верхом без штрафов к проверкам управления."
  },
  {
    key: "couchedLance", tier: "adept", page: 5,
    name: "Копьё наперевес",
    img: "icons/skills/melee/strike-polearm-glowing-white.webp",
    isReaction: false, staCost: 3,
    trigger: "Разбег верхом с копьём/кав. копьём",
    checksText: "Верховая езда ×2, Владение древковым оружием ×1, Сила ×1", skills: ["riding", "staffSpear", "physique"],
    desc: "Атакуя с разбега верхом на коне любым копьём или кавалерийским копьём, вы можете потратить 3 Вын, чтобы увеличить максимум бонусных костей урона за разбег с 5d6 до 10d6. При попадании вы обязаны потратить доп. действие, чтобы высвободить копьё проверкой Верховой езды со СЛ 18, иначе оружие вырывается из рук и теряет по 1 надёжности за каждую брошенную кость урона."
  },
  {
    key: "dancingStrike", tier: "adept", page: 5,
    name: "Танцующий удар",
    img: "icons/skills/melee/strike-slashes-orange.webp",
    isReaction: true, staCost: 2,
    trigger: "При выполнении Изменения позиции",
    checksText: "любой фехтовальный навык ×1, Уклонение/Изворотливость ×1, Атлетика ×2", skills: ["anyFencing", "dodge", "athletics"],
    desc: "Выполняя Изменение позиции, вы можете использовать реакцию и потратить 2 Вын, чтобы атаковать любого противника в пределах досягаемости от вашей исходной или конечной точки. Эта атака наносит обычный урон и не может быть прицельной."
  },
  {
    key: "dualWieldFlurry", tier: "adept", page: 5,
    name: "Шквал парного оружия",
    img: "icons/skills/melee/maneuver-daggers-paired-orange.webp",
    isReaction: true, staCost: 3,
    trigger: "Попали двумя ударами быстрой атаки двумя разными оружиями",
    checksText: "любой фехтовальный навык ×2, Атлетика ×2", skills: ["anyFencing", "athletics"],
    desc: "Когда вы попадаете по одному и тому же противнику двумя ударами быстрой атаки, используя два разных оружия, вы можете использовать реакцию и потратить 3 Вын, чтобы нанести по нему третий удар любым из этих двух оружий."
  },
  {
    key: "dualParryStrike", tier: "adept", page: 5,
    name: "Парное парирование и удар",
    img: "icons/skills/melee/weapons-crossed-swords-yellow-teal.webp",
    isReaction: true, staCost: 2,
    trigger: "Успешное парирование при парном оружии/щите",
    checksText: "Атлетика ×2, любой фехтовальный навык ×2", skills: ["athletics", "anyFencing"],
    desc: "Если вы успешно парируете атаку, сражаясь парным оружием (сочетание щита и оружия тоже засчитывается), вы можете использовать реакцию и потратить 2 Вын, чтобы атаковать этого противника вторым оружием. Атака наносит обычный урон, и противник не может защищаться от неё только что парированным оружием."
  },
  {
    key: "groundFighting", tier: "adept", page: 5,
    name: "Бой на земле",
    img: "icons/skills/wounds/injury-pain-body-orange.webp",
    isReaction: true, staCost: 3,
    trigger: "Пассивный лёжа / при сбивании с ног",
    checksText: "Борьба ×4", skills: ["brawling"],
    desc: "Будучи сбитым с ног, вы не получаете штрафов к атакам и защитам против врагов, которые тоже сбиты с ног. Всякий раз, когда соседний противник сбивает вас с ног, вы можете использовать реакцию и потратить 3 Вын, чтобы попытаться выполнить против него Подсечку / Бросок без штрафа за положение лёжа."
  },
  {
    key: "kickTechnique", tier: "adept", page: 5,
    name: "Техника ударов ногами",
    img: "icons/skills/movement/feet-bladed-boots-fire.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный",
    checksText: "Борьба ×2, Атлетика ×2", skills: ["brawling", "athletics"],
    desc: "Ваши удары ногами получают +2 к урону. Целясь в конкретную часть тела, вы применяете обычный штраф прицеливания (ОКП, с. 152) или штраф для удара ногой — в зависимости от того, какой меньше. При случайном определении места попадания вы не перебрасываете первый результат, если он пришёлся не в ноги."
  },
  {
    key: "knifeFighting", tier: "adept", page: 5,
    name: "Ножевой бой",
    img: "icons/skills/melee/stabbing-knife.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный (лёгкие клинки)",
    checksText: "Владение лёгкими клинками ×4", skills: ["smallBlades"],
    desc: "Вы получаете бонус +1 ко всем атакам лёгкими клинками и дополнительный бонус +2 к атакам против врагов, которых вы удерживаете в захвате или которые удерживают в захвате вас."
  },
  {
    key: "ottoWrestling", tier: "adept", page: 5,
    name: "Борьба Отта Краснолюда",
    img: "icons/skills/melee/unarmed-punch-fist-blue.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный (борьба)",
    checksText: "Борьба ×4", skills: ["brawling"],
    desc: "Вы получаете бонус +2 ко всем выполняемым через Борьбу атакам типа Толчок, Захват, Обездвиживание, Подсечка / Бросок, Душение и Разоружение, а также ко всем защитам от таких атак."
  },
  {
    key: "suddenBetrayal", tier: "adept", page: 5,
    name: "Внезапное, но неизбежное предательство",
    img: "icons/skills/melee/strike-dagger-blood-red.webp",
    isReaction: false, staCost: 0,
    trigger: "Атака не враждебной цели",
    checksText: "Ловкость рук ×2, Обман ×2", skills: ["sleight", "deceit"],
    desc: "Если вы атакуете противника, который знает о вашем присутствии, но ещё не настроен к вам враждебно, вы можете пройти встречную проверку Ловкости рук против его Внимания либо Обмана против его Понимания людей. При успехе ваша первая атака считается атакой из засады."
  },
  {
    key: "interceptTrap", tier: "adept", page: 5,
    name: "Перехват и ловушка",
    img: "icons/skills/melee/hand-grip-sword-red.webp",
    isReaction: true, staCost: 3,
    trigger: "Успешный безоружный блок или парирование",
    checksText: "Борьба ×4", skills: ["brawling"],
    desc: "Всякий раз, когда вы успешно выполняете безоружное блокирование или парирование, вы можете использовать реакцию и потратить 3 Вын, чтобы попытаться разоружить противника. Если его атакой был удар рукой — можно взять в Захват; если удар ногой — выполнить Подсечку / Бросок."
  },
  {
    key: "witcherPirouette", tier: "adept", page: 5,
    name: "Ведьмачий пируэт",
    img: "icons/magic/movement/pinwheel-turning-blue.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный (бой против нескольких)",
    checksText: "Уклонение/Изворотливость ×1, Атлетика ×1, Подготовка ведьмака ×2", skills: ["dodge", "athletics"],
    desc: "Вы вдвое уменьшаете все штрафы за бой против нескольких противников (минимум до −1)."
  },

  /* ----------------------------- Эксперт (8) ------------------------------ */
  {
    key: "combatWrestling", tier: "expert", page: 6,
    name: "Боевая борьба",
    img: "icons/skills/melee/strike-dagger-white-orange.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный (в захвате)",
    checksText: "Борьба ×2, Владение лёгкими клинками ×2, Сила ×2", skills: ["brawling", "smallBlades", "physique"],
    desc: "Все ваши атаки навыками Борьбы и Владения лёгкими клинками наносят дополнительные 1d6 урона противникам, с которыми вы находитесь в захвате (включая сам Захват при попадании). Вырвавшись из вражеского захвата, вы наносите противнику урон удара рукой по случайной части тела."
  },
  {
    key: "lancer", tier: "expert", page: 6,
    name: "Копейщик",
    img: "icons/skills/melee/spear-tips-triple-orange.webp",
    isReaction: false, staCost: 0,
    trigger: "Пассивный (верхом с копьём)",
    checksText: "Верховая езда ×2, Владение древковым оружием ×2, Сила ×2", skills: ["riding", "staffSpear", "physique"],
    desc: "Верхом на коне или схожем скакуне вы можете наносить одноручные атаки любым копьём или кавалерийским копьём, даже если обычно оно является двуручным."
  },
  {
    key: "masterStrike", tier: "expert", page: 6,
    name: "Мастерский удар",
    img: "icons/skills/melee/maneuver-greatsword-yellow.webp",
    isReaction: true, staCost: 5,
    trigger: "Двуручник отражён/уклонились",
    checksText: "Атлетика ×3, Двуручник ×3", skills: ["athletics"],
    desc: "Совершая атаку способностью Двуручник, вы можете переместиться на расстояние до 2 м до или после удара. Если противник блокирует, парирует или уклоняется от вашего Двуручника, вы можете использовать реакцию и потратить 5 Вын, чтобы атаковать его двумя ударами быстрой атаки или одной сильной атакой."
  },
  {
    key: "masterGrappling", tier: "expert", page: 6,
    name: "Мастерская борьба",
    img: "icons/magic/control/debuff-chains-shackle-movement-red.webp",
    isReaction: true, staCost: 2,
    trigger: "Успешный Захват",
    checksText: "Внимание ×1, Борьба ×3, Атлетика ×1, Сила ×1", skills: ["awareness", "brawling", "athletics", "physique"],
    desc: "Всякий раз, когда вы успешно берёте противника в Захват, вы можете использовать реакцию и потратить 2 Вын, чтобы немедленно попытаться выполнить против него Обездвиживание, Разоружение, Бросок или Душение."
  },
  {
    key: "parryAndRiposte", tier: "expert", page: 6,
    name: "Парирование и рипост",
    img: "icons/skills/melee/strike-sword-steel-yellow.webp",
    isReaction: true, staCost: 3,
    trigger: "Парирование атаки оружием",
    checksText: "Владение мечом ×6", skills: ["swordsmanship"],
    desc: "Всякий раз, когда вы парируете атаку оружием, вы можете использовать реакцию и потратить 3 Вын, чтобы нанести этим же оружием один ответный удар по противнику. При попадании удар наносит обычный урон."
  },
  {
    key: "secretStrike", tier: "expert", page: 6,
    name: "Тайный удар",
    img: "icons/skills/melee/maneuver-sword-katana-yellow.webp",
    isReaction: true, staCost: 5,
    trigger: "Парирование двуручным оружием сильной атаки / Двуручника",
    checksText: "Владение мечом ×3, Атлетика ×3", skills: ["swordsmanship", "athletics"],
    desc: "Если вы парируете двуручным оружием сильную атаку (или равноценный удар, например Двуручник), вы можете использовать реакцию и потратить 5 Вын, чтобы переместиться на 2 м и атаковать этого противника двумя ударами быстрой атаки или одной сильной атакой (либо Двуручником, оплатив его Вын)."
  },
  {
    key: "wheelOfSteel", tier: "expert", page: 6,
    name: "Стальное колесо",
    img: "icons/skills/melee/strikes-sword-triple-gray.webp",
    isReaction: false, staCost: 0,
    trigger: "Во время Вихря",
    checksText: "Подготовка ведьмака ×2, Быстрый удар ×2, Вихрь ×2", skills: ["swordsmanship"],
    desc: "Пока вы крутитесь в Вихре, любой противник, пытающийся атаковать вас в ближнем бою, должен пройти проверку Храбрости против вашего Реа × 3; при провале он теряет своё действие впустую и оказывается отброшен на 2 м."
  },
  {
    key: "witcherImprovisation", tier: "expert", page: 6,
    name: "Ведьмачья импровизация",
    img: "icons/skills/melee/swords-triple-orange.webp",
    isReaction: false, staCost: 4,
    trigger: "Способность «Быстрый удар»",
    checksText: "Подготовка ведьмака ×3, Быстрый удар ×3", skills: ["swordsmanship"],
    desc: "Используя способность «Быстрый удар», вы можете потратить 4 Вын, чтобы совершать проверку против Реа × 2 противника вместо Реа × 3."
  },

  /* -------------------- Ведьмачьи школы — Эксперт (7) --------------------- */
  {
    key: "schoolBear", tier: "expert", page: 6, folder: ["Ведьмачьи школы"],
    isSchool: true, schoolKey: "bear",
    name: "Закалка ведьмака Школы Медведя",
    img: "icons/creatures/claws/claw-bear-paw-swipe-red.webp",
    isReaction: false, staCost: 0, trigger: "Пассивный (Школа Медведя)",
    checksText: "Подготовка ведьмака ×2, Атлетика ×1, Стойкость ×2, Сила ×1",
    skills: ["athletics", "endurance", "physique"],
    desc: "Вы получаете особенность ведьмака Школы Медведя (ОКП, с. 238). Ведьмаки Школы Медведя начинают игру с этим приёмом."
  },
  {
    key: "schoolCat", tier: "expert", page: 6, folder: ["Ведьмачьи школы"],
    isSchool: true, schoolKey: "cat",
    name: "Закалка ведьмака Школы Кота",
    img: "icons/creatures/mammals/cat-hunched-glowing-red.webp",
    isReaction: false, staCost: 0, trigger: "Пассивный (Школа Кота)",
    checksText: "Подготовка ведьмака ×2, Сопротивление убеждению ×4",
    skills: ["resistCoercion"],
    desc: "Вы получаете особенность ведьмака Школы Кота (ОКП, с. 238). Ведьмаки Школы Кота начинают игру с этим приёмом."
  },
  {
    key: "schoolCatAlt", tier: "expert", page: 6, folder: ["Ведьмачьи школы"],
    isSchool: true, schoolKey: "cat", alt: true,
    name: "Фехтование ведьмака Школы Кота (альтернатива)",
    img: "icons/creatures/mammals/humanoid-cat-skulking-teal.webp",
    isReaction: false, staCost: 0, trigger: "Пассивный (Школа Кота — альтернатива)",
    checksText: "Подготовка ведьмака ×2, Уклонение/Изворотливость ×2, Владение мечом ×2",
    skills: ["dodge", "swordsmanship"],
    desc: "Вы уменьшаете все штрафы за прицеливание по частям тела на 2 (минимум до 0). Заменяет особенность Школы Кота из ОКП. Ведьмаки Школы Кота начинают игру с этим приёмом при включённой альтернативе."
  },
  {
    key: "schoolGriffin", tier: "expert", page: 6, folder: ["Ведьмачьи школы"],
    isSchool: true, schoolKey: "griffin",
    name: "Подготовка ведьмака Школы Грифона",
    img: "icons/creatures/birds/raptor-hawk-flying.webp",
    isReaction: false, staCost: 0, trigger: "Пассивный (Школа Грифона)",
    checksText: "Подготовка ведьмака ×2, Сотворение заклинаний ×4",
    skills: ["spellCasting"],
    desc: "Вы получаете особенность ведьмака Школы Грифона (ОКП, с. 238). Ведьмаки Школы Грифона начинают игру с этим приёмом."
  },
  {
    key: "schoolViper", tier: "expert", page: 6, folder: ["Ведьмачьи школы"],
    isSchool: true, schoolKey: "viper",
    name: "Фехтование ведьмака Школы Змеи",
    img: "icons/creatures/reptiles/serpent-horned-green.webp",
    isReaction: false, staCost: 0, trigger: "Пассивный (Школа Змеи)",
    checksText: "Подготовка ведьмака ×2, Борьба ×1, Владение мечом ×2, Атлетика ×1",
    skills: ["brawling", "swordsmanship", "athletics"],
    desc: "Вы получаете особенность ведьмака Школы Змеи (ОКП, с. 238). Ведьмаки Школы Змеи начинают игру с этим приёмом."
  },
  {
    key: "schoolViperAlt", tier: "expert", page: 6, folder: ["Ведьмачьи школы"],
    isSchool: true, schoolKey: "viper", alt: true,
    name: "Фехтование ведьмака Школы Змеи (альтернатива)",
    img: "icons/creatures/reptiles/snake-fangs-bite-green-yellow.webp",
    isReaction: false, staCost: 0, trigger: "Пассивный (Школа Змеи — альтернатива)",
    checksText: "Подготовка ведьмака ×2, Борьба ×1, Владение мечом ×2, Атлетика ×1",
    skills: ["brawling", "swordsmanship", "athletics"],
    desc: "Ваш бонус к броскам атаки парным оружием равен +2 вместо +1. Заменяет особенность Школы Змеи из ОКП и опирается на правило «Переработка боя парным оружием». Ведьмаки Школы Змеи начинают игру с этим приёмом."
  },
  {
    key: "schoolWolf", tier: "expert", page: 6, folder: ["Ведьмачьи школы"],
    isSchool: true, schoolKey: "wolf",
    name: "Фехтование ведьмака Школы Волка",
    img: "icons/creatures/mammals/wolf-howl-moon-gray.webp",
    isReaction: false, staCost: 0, trigger: "Пассивный (Школа Волка)",
    checksText: "Подготовка ведьмака ×2, Владение мечом ×2, Атлетика ×1, Сила ×1",
    skills: ["swordsmanship", "athletics", "physique"],
    desc: "Вы получаете особенность ведьмака Школы Волка (ОКП, с. 238). Ведьмаки Школы Волка начинают игру с этим приёмом."
  }
];

/* ========================================================================== */
/*  B. 28 новых видов оружия (стр. 8–9, 11)                                   */
/* ========================================================================== */

const WEAPONS = [
  /* ------------------------ Офирские мечи (4, стр. 8) --------------------- */
  {
    name: "Шафра", page: 8, folder: ["Боевые приёмы", "Офирские мечи"],
    img: "icons/weapons/swords/shortsword-guard-brass.webp",
    damageTypes: ["slashing", "piercing"], accuracy: 1, availability: "unique",
    damage: "2d6+4", reliability: 10, hands: 1, effects: [],
    concealment: "large", enhancementSlots: 0, weight: 1.1, cost: 370,
    desc: "Меч простого офирского солдата по иронии судьбы — один из самых редких офирских клинков на Континенте: рядовые солдаты редко плавают сюда, а для ввоза это оружие не слишком желанно. Тем не менее его порой носят простые офирские моряки или небогатые купцы."
  },
  {
    name: "Килич", page: 8, folder: ["Боевые приёмы", "Офирские мечи"],
    img: "icons/weapons/swords/scimitar-broad.webp",
    damageTypes: ["slashing", "piercing"], accuracy: 0, availability: "unique",
    damage: "5d6+4", reliability: 10, hands: 1,
    effects: [{ key: "bleeding", value: "50%" }],
    concealment: "large", enhancementSlots: 1, weight: 1.3, cost: 800,
    desc: "Широкий рубящий клинок с расширением к острию. Обладает поистине устрашающей рубящей силой, не уступающей двуручным мечам."
  },
  {
    name: "Сайф", page: 8, folder: ["Боевые приёмы", "Офирские мечи"],
    img: "icons/weapons/swords/sword-guard-gold-red.webp",
    damageTypes: ["slashing", "piercing"], accuracy: 1, availability: "unique",
    damage: "5d6", reliability: 10, hands: 1,
    effects: [{ key: "balanced", value: "" }],
    concealment: "large", enhancementSlots: 1, weight: 1.1, cost: 855,
    desc: "Несмотря на то что образ Офира связывают прежде всего с изогнутыми клинками, в самом Офире наиболее распространён именно этот обоюдоострый рубяще-колющий меч."
  },
  {
    name: "Шамшир", page: 8, folder: ["Боевые приёмы", "Офирские мечи"],
    img: "icons/weapons/swords/scimitar-guard-gold.webp",
    damageTypes: ["slashing"], accuracy: 1, availability: "unique",
    damage: "5d6", reliability: 10, hands: 1,
    effects: [{ key: "bleeding", value: "75%" }],
    concealment: "large", enhancementSlots: 1, weight: 1.2, cost: 910,
    desc: "Изящный меч с характерным сильным изгибом, способный потягом наносить чудовищные кровоточащие раны. Именно с этим клинком большинство жителей Континента ассоциируют далёкий Офир."
  },

  /* ---------------------- Зерриканские мечи (4, стр. 8) ------------------- */
  {
    name: "Зерриканская сабля", page: 8, folder: ["Боевые приёмы", "Зерриканские мечи"],
    img: "icons/weapons/swords/scimitar-guard-brown.webp",
    damageTypes: ["slashing"], accuracy: 0, availability: "rare",
    damage: "3d6", reliability: 10, hands: 1,
    effects: [{ key: "bleeding", value: "50%" }],
    concealment: "large", enhancementSlots: 0, weight: 1.0, cost: 300,
    desc: "Самый распространённый зерриканский клинок — сабля, излюбленная воительницами к востоку от пустыни Корат и кочевниками северных равнин. Она успела снискать популярность среди лёгкой кавалерии вплоть до Редании на западе."
  },
  {
    name: "Тальвар", page: 8, folder: ["Боевые приёмы", "Зерриканские мечи"],
    img: "icons/weapons/swords/scimitar-guard-red.webp",
    damageTypes: ["slashing"], accuracy: 0, availability: "unique",
    damage: "5d6+2", reliability: 10, hands: 1,
    effects: [{ key: "bleeding", value: "75%" }],
    concealment: "large", enhancementSlots: 1, weight: 1.2, cost: 900,
    desc: "Происхождение этих широких, увесистых, сильно изогнутых сабель неизвестно, но говорят, что они приходят из глухих земель, лежащих ещё дальше того края, который на Континенте обычно зовут «Зерриканией»."
  },
  {
    name: "Пата", page: 8, folder: ["Боевые приёмы", "Зерриканские мечи"],
    img: "icons/weapons/fist/fist-katar-gold.webp",
    damageTypes: ["slashing", "piercing"], accuracy: 1, availability: "unique",
    damage: "4d6+2", reliability: 15, hands: 1, effects: [],
    concealment: "none", enhancementSlots: 1, weight: 1.3, cost: 970,
    desc: [
      "Пришедшие из далёких земель уникальные мечи, клинок которых служит прямым продолжением руки, выходя прямо из латной перчатки.",
      "Особый эффект: даёт 8 ПБ брони для вооружённой руки."
    ]
  },
  {
    name: "Кора", page: 8, folder: ["Боевые приёмы", "Зерриканские мечи"],
    img: "icons/weapons/swords/sword-hooked-engraved.webp",
    damageTypes: ["slashing"], accuracy: -1, availability: "unique",
    damage: "6d6", reliability: 10, hands: 1,
    effects: [{ key: "ablating", value: "" }],
    concealment: "none", enhancementSlots: 1, weight: 1.3, cost: 1000,
    desc: "Эти поистине грозные рубящие мечи из самых отдалённых уголков Дальней Зеррикании имеют заточку по внутренней стороне изгиба. Обращаться с ними несколько непривычно."
  },

  /* ------------------------ Копья и пики (6, стр. 9) ---------------------- */
  {
    name: "Длинное копьё", page: 9, folder: ["Боевые приёмы", "Копья и пики"],
    img: "icons/weapons/polearms/spear-flared-steel.webp",
    category: "pole", skill: "staffSpear",
    damageTypes: ["piercing"], accuracy: 1, availability: "everywhere",
    damage: "3d6+2", reliability: 10, hands: 2, range: "Тел × 2 м",
    effects: [{ key: "longReach", value: "" }, { key: "charge", value: "+1d6" }],
    concealment: "none", enhancementSlots: 1, weight: 1.3, cost: 400,
    desc: "Простое копьё длиной около восьми–девяти футов (2,4–2,7 м). В двух руках оно поразительно проворно."
  },
  {
    name: "Пика", page: 9, folder: ["Боевые приёмы", "Копья и пики"],
    img: "icons/weapons/polearms/pike-flared-brown.webp",
    category: "pole", skill: "staffSpear",
    damageTypes: ["piercing"], accuracy: -1, availability: "common",
    damage: "4d6", reliability: 5, hands: 2,
    effects: [{ key: "veryLongReach", value: "" }, { key: "charge", value: "+1d6" }],
    concealment: "none", enhancementSlots: 0, weight: 4.0, cost: 420,
    desc: "Создана, чтобы превосходить по длине рыцарское копьё и дать простому пехотинцу шанс выстоять против отборных рыцарей — или хотя бы ощущение такого шанса, что, пожалуй, ещё важнее. В поединке один на один оружие неуклюжее."
  },
  {
    name: "Темерская пика", page: 9, folder: ["Боевые приёмы", "Копья и пики"],
    img: "icons/weapons/polearms/spear-pike-steel.webp",
    category: "pole", skill: "staffSpear",
    damageTypes: ["piercing"], accuracy: -2, availability: "rare",
    damage: "4d6", reliability: 5, hands: 2,
    effects: [{ key: "superLongReach", value: "" }, { key: "charge", value: "+1d6" }],
    concealment: "none", enhancementSlots: 0, weight: 6.0, cost: 440,
    desc: "Темерская пика, впервые применённая в битве при Бренне, достигает двадцати футов в длину — для сравнения, нильфгаардский кавалерийский меч имеет около трёх с половиной футов."
  },
  {
    name: "Дорио", page: 9, folder: ["Боевые приёмы", "Копья и пики"],
    img: "icons/weapons/polearms/spear-flared-bronze-teal.webp",
    category: "pole", skill: "staffSpear",
    damageTypes: ["piercing"], accuracy: 0, availability: "unique",
    damage: "3d6", reliability: 10, hands: 1,
    effects: [{ key: "longReach", value: "" }, { key: "charge", value: "+2d6" }],
    concealment: "none", enhancementSlots: 1, weight: 1.5, cost: 500,
    desc: "Длинное копьё, сбалансированное под одну руку. Несколько архаичное оружие, но до сих пор используется ополчением вольных городов Викдавхансе в паре с большим круглым щитом, именуемым асписом."
  },
  {
    name: "Контос", page: 9, folder: ["Боевые приёмы", "Копья и пики"],
    img: "icons/weapons/polearms/pike-flared-red.webp",
    category: "pole", skill: "staffSpear",
    damageTypes: ["piercing"], accuracy: 0, availability: "unique",
    damage: "4d6+2", reliability: 10, hands: 2,
    effects: [{ key: "veryLongReach", value: "" }, { key: "charge", value: "+1d6" }],
    concealment: "none", enhancementSlots: 1, weight: 2.5, cost: 670,
    desc: "Длинное двуручное копьё, излюбленное зерриканской и хакландской тяжёлой конницей."
  },
  {
    name: "Драгунское копьё", page: 9, folder: ["Боевые приёмы", "Копья и пики"],
    img: "icons/weapons/polearms/spear-ornate-gold.webp",
    category: "pole", skill: "staffSpear",
    damageTypes: ["piercing"], accuracy: 0, availability: "unique",
    damage: "2d6+4", reliability: 15, hands: 2,
    effects: [
      { key: "veryLongReach", value: "" },
      { key: "charge", value: "+4d6 с Улучш. пробиванием брони" }
    ],
    concealment: "none", enhancementSlots: 1, weight: 3.5, cost: 990,
    desc: "Вооружение Старшего Народа. Особое копьё работы краснолюдов и гномов Махакама и Тир Тохаира, созданное для лучшей тяжёлой конницы мира. Рассчитано на то, чтобы превосходить длиной прочие кавалерийские копья и пробивать на полном скаку самые тяжёлые латы."
  },

  /* ---------------- Особое ведьмачье снаряжение (3, стр. 11) -------------- */
  {
    name: "Серебряная цепь", page: 11, folder: ["Боевые приёмы", "Ведьмачье"],
    img: "icons/commodities/metal/chain-silver.webp",
    witcherWeapon: true, category: "other", skill: "melee",
    damageTypes: ["bludgeoning"], accuracy: 0, availability: "unique",
    damage: "1d6", silverDamage: "1d6", reliability: 5, hands: 2, range: "Тел × 2 м",
    effects: [
      { key: "longReach", value: "" },
      { key: "grappling", value: "" },
      { key: "nonLethal", value: "" }
    ],
    concealment: "small", enhancementSlots: 0, weight: 2.0, cost: 340,
    desc: [
      "Ведьмаки часто носят такие цепи, чтобы сковывать сильных чудовищ на расстоянии. Также полезна, если возникает нужда «арестовать» монстра. Может быть выбрана в состав стартового снаряжения ведьмака.",
      "Особый эффект: наносит 1d6 несмертельного урона в раунд (игнорирует броню) любому чудовищу в своём захвате. Чудовища, схваченные цепью, не могут применять особые или магические способности."
    ]
  },
  {
    name: "Серебряный нож", page: 11, folder: ["Боевые приёмы", "Ведьмачье"],
    img: "icons/weapons/daggers/dagger-glowing-white.webp",
    witcherWeapon: true, category: "smallBlade", skill: "smallBlades",
    damageTypes: ["slashing", "piercing"], accuracy: 1, availability: "unique",
    damage: "1d6", silverDamage: "2d6", reliability: 5, hands: 1, range: "Тел × 2 м",
    effects: [],
    concealment: "tiny", enhancementSlots: 1, weight: 0.2, cost: 250,
    desc: "Порой серебряного меча нет под рукой, а какую-нибудь мерзкую тварь нужно срочно образумить. Также годится для разделки туш чудовищ. Может быть выбран в состав стартового снаряжения ведьмака."
  },
  {
    name: "Серебряный кастет", page: 11, folder: ["Боевые приёмы", "Ведьмачье"],
    img: "icons/weapons/fist/knuckles-steel.webp",
    witcherWeapon: true, category: "other", skill: "brawling",
    damageTypes: ["bludgeoning"], accuracy: 0, availability: "unique",
    damage: "1d6", silverDamage: "2d6", reliability: 5, hands: 1,
    effects: [{ key: "hands", value: "" }, { key: "nonLethal", value: "" }],
    concealment: "tiny", enhancementSlots: 1, weight: 0.2, cost: 210,
    desc: "Отчаянные времена требуют отчаянных мер. Смертоносен против чудовищ (Серебряное +2d6), бесполезен против гуманоидов и зверей. Может быть выбран в состав стартового снаряжения ведьмака."
  },

  /* ------------------- Особые ведьмачьи мечи (11, стр. 11) ---------------- */
  {
    name: "Стальной меч Грифона", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/sword-guard-engraved.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 1,
    damage: "5d6+2", reliability: 20, hands: 1,
    effects: [
      { key: "greaterFocus", value: "Знаки" },
      { key: "armorPiercing", value: "" },
      { key: "meteorite", value: "" }
    ],
    concealment: "large", enhancementSlots: 3, weight: 1.1, cost: 1600,
    desc: [
      "Ведьмаки Школы Грифона заказывали эти мечи, чтобы усиливать свои магические способности в бою.",
      "Ведьмаки могут пользоваться эффектом Улучшенного фокусирующего оружия (Знаки), даже если обычно не способны применять улучшенные фокусирующие предметы."
    ]
  },
  {
    name: "Серебряный меч Грифона", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/sword-gold-holy.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 1,
    damage: "1d6+2", silverDamage: "4d6", reliability: 10, hands: 1,
    effects: [
      { key: "greaterFocus", value: "Знаки" },
      { key: "armorPiercing", value: "" }
    ],
    concealment: "large", enhancementSlots: 3, weight: 1.0, cost: 1650,
    desc: [
      "Ведьмаки Школы Грифона заказывали эти мечи, чтобы усиливать свои магические способности в бою.",
      "Ведьмаки могут пользоваться эффектом Улучшенного фокусирующего оружия (Знаки), даже если обычно не способны применять улучшенные фокусирующие предметы."
    ]
  },
  {
    name: "Стальной меч Мантикоры", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/sword-guard-red-jewel.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 1,
    damage: "5d6+1", reliability: 20, hands: 1,
    effects: [
      { key: "ablating", value: "" },
      { key: "armorPiercing", value: "" },
      { key: "meteorite", value: "" }
    ],
    concealment: "large", enhancementSlots: 2, weight: 0.9, cost: 1550,
    desc: "Создан, чтобы сдирать панцири и бронированные шкуры чудовищ, с которыми издавна сталкивались ведьмаки Школы Мантикоры."
  },
  {
    name: "Серебряный меч Мантикоры", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/sword-guard-purple.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 1,
    damage: "1d6+1", silverDamage: "4d6", reliability: 10, hands: 1,
    effects: [
      { key: "ablating", value: "" },
      { key: "armorPiercing", value: "" }
    ],
    concealment: "large", enhancementSlots: 2, weight: 1.1, cost: 1670,
    desc: "Создан, чтобы сдирать панцири и бронированные шкуры чудовищ, с которыми издавна сталкивались ведьмаки Школы Мантикоры."
  },
  {
    name: "Стальной меч Кота", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/shortsword-broad-engraved.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 2,
    damage: "4d6+2", reliability: 15, hands: 1,
    effects: [
      { key: "bleeding", value: "100%" },
      { key: "balanced", value: "" },
      { key: "meteorite", value: "" }
    ],
    concealment: "large", enhancementSlots: 2, weight: 0.8, cost: 1470,
    desc: "Сбалансированный, дьявольски острый клинок, идеально отвечающий ставке Школы Кота на точность."
  },
  {
    name: "Серебряный меч Кота", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/shortsword-guard-silver.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 2,
    damage: "1d6+2", silverDamage: "3d6", reliability: 10, hands: 1,
    effects: [
      { key: "bleeding", value: "100%" },
      { key: "balanced", value: "" }
    ],
    concealment: "large", enhancementSlots: 2, weight: 0.8, cost: 1540,
    desc: "Сбалансированный, дьявольски острый серебряный клинок, идеально отвечающий ставке Школы Кота на точность."
  },
  {
    name: "Стальной меч Медведя", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/greatsword-crossguard-curved.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 0,
    damage: "6d6+3", reliability: 30, hands: 2,
    effects: [
      { key: "improvedAP", value: "" },
      { key: "meteorite", value: "" }
    ],
    concealment: "none", enhancementSlots: 2, weight: 1.8, cost: 1780,
    desc: "Ведьмаки Школы Медведя — знатоки доспехов: они умеют их и носить, и сокрушать. Этот мощный двуручный клинок способен рассечь или пробить самую крепкую броню."
  },
  {
    name: "Серебряный меч Медведя", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/greatsword-guard-gem-blue.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 0,
    damage: "1d6+3", silverDamage: "6d6", reliability: 15, hands: 2,
    effects: [{ key: "improvedAP", value: "" }],
    concealment: "none", enhancementSlots: 2, weight: 1.5, cost: 1910,
    desc: "Ведьмаки Школы Медведя — знатоки доспехов: они умеют их и носить, и сокрушать. Этот мощный двуручный серебряный клинок способен рассечь или пробить самую крепкую броню и панцирь."
  },
  {
    name: "Клинок Змеи", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/sword-guard-steel-green.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 2,
    damage: "4d6+3", silverDamage: "0", reliability: 15, hands: 1,
    effects: [
      { key: "bleeding", value: "100%" },
      { key: "poison", value: "100%" },
      { key: "meteorite", value: "" }
    ],
    concealment: "large", enhancementSlots: 2, weight: 0.9, cost: 1590,
    desc: "Выкован из особого сплава метеорита и серебра, чтобы ведьмак Школы Змеи всегда мог применять свой стиль боя двумя клинками против любых противников."
  },
  {
    name: "Стальной меч Волка", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/greatsword-guard.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 1,
    damage: "5d6+1", reliability: 20, hands: 1,
    effects: [
      { key: "balanced", value: "" },
      { key: "armorPiercing", value: "" },
      { key: "meteorite", value: "" }
    ],
    concealment: "none", enhancementSlots: 2, weight: 1.4, cost: 1640,
    desc: [
      "Прекрасно сбалансирован как для одноручного, так и для двуручного хвата, отвечая тяге ведьмаков Школы Волка к универсальности.",
      "Особый эффект: можно использовать двуручным хватом (+1 к точности, +1d6 к урону)."
    ]
  },
  {
    name: "Серебряный меч Волка", page: 11, folder: ["Мечи", "Ведьмачьи (хоумрул)"],
    img: "icons/weapons/swords/sword-runed-glowing.webp",
    witcherWeapon: true, damageTypes: ["slashing", "piercing"], accuracy: 1,
    damage: "1d6+1", silverDamage: "4d6", reliability: 10, hands: 1,
    effects: [
      { key: "balanced", value: "" },
      { key: "armorPiercing", value: "" }
    ],
    concealment: "none", enhancementSlots: 2, weight: 1.3, cost: 1740,
    desc: [
      "Прекрасно сбалансирован как для одноручного, так и для двуручного хвата, отвечая тяге ведьмаков Школы Волка к универсальности.",
      "Особый эффект: можно использовать двуручным хватом (+1 к точности, +1d6 к урону)."
    ]
  }
];

/* ========================================================================== */
/*  C. 12 предметов комплектной ведьмачьей брони (стр. 12)                    */
/* ========================================================================== */

const ARMORS = [
  {
    name: "Куртка Мантикоры", setKey: "manticore", slot: "upper",
    weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 2.0, cost: 1650,
    covers: ["torso", "rightArm", "leftArm"],
    img: "icons/equipment/chest/breastplate-layered-leather-brown.webp",
    lore: "Куртка из кожи дрейка, служащая основой для закалённой чешуи и стальных пластин, пропитанная от огня, с шёлковым поддоспешником, защищающим от кровотечения.",
    effectsText: "Комплект Мантикоры (с Шоссами Мантикоры): сопротивление кровотечению, сопротивление огню."
  },
  {
    name: "Шоссы Мантикоры", setKey: "manticore", slot: "lower",
    weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 2.0, cost: 1450,
    covers: ["rightLeg", "leftLeg"],
    img: "icons/equipment/leg/pants-breeches-leather-brown.webp",
    lore: "Шоссы сходны с курткой Мантикоры по устройству — из кожи дрейка с закалённой чешуёй и шёлковой подкладкой — и обеспечивают аналогичную защиту.",
    effectsText: "Комплект Мантикоры (с Курткой Мантикоры): сопротивление кровотечению, сопротивление огню."
  },
  {
    name: "Дублет Кота", setKey: "cat", slot: "upper",
    weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 2.5, cost: 1560,
    covers: ["torso", "rightArm", "leftArm"],
    img: "icons/equipment/chest/breastplate-layered-leather-blue.webp",
    lore: "Усиленный дублет из мягкой кожи дрейка с прослойкой из тонкой стальной сетки внутри. Он удивительно хорошо «дышит» и дарит владельцу полную свободу движений.",
    effectsText: "Комплект Кота (с Шоссами Кота): штраф к броскам и стоимость в Вын дополнительных действий снижены на 1."
  },
  {
    name: "Шоссы Кота", setKey: "cat", slot: "lower",
    weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 1.5, cost: 1190,
    covers: ["rightLeg", "leftLeg"],
    img: "icons/equipment/leg/cuisses-studded-blue.webp",
    lore: "Шоссы из мягкой кожи дрейка со стальной сеткой внутри обеспечивают стремительную защитную работу ног.",
    effectsText: "Комплект Кота (с Дублетом Кота): +1 к защитам Уклонением и Изменением позиции."
  },
  {
    name: "Жюпон Змеи", setKey: "viper", slot: "upper",
    weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 3.0, cost: 1540,
    covers: ["torso", "rightArm", "leftArm"],
    img: "icons/equipment/chest/breastplate-layered-leather-green.webp",
    lore: "Жюпон из шкуры дрейка, усиленный пластинами из драконьей чешуи, уложенными подобно чешуе гадюки. Материал совершенно бесшумен.",
    effectsText: "Комплект Змеи (с Шоссами Змеи): +1 к Скрытности (суммируется с шоссами)."
  },
  {
    name: "Шоссы Змеи", setKey: "viper", slot: "lower",
    weightClass: "light", sp: 10, encumbrance: 0, enhancementSlots: 3, weight: 1.0, cost: 1080,
    covers: ["rightLeg", "leftLeg"],
    img: "icons/equipment/leg/pants-armored-leather-green.webp",
    lore: "Шоссы из бесшумной шкуры дрейка и драконьей чешуи ещё сильнее помогают скрываться.",
    effectsText: "Комплект Змеи (с Жюпоном Змеи): +1 к Скрытности (суммируется с жюпоном)."
  },
  {
    name: "Кираса Грифона", setKey: "griffin", slot: "upper",
    weightClass: "medium", sp: 18, encumbrance: 1, enhancementSlots: 3, weight: 6.0, cost: 2390,
    covers: ["torso", "rightArm", "leftArm"],
    img: "icons/equipment/chest/breastplate-banded-steel-gold.webp",
    lore: "Корслет из чешуи дрейка и стальных пластин поверх округлой кожаной кирасы. Доспех инкрустирован и обработан пятой эссенцией, благодаря чему улучшает течение Силы сквозь тело владельца.",
    effectsText: "Комплект Грифона (с Шоссами Грифона): +2 к Сотворению заклинаний."
  },
  {
    name: "Шоссы Грифона", setKey: "griffin", slot: "lower",
    weightClass: "medium", sp: 18, encumbrance: 0, enhancementSlots: 3, weight: 4.0, cost: 1520,
    covers: ["rightLeg", "leftLeg"],
    img: "icons/equipment/leg/tasset-reticulated-steel-gold.webp",
    lore: "Шоссы из чешуи дрейка и стальных пластин с пропиткой пятой эссенцией магически «заземляют» носителя, усиливая сопротивление магическим атакам.",
    effectsText: "Комплект Грифона (с Кирасой Грифона): +1 к Сопротивлению магии."
  },
  {
    name: "Бригантина Волка", setKey: "wolf", slot: "upper",
    weightClass: "medium", sp: 18, encumbrance: 1, enhancementSlots: 3, weight: 5.0, cost: 2220,
    covers: ["torso", "rightArm", "leftArm"],
    img: "icons/equipment/chest/breastplate-layered-steel-black.webp",
    lore: "Бригантина из стальных пластин на подкладке из кожи дрейка, обработанной для жёсткости и прочности. Все пластины хитроумно расположены согласно давним, выстраданным урокам, чтобы отражать хватающие удары когтей и клыков.",
    effectsText: "Комплект Волка (с Шоссами Волка): +2 ко всем защитам против чудовищ."
  },
  {
    name: "Шоссы Волка", setKey: "wolf", slot: "lower",
    weightClass: "medium", sp: 18, encumbrance: 0, enhancementSlots: 3, weight: 3.0, cost: 1480,
    covers: ["rightLeg", "leftLeg"],
    img: "icons/equipment/leg/pants-tasset-steel-grey.webp",
    lore: "Шоссы одновременно гибки и усилены так, чтобы носитель мог мгновенно вернуть равновесие, если его пытаются сбить с толку.",
    effectsText: "Комплект Волка (с Бригантиной Волка): позволяют проходить испытания Лвк, чтобы избежать эффектов ошеломления."
  },
  {
    name: "Шлем Медведя", setKey: "bear", slot: "head", hasVisor: true,
    weightClass: "heavy", sp: 25, encumbrance: 0, enhancementSlots: 3, weight: 2.5, cost: 1200,
    covers: ["head"],
    img: "icons/equipment/head/helm-barbute-steel-grey.webp",
    lore: "Голову защищает шлем с устрашающим медвежьим узором. Личину (забрало) можно прикрепить или снять за одно действие.",
    effectsText: "Комплект Медведя (с Хауберком Медведя): +2 к Запугиванию. Личина (забрало): +5 ПБ (30), но +2 СД и Ограничение зрения."
  },
  {
    name: "Хауберк Медведя", setKey: "bear", slot: "body",
    weightClass: "heavy", sp: 30, encumbrance: 2, enhancementSlots: 3, weight: 20.0, cost: 4670,
    covers: ["torso", "rightArm", "leftArm", "rightLeg", "leftLeg"],
    img: "icons/equipment/chest/breastplate-collared-steel.webp",
    lore: "Длинный хауберк из толстой кольчуги тёмной стали, усиленный пластинками лучшей краснолюдской стали, защищает всё тело. Поддоспешник из толстой кожи дрейка смягчает удары и бережёт от стужи.",
    effectsText: "Комплект Медведя (со Шлемом Медведя): +2 к Стойкости (+5 против холода), сопротивление замораживанию."
  }
];

/* ========================================================================== */
/*  D. 2 усиления брони (стр. 12–13)                                          */
/* ========================================================================== */

const ENHANCEMENTS = [
  {
    name: "Метеоритное усиление брони",
    type: "enhancement",
    img: "icons/commodities/metal/armor-plate-reticulated.webp",
    folder: ["Усиления брони", "Боевые приёмы"],
    system: {
      description: p(
        "Шины, пластины или заклёпки из крепкого метеорита.",
        "При установке на руки наделяет удары руками свойством Метеоритное. При установке на ноги наделяет удары ногами свойством Метеоритное. При установке на туловище любое уязвимое к метеориту существо получает 1d6 несмертельного урона (игнорирует броню) при попытке применить против вас любой борцовский приём, а также раз в ход, пока удерживает вас в захвате или обездвиженным."
      ),
      quantity: 1,
      weight: 3.5,
      cost: 630,
      availability: "unique",
      concealment: "tiny",
      equipped: false,
      stored: false,
      source: { book: BOOK, page: "12" },
      kind: "armor",
      effect: "Руки: удары руками — Метеоритное. Ноги: удары ногами — Метеоритное. Туловище: 1d6 несмертельного урона (игнор. броню) уязвимому к метеориту врагу при борьбе и раз в ход в захвате.",
      sp: 4,
      resistances: [],
      weaponEffect: { key: "", value: "" },
      element: "",
      size: ""
    },
    flags: hbFlags({ ctEnhancement: "meteorite", witcherArmorEnh: "meteorite" })
  },
  {
    name: "Серебряное усиление брони",
    type: "enhancement",
    img: "icons/commodities/metal/plating-metal-steel.webp",
    folder: ["Усиления брони", "Боевые приёмы"],
    system: {
      description: p(
        "Серебряные шины, заклёпки или шипы не защищают от ударов, но крайне опасны для нападающих чудовищ.",
        "При установке на руки добавляет Серебряное +1d6 к ударам руками. При установке на ноги добавляет Серебряное +1d6 к ударам ногами. При установке на туловище наносит 1d6 несмертельного урона (игнорирует броню) каждый раунд любому существу, которое удерживает вас в захвате или обездвиженным либо применяет против вас любой борцовский приём."
      ),
      quantity: 1,
      weight: 2.0,
      cost: 470,
      availability: "unique",
      concealment: "tiny",
      equipped: false,
      stored: false,
      source: { book: BOOK, page: "12" },
      kind: "armor",
      effect: "Руки: удары руками — Серебряное +1d6. Ноги: удары ногами — Серебряное +1d6. Туловище: 1d6 несмертельного урона (игнор. броню) в раунд врагу в захвате/обездвиживании или при борьбе.",
      sp: 0,
      resistances: [],
      weaponEffect: { key: "", value: "" },
      element: "",
      size: ""
    },
    flags: hbFlags({ ctEnhancement: "silver", witcherArmorEnh: "silver" })
  }
];

/* ========================================================================== */
/*  E. 2 новых компонента — тигельные стали (стр. 10)                         */
/* ========================================================================== */

const COMPONENTS = [
  {
    name: "Зерриканская сталь",
    type: "component",
    img: "icons/commodities/metal/ingot-steel-brass.webp",
    folder: ["Ремесленные компоненты", "Слитки и минералы", "Боевые приёмы"],
    system: {
      description: p("После полировки и травления эта прочная тигельная сталь из Дальней Зеррикании отливает лёгким латунным блеском."),
      quantity: 1,
      weight: 1,
      cost: 88,
      availability: "unique",
      concealment: "tiny",
      equipped: false,
      stored: false,
      source: { book: BOOK, page: "10" },
      group: "ingots",
      substance: "",
      forage: { where: "Покупается или изготавливается", quantity: "", dc: 0 }
    },
    flags: hbFlags()
  },
  {
    name: "Сияющая сталь",
    type: "component",
    img: "icons/commodities/metal/ingot-engraved-silver.webp",
    folder: ["Ремесленные компоненты", "Слитки и минералы", "Боевые приёмы"],
    system: {
      description: p("Великолепная тигельная сталь, выплавляемая где-то в глубинах Офира и идущая на их лучшие клинки."),
      quantity: 1,
      weight: 1,
      cost: 96,
      availability: "unique",
      concealment: "tiny",
      equipped: false,
      stored: false,
      source: { book: BOOK, page: "10" },
      group: "ingots",
      substance: "",
      forage: { where: "Покупается или изготавливается", quantity: "", dc: 0 }
    },
    flags: hbFlags()
  }
];

/* ========================================================================== */
/*  F. 44 чертежа хоумрула (стр. 10, 13–14)                                   */
/* ========================================================================== */

const IMG_COMP = "icons/sundries/documents/document-torn-diagram-tan.webp";
const IMG_WEAP = "icons/sundries/documents/blueprint-axe.webp";
const IMG_ELDER_W = "icons/sundries/scrolls/scroll-runed-brown-green.webp";
const IMG_WITCHER = "icons/sundries/scrolls/scroll-bound-sealed-red-gold.webp";

const RECIPES = [
  /* -------------------- Чертежи компонентов (2, стр. 10) ------------------ */
  {
    resultName: "Зерриканская сталь", resultType: "component", category: "components",
    level: "journeyman", dc: 17, time: "1 час", surcharge: 65, cost: 212, page: 10,
    img: IMG_COMP, folder: ["Чертежи", "Боевые приёмы", "Компоненты"],
    components: [["Железо", 1], ["Уголь", 5], ["Зерриканская смесь", 1]]
  },
  {
    resultName: "Сияющая сталь", resultType: "component", category: "components",
    level: "master", dc: 20, time: "1 час", surcharge: 71, cost: 255, page: 10,
    img: IMG_COMP, folder: ["Чертежи", "Боевые приёмы", "Компоненты"],
    components: [["Железо", 1], ["Уголь", 10], ["Речная глина", 2], ["Дубильные травы", 2], ["Стекло", 3]]
  },

  /* --------------------- Чертежи оружия (14, стр. 10) --------------------- */
  {
    resultName: "Длинное копьё", resultType: "weapon", category: "weapons",
    level: "novice", dc: 12, time: "6 часов", surcharge: 276, cost: 591, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Укреплённое дерево", 5], ["Сталь", 2], ["Смола", 2], ["Кожа", 3], ["Нитки", 4]]
  },
  {
    resultName: "Пика", resultType: "weapon", category: "weapons",
    level: "novice", dc: 13, time: "6 часов", surcharge: 280, cost: 609, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Укреплённое дерево", 4], ["Древесина", 2], ["Сталь", 1], ["Железо", 1], ["Смола", 4], ["Кожа", 4], ["Нитки", 4]]
  },
  {
    resultName: "Дорио", resultType: "weapon", category: "weapons",
    level: "novice", dc: 14, time: "6 часов", surcharge: 306, cost: 712, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Укреплённое дерево", 6], ["Сталь", 1], ["Железо", 2], ["Смола", 3], ["Кожа", 3], ["Нитки", 4]]
  },
  {
    resultName: "Темерская пика", resultType: "weapon", category: "weapons",
    level: "novice", dc: 14, time: "6 часов", surcharge: 294, cost: 675, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Укреплённое дерево", 4], ["Древесина", 4], ["Сталь", 1], ["Железо", 1], ["Смола", 5], ["Кожа", 4], ["Нитки", 6]]
  },
  {
    resultName: "Контос", resultType: "weapon", category: "weapons",
    level: "journeyman", dc: 17, time: "6 часов", surcharge: 362, cost: 1084, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Зерриканская сталь", 1], ["Укреплённое дерево", 8], ["Кожа", 3], ["Точильный порошок", 1]]
  },
  {
    resultName: "Шафра", resultType: "weapon", category: "weapons",
    level: "journeyman", dc: 16, time: "9 часов", surcharge: 217, cost: 753, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Сталь", 1], ["Железо", 1], ["Кожа", 2], ["Кости животных", 2], ["Нитки", 1], ["Точильный порошок", 2]]
  },
  {
    resultName: "Зерриканская сабля", resultType: "weapon", category: "weapons",
    level: "journeyman", dc: 15, time: "8 часов", surcharge: 230, cost: 553, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Сталь", 1], ["Железо", 1], ["Укреплённое дерево", 2], ["Точильный порошок", 2], ["Шёлк", 1], ["Нитки", 2]]
  },
  {
    resultName: "Тальвар", resultType: "weapon", category: "weapons",
    level: "journeyman", dc: 17, time: "9 часов", surcharge: 418, cost: 1643, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Зерриканская сталь", 2], ["Точильный порошок", 4], ["Эфирная смазка", 1], ["Травильная кислота", 2], ["Кости животных", 2], ["Шёлк", 1], ["Нитки", 2]]
  },
  {
    resultName: "Килич", resultType: "weapon", category: "weapons",
    level: "master", dc: 21, time: "12 часов", surcharge: 553, cost: 2196, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Сталь", 1], ["Сияющая сталь", 2], ["Точильный порошок", 2], ["Масло из дрейка", 1], ["Травильная кислота", 2], ["Укреплённое дерево", 4], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 4]]
  },
  {
    resultName: "Кора", resultType: "weapon", category: "weapons",
    level: "master", dc: 19, time: "10 часов", surcharge: 458, cost: 2022, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Зерриканская сталь", 3], ["Точильный порошок", 3], ["Травильная кислота", 2], ["Кости животных", 4], ["Шёлк", 1], ["Нитки", 4]]
  },
  {
    resultName: "Пата", resultType: "weapon", category: "weapons",
    level: "master", dc: 20, time: "11 часов", surcharge: 431, cost: 1937, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Сталь", 2], ["Зерриканская сталь", 2], ["Масло из дрейка", 1], ["Шёлк", 1], ["Точильный порошок", 2]]
  },
  {
    resultName: "Сайф", resultType: "weapon", category: "weapons",
    level: "master", dc: 21, time: "13 часов", surcharge: 581, cost: 2255, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Сияющая сталь", 2], ["Точильный порошок", 4], ["Масло из дрейка", 1], ["Травильная кислота", 4], ["Укреплённое дерево", 4], ["Кожа драконида", 2], ["Эфирная смазка", 2], ["Нитки", 4]]
  },
  {
    resultName: "Шамшир", resultType: "weapon", category: "weapons",
    level: "master", dc: 21, time: "12 часов", surcharge: 604, cost: 2391, page: 10,
    img: IMG_WEAP, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Сияющая сталь", 2], ["Точильный порошок", 5], ["Масло из дрейка", 1], ["Травильная кислота", 5], ["Укреплённое дерево", 3], ["Кожа драконида", 2], ["Эфирная смазка", 2], ["Нитки", 3]]
  },
  {
    resultName: "Драгунское копьё", resultType: "weapon", category: "elderWeapons",
    level: "grandmaster", dc: 25, time: "12 часов", surcharge: 478, cost: 1245, page: 10,
    img: IMG_ELDER_W, folder: ["Чертежи", "Боевые приёмы", "Оружие"],
    components: [["Махакамская сталь", 1], ["Укреплённое дерево", 10], ["Древесина", 2], ["Чернящее масло", 1], ["Эфирная смазка", 1], ["Масло из дрейка", 1], ["Кожа", 2], ["Смола", 10]]
  },

  /* ------------- Чертежи ведьмачьего снаряжения (3, стр. 13) -------------- */
  {
    resultName: "Серебряный кастет", resultType: "weapon", category: "witcher",
    level: "novice", dc: 12, time: "2 часа", surcharge: 102, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачье снаряжение"],
    components: [["Железо", 1], ["Серебро", 1]]
  },
  {
    resultName: "Серебряный нож", resultType: "weapon", category: "witcher",
    level: "novice", dc: 13, time: "2 часа", surcharge: 123, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачье снаряжение"],
    components: [["Древесина", 1], ["Сталь", 1], ["Серебро", 1]]
  },
  {
    resultName: "Серебряная цепь", resultType: "weapon", category: "witcher",
    level: "journeyman", dc: 16, time: "3 часа", surcharge: 174, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачье снаряжение"],
    components: [["Железо", 1], ["Серебро", 2]]
  },

  /* --------------- Чертежи ведьмачьей брони (14, стр. 13) ----------------- */
  {
    resultName: "Шоссы Мантикоры", resultType: "armor", category: "witcher",
    level: "journeyman", dc: 17, time: "8 часов", surcharge: 729, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Кожа драконида", 2], ["Чешуя драконида", 2], ["Нитки", 6], ["Полотно", 3], ["Шёлк", 2], ["Чернящее масло", 2], ["Пятая эссенция", 1], ["Масло из дрейка", 2], ["Зерриканская сталь", 2]]
  },
  {
    resultName: "Куртка Мантикоры", resultType: "armor", category: "witcher",
    level: "journeyman", dc: 18, time: "8 часов", surcharge: 826, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Кожа драконида", 3], ["Чешуя драконида", 3], ["Нитки", 10], ["Полотно", 4], ["Шёлк", 2], ["Чернящее масло", 2], ["Пятая эссенция", 1], ["Масло из дрейка", 2], ["Зерриканская сталь", 2]]
  },
  {
    resultName: "Шоссы Кота", resultType: "armor", category: "witcher",
    level: "journeyman", dc: 17, time: "8 часов", surcharge: 597, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Кожа драконида", 4], ["Нитки", 8], ["Полотно", 4], ["Огров воск", 2], ["Дубильные травы", 3], ["Чернящее масло", 2], ["Махакамская сталь", 2]]
  },
  {
    resultName: "Дублет Кота", resultType: "armor", category: "witcher",
    level: "journeyman", dc: 18, time: "8 часов", surcharge: 783, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Кожа драконида", 6], ["Нитки", 12], ["Полотно", 6], ["Огров воск", 3], ["Дубильные травы", 5], ["Чернящее масло", 3], ["Махакамская сталь", 2]]
  },
  {
    resultName: "Серебряное усиление брони", resultType: "enhancement", category: "witcher",
    level: "journeyman", dc: 18, time: "4 часа", surcharge: 233, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Серебро", 3], ["Нитки", 3], ["Травильная кислота", 4]]
  },
  {
    resultName: "Шоссы Змеи", resultType: "armor", category: "witcher",
    level: "journeyman", dc: 17, time: "8 часов", surcharge: 541, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Кожа драконида", 4], ["Чешуя драконида", 3], ["Нитки", 8], ["Полотно", 4], ["Масло из дрейка", 3], ["Эфирная смазка", 3]]
  },
  {
    resultName: "Жюпон Змеи", resultType: "armor", category: "witcher",
    level: "journeyman", dc: 18, time: "8 часов", surcharge: 770, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Кожа драконида", 6], ["Чешуя драконида", 4], ["Нитки", 12], ["Полотно", 6], ["Масло из дрейка", 4], ["Эфирная смазка", 4]]
  },
  {
    resultName: "Шоссы Грифона", resultType: "armor", category: "witcher",
    level: "master", dc: 20, time: "10 часов", surcharge: 759, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Махакамская сталь", 2], ["Кожа драконида", 4], ["Чешуя драконида", 2], ["Чернящее масло", 2], ["Пятая эссенция", 2], ["Нитки", 9]]
  },
  {
    resultName: "Кираса Грифона", resultType: "armor", category: "witcher",
    level: "master", dc: 21, time: "10 часов", surcharge: 1198, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Махакамская сталь", 3], ["Кожа драконида", 7], ["Чешуя драконида", 3], ["Чернящее масло", 3], ["Пятая эссенция", 3], ["Нитки", 14]]
  },
  {
    resultName: "Метеоритное усиление брони", resultType: "enhancement", category: "witcher",
    level: "master", dc: 22, time: "6 часов", surcharge: 316, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Метеорит", 3], ["Нитки", 4], ["Травильная кислота", 5]]
  },
  {
    resultName: "Бригантина Волка", resultType: "armor", category: "witcher",
    level: "master", dc: 21, time: "10 часов", surcharge: 1113, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Махакамская сталь", 3], ["Тёмная сталь", 3], ["Кожа драконида", 3], ["Чешуя драконида", 3], ["Масло из дрейка", 3], ["Эфирная смазка", 3], ["Нитки", 16], ["Полотно", 6]]
  },
  {
    resultName: "Шоссы Волка", resultType: "armor", category: "witcher",
    level: "master", dc: 20, time: "10 часов", surcharge: 743, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Махакамская сталь", 2], ["Тёмная сталь", 2], ["Кожа драконида", 2], ["Чешуя драконида", 2], ["Масло из дрейка", 2], ["Эфирная смазка", 2], ["Нитки", 11], ["Полотно", 4]]
  },
  {
    resultName: "Шлем Медведя", resultType: "armor", category: "witcher",
    level: "grandmaster", dc: 25, time: "7 часов", surcharge: 597, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Тёмная сталь", 2], ["Махакамская сталь", 2], ["Кожа драконида", 2], ["Нитки", 4], ["Чернящее масло", 1], ["Масло из дрейка", 1], ["Кости животных", 1]]
  },
  {
    resultName: "Хауберк Медведя", resultType: "armor", category: "witcher",
    level: "grandmaster", dc: 25, time: "28 часов", surcharge: 2336, cost: 0, page: 13,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачья броня"],
    components: [["Тёмная сталь", 8], ["Махакамская сталь", 8], ["Кожа драконида", 6], ["Нитки", 25], ["Чернящее масло", 5], ["Масло из дрейка", 5]]
  },

  /* --------------- Чертежи ведьмачьих мечей (11, стр. 14) ----------------- */
  {
    resultName: "Серебряный меч Грифона", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "13 часов", surcharge: 824, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Серебро", 4], ["Махакамская сталь", 2], ["Точильный порошок", 2], ["Пятая эссенция", 1], ["Укреплённое дерево", 2], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 2]]
  },
  {
    resultName: "Стальной меч Грифона", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "13 часов", surcharge: 798, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Метеорит", 2], ["Махакамская сталь", 2], ["Точильный порошок", 2], ["Пятая эссенция", 1], ["Укреплённое дерево", 2], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 2]]
  },
  {
    resultName: "Серебряный меч Мантикоры", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "13 часов", surcharge: 836, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Серебро", 5], ["Махакамская сталь", 2], ["Точильный порошок", 3], ["Травильная кислота", 3], ["Кости животных", 2], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 2]]
  },
  {
    resultName: "Стальной меч Мантикоры", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "13 часов", surcharge: 770, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Метеорит", 3], ["Махакамская сталь", 2], ["Точильный порошок", 3], ["Травильная кислота", 3], ["Кости животных", 2], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 2]]
  },
  {
    resultName: "Серебряный меч Кота", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "13 часов", surcharge: 770, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Серебро", 5], ["Махакамская сталь", 1], ["Точильный порошок", 4], ["Травильная кислота", 3], ["Укреплённое дерево", 2], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 2]]
  },
  {
    resultName: "Стальной меч Кота", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "13 часов", surcharge: 736, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Метеорит", 3], ["Махакамская сталь", 1], ["Точильный порошок", 5], ["Травильная кислота", 3], ["Укреплённое дерево", 2], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 2]]
  },
  {
    resultName: "Серебряный меч Медведя", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "15 часов", surcharge: 957, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Серебро", 5], ["Махакамская сталь", 3], ["Точильный порошок", 2], ["Травильная кислота", 5], ["Укреплённое дерево", 3], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 3]]
  },
  {
    resultName: "Стальной меч Медведя", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "15 часов", surcharge: 891, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Метеорит", 3], ["Махакамская сталь", 3], ["Точильный порошок", 2], ["Травильная кислота", 5], ["Укреплённое дерево", 3], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 3]]
  },
  {
    resultName: "Клинок Змеи", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "15 часов", surcharge: 795, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Метеорит", 2], ["Серебро", 4], ["Точильный порошок", 4], ["Пятая эссенция", 1], ["Укреплённое дерево", 2], ["Кожа драконида", 1], ["Эфирная смазка", 1], ["Нитки", 1]]
  },
  {
    resultName: "Серебряный меч Волка", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "14 часов", surcharge: 870, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Серебро", 5], ["Махакамская сталь", 3], ["Точильный порошок", 4], ["Травильная кислота", 4], ["Укреплённое дерево", 3], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 2]]
  },
  {
    resultName: "Стальной меч Волка", resultType: "weapon", category: "witcher",
    level: "grandmaster", dc: 25, time: "14 часов", surcharge: 820, cost: 0, page: 14,
    img: IMG_WITCHER, folder: ["Чертежи", "Боевые приёмы", "Ведьмачьи мечи"],
    components: [["Метеорит", 2], ["Махакамская сталь", 3], ["Точильный порошок", 3], ["Травильная кислота", 4], ["Укреплённое дерево", 3], ["Кожа драконида", 2], ["Эфирная смазка", 1], ["Нитки", 2]]
  }
];

/**
 * Внедрить все документы хоумрула «Боевые приёмы» в загруженные источники компендиумов.
 * Повторяемо: если документ с таким же именем уже есть в пакете, он не дублируется.
 * @param {Record<string, object[]>} packs
 * @returns {number} число добавленных документов
 */
export function injectCombatTechniquesPacks(packs) {
  let added = 0;
  const pushUnique = (packName, list) => {
    const target = packs[packName];
    if (!Array.isArray(target)) return;
    const have = new Set(target.map(d => d.name));
    for (const doc of list) {
      if (have.has(doc.name)) continue;
      target.push(structuredClone(doc));
      have.add(doc.name);
      added++;
    }
  };

  pushUnique("techniques", TECHNIQUES.map(makeTechnique));
  pushUnique("weapons", WEAPONS.map(makeWeapon));
  pushUnique("armor", ARMORS.map(makeArmor));
  pushUnique("enhancements", ENHANCEMENTS);
  pushUnique("components", COMPONENTS);
  pushUnique("recipes", RECIPES.map(makeRecipe));

  return added;
}
