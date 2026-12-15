// Генераторы ведущего «под ключ» (PLAN 4.363):
//   1) Кузница кладов (Loot Parcel Generator) — реальные предметы из компендиумов + монеты Континента → сундук/токен на сцене;
//   2) Скейлер и конструктор чудовищ — клонирование/усиление существующего или быстрое существо по уровню угрозы;
//   3) Генератор ведьмачьего заказа «под ключ» — 1 клик создаёт Заказ + Расследование (с 3 уликами) + НИП-заказчика + метку на карте!

import { esc, normName, compareRu, refuse } from "../util.mjs";
import { MONSTER_CLASSES, THREAT_COMPLEXITY, THREAT_DIFFICULTY } from "../data/actor/monster.mjs";
import { CONTINENT_BIOMES } from "../map/continent-geo.mjs";
import { giveItems } from "../crafting/craft.mjs";
import { spawnPlacementFor } from "../core/levels.mjs";
import { playSound } from "../fx/sounds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/* -------------------------------------------------------------------------- */
/*  1. Кузница кладов (Loot Parcel Generator)                                 */
/* -------------------------------------------------------------------------- */

export const LOOT_ARCHETYPES = {
  bandit:      { label: "Схрон разбойников",       packs: ["vedmak.weapons", "vedmak.gear", "vedmak.alchemy"], coinMult: 0.9, cur: "crowns" },
  merchant:    { label: "Повозка купца",           packs: ["vedmak.gear", "vedmak.components", "vedmak.armor"],  coinMult: 1.4, cur: "crowns" },
  noble:       { label: "Сундук дворянина",        packs: ["vedmak.weapons", "vedmak.armor", "vedmak.enhancements"], coinMult: 2.0, cur: "crowns" },
  alchemist:   { label: "Лаборатория алхимика",    packs: ["vedmak.alchemy", "vedmak.components", "vedmak.recipes"], coinMult: 0.8, cur: "crowns" },
  witcher:     { label: "Тайник ведьмака",         packs: ["vedmak.alchemy", "vedmak.enhancements", "vedmak.recipes"], coinMult: 1.0, cur: "crowns" },
  lair:        { label: "Логово чудовища",         packs: ["vedmak.components", "vedmak.weapons", "vedmak.gear"], coinMult: 0.7, cur: "orens" },
  nilfgaard:   { label: "Обоз Нильфгаарда",        packs: ["vedmak.weapons", "vedmak.armor", "vedmak.gear"],      coinMult: 1.3, cur: "florens" }
};

export const WEALTH_TIERS = {
  poor:   { label: "Скудный (15–60 кр.)",    maxCost: 80,   items: [1, 3], coins: [12, 55] },
  modest: { label: "Обычный (60–220 кр.)",   maxCost: 300,  items: [2, 4], coins: [50, 180] },
  rich:   { label: "Богатый (220–700 кр.)",  maxCost: 900,  items: [3, 6], coins: [180, 550] },
  royal:  { label: "Царский (700+ кр.)",     maxCost: 5000, items: [4, 8], coins: [500, 1400] }
};

const randInt = (a, b) => a + Math.floor(Math.random() * Math.max(1, b - a + 1));
const pickOne = arr => arr[Math.floor(Math.random() * arr.length)];

/** Сгенерировать реальный клад/сундук и материализовать его в актёр `loot` + токен на сцене. */
export async function generateLootParcel({
  archetype = "bandit",
  wealth = "modest",
  name = "",
  dropToken = true,
  scene = canvas?.scene
} = {}) {
  if (!game.user?.isGM) return refuse("Генерировать клады может только ведущий.");
  const arch = LOOT_ARCHETYPES[archetype] ?? LOOT_ARCHETYPES.bandit;
  const tier = WEALTH_TIERS[wealth] ?? WEALTH_TIERS.modest;
  const itemCount = randInt(tier.items[0], tier.items[1]);
  const coinAmt = Math.max(5, Math.round(randInt(tier.coins[0], tier.coins[1]) * arch.coinMult));

  const pickedItems = [];
  for (const packId of arch.packs) {
    const pack = game.packs.get(packId);
    if (!pack) continue;
    const idx = await pack.getIndex({ fields: ["system.cost", "img", "type"] });
    const eligible = [...idx].filter(e => {
      const c = Number(e.system?.cost ?? 0);
      return c <= tier.maxCost;
    });
    if (!eligible.length) continue;
    const take = Math.max(1, Math.ceil(itemCount / arch.packs.length));
    for (let i = 0; i < take && pickedItems.length < itemCount; i++) {
      const hit = pickOne(eligible);
      const doc = await pack.getDocument(hit._id).catch(() => null);
      if (doc) pickedItems.push({ data: doc.toObject(), quantity: 1 });
    }
  }

  const folder = game.folders.find(f => f.type === "Actor" && f.name === "Добыча")
    ?? await Folder.create({ name: "Добыча", type: "Actor", color: "#5c4a28" });
  const bagName = String(name || `${arch.label} (${tier.label.split(" ")[0]})`).trim();
  const bag = await Actor.create({
    name: bagName,
    type: "loot",
    img: "icons/containers/bags/pack-leather-brown.webp",
    folder: folder.id,
    ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
    system: { kind: "chest", money: { [arch.cur]: coinAmt } }
  });
  if (pickedItems.length) await giveItems(bag, pickedItems);

  if (dropToken && scene) {
    const cx = Math.round((scene.dimensions?.sceneX ?? 0) + (scene.dimensions?.sceneWidth ?? scene.width ?? 1000) / 2);
    const cy = Math.round((scene.dimensions?.sceneY ?? 0) + (scene.dimensions?.sceneHeight ?? scene.height ?? 1000) / 2);
    await scene.createEmbeddedDocuments("Token", [{
      name: bagName,
      actorId: bag.id,
      actorLink: true,
      x: cx,
      y: cy,
      ...spawnPlacementFor(null, scene),
      texture: { src: "icons/containers/bags/pack-leather-brown.webp" },
      disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL
    }]);
  }
  playSound("ui-coin");
  return { bag, itemCount: bag.items.size, coins: { [arch.cur]: coinAmt } };
}

/* -------------------------------------------------------------------------- */
/*  2. Скейлер и конструктор чудовищ                                          */
/* -------------------------------------------------------------------------- */

const THREAT_BENCHMARKS = {
  simple:  { stat: 5, skill: 5, hpBonus: 0,  armor: 4,  dmg: "2d6+2", bounty: 80 },
  medium:  { stat: 7, skill: 7, hpBonus: 15, armor: 10, dmg: "4d6+2", bounty: 280 },
  complex: { stat: 9, skill: 9, hpBonus: 35, armor: 16, dmg: "5d6+4", bounty: 750 }
};
const DIFF_SHIFT = { easy: -1, uncommon: 0, hard: 2 };

export const MONSTER_TEMPLATES = {
  veteran: { label: "Матёрый (+30% ПЗ, +2 броня, +2 статы)", hpMult: 1.3, armorDelta: 2, statDelta: 2, bountyMult: 1.35 },
  mutated: { label: "Мутировавший (+45% ПЗ, +3 броня, +2 статы)", hpMult: 1.45, armorDelta: 3, statDelta: 2, bountyMult: 1.6 },
  alpha:   { label: "Вожак / Альфа (+75% ПЗ, +4 броня, +3 статы)", hpMult: 1.75, armorDelta: 4, statDelta: 3, bountyMult: 2.0 },
  weak:    { label: "Истощённый (−35% ПЗ, −2 статы)", hpMult: 0.65, armorDelta: -1, statDelta: -2, bountyMult: 0.7 }
};

/** Склонировать и масштабировать существующее чудовище в нового актёра мира. */
export async function scaleMonsterActor(sourceUuid, { template = "veteran", customName = "" } = {}) {
  if (!game.user?.isGM) return refuse("Создавать чудовищ может только ведущий.");
  const src = await fromUuid(sourceUuid);
  if (!src || src.type !== "monster") return refuse("Выберите чудовище-основу.");
  const tpl = MONSTER_TEMPLATES[template] ?? MONSTER_TEMPLATES.veteran;
  const data = src.toObject();
  delete data._id;
  const folder = game.folders.find(f => f.type === "Actor" && f.name === "Столкновения")
    ?? await Folder.create({ name: "Столкновения", type: "Actor", color: "#5a2f2b" });
  data.folder = folder.id;
  const prefix = tpl.label.split(" ")[0];
  data.name = String(customName || `${prefix} ${src.name}`).trim();
  const baseMax = Math.max(10, Number(src.system?.hp?.max ?? src.system?.hp?.value ?? 30));
  const targetMax = Math.max(5, Math.round(baseMax * tpl.hpMult));
  const oldBody = Number(data.system.stats?.body?.base) || 5;
  const oldWill = Number(data.system.stats?.will?.base) || 5;
  const oldBw = Math.floor((oldBody + oldWill) / 2);
  for (const sk of ["ref", "dex", "body", "will"]) {
    if (data.system.stats?.[sk]) {
      data.system.stats[sk].base = Math.max(1, (Number(data.system.stats[sk].base) || 5) + tpl.statDelta);
    }
  }
  const newBody = Number(data.system.stats?.body?.base) || oldBody;
  const newWill = Number(data.system.stats?.will?.base) || oldWill;
  const derivedHpDelta = (Math.floor((newBody + newWill) / 2) - oldBw) * 5;
  data.system.bonus = data.system.bonus ?? {};
  // Учитываем прибавку/убыль ПЗ от изменения Тел и Воли, чтобы не масштабировать ПЗ дважды
  data.system.bonus.hp = (Number(data.system.bonus.hp) || 0) + (targetMax - baseMax) - derivedHpDelta;
  data.system.hp.value = targetMax;
  data.system.armor = Math.max(0, (Number(data.system.armor) || 0) + tpl.armorDelta);
  data.system.bounty = Math.max(0, Math.round((Number(data.system.bounty) || 0) * tpl.bountyMult));
  const actor = await Actor.create(data);
  if (actor) {
    const hpMax = actor.system?.hp?.max ?? targetMax;
    const staMax = actor.system?.sta?.max ?? actor.system?.sta?.value ?? 0;
    if (actor.system?.hp?.value !== hpMax || actor.system?.sta?.value !== staMax) {
      await actor.update({ "system.hp.value": hpMax, "system.sta.value": staMax });
    }
  }
  playSound("monster-roar");
  return actor;
}

/** Быстро создать сбалансированное новое чудовище по уровню угрозы и классу. */
export async function buildQuickMonster({
  name = "Неведомая тварь",
  monsterClass = "necrophage",
  complexity = "medium",
  difficulty = "uncommon",
  attackName = "Когти и клыки"
} = {}) {
  if (!game.user?.isGM) return refuse("Создавать чудовищ может только ведущий.");
  const bench = THREAT_BENCHMARKS[complexity] ?? THREAT_BENCHMARKS.medium;
  const shift = DIFF_SHIFT[difficulty] ?? 0;
  const stVal = Math.max(2, bench.stat + shift);
  const skVal = Math.max(2, bench.skill + shift);
  const folder = game.folders.find(f => f.type === "Actor" && f.name === "Столкновения")
    ?? await Folder.create({ name: "Столкновения", type: "Actor", color: "#5a2f2b" });
  const actor = await Actor.create({
    name: String(name || "Неведомая тварь").trim(),
    type: "monster",
    folder: folder.id,
    img: "systems/vedmak/assets/fan/monsters/mons-wraith.webp",
    system: {
      monsterClass,
      bodyType: monsterClass === "humanoid" ? "humanoid" : "monster",
      threat: { complexity, difficulty },
      armor: Math.max(0, bench.armor + shift * 2),
      bounty: Math.round(bench.bounty * (difficulty === "hard" ? 1.4 : difficulty === "easy" ? 0.75 : 1)),
      bonus: { hp: bench.hpBonus },
      stats: {
        int: { base: Math.max(2, stVal - 2) },
        ref: { base: stVal },
        dex: { base: stVal },
        body: { base: stVal + 1 },
        spd: { base: stVal },
        emp: { base: 2 },
        cra: { base: 2 },
        will: { base: stVal }
      },
      skills: {
        brawling: { value: skVal },
        melee: { value: skVal },
        dodge: { value: skVal },
        athletics: { value: skVal },
        awareness: { value: skVal },
        stealth: { value: Math.max(2, skVal - 1) }
      }
    },
    items: [{
      name: String(attackName || "Когти и клыки"),
      type: "weapon",
      system: {
        category: "natural",
        skill: "melee",
        damage: bench.dmg,
        damageTypes: ["slashing"],
        equipped: true,
        attackSpeed: complexity === "complex" ? 2 : 1
      }
    }]
  });
  await actor.update({ "system.hp.value": actor.system.hp.max, "system.sta.value": actor.system.sta.max });
  playSound("monster-roar");
  return actor;
}

/* -------------------------------------------------------------------------- */
/*  3. Генератор ведьмачьего заказа «под ключ»                                */
/* -------------------------------------------------------------------------- */

const CONTRACT_TWISTS = [
  "Чудовище появилось из-за проклятия, которое навлёк сам заказчик или его родня.",
  "На самом деле жертв убивают не твари, а люди, прикрывающиеся легендой о чудовище.",
  "Существо разумно и защищает своё потомство — с ним можно договориться или снять заклятие.",
  "Заказчик не собирается платить всю сумму и уже нанял головорезов на обратную дорогу.",
  "По следам твари идёт конкурирующий охотник за головами, готовый украсть трофей."
];

/**
 * Создать связный ведьмачий заказ «под ключ» в 1 клик:
 * Заказ на Доске + Расследование с 3 уликами + НИП-заказчик + (если активна карта) метка угрозы на vedmak-map!
 */
export async function generateTurnkeyContract({
  monsterUuid = "",
  monsterName = "",
  location = "Окрестности Велена",
  biome = "forest",
  reward = 0,
  twist = ""
} = {}) {
  if (!game.user?.isGM) return refuse("Создавать заказы может только ведущий.");
  let monsterDoc = monsterUuid ? await fromUuid(monsterUuid).catch(() => null) : null;
  if (!monsterDoc && !monsterName) {
    const pack = game.packs.get("vedmak.bestiary");
    if (pack) {
      const idx = [...(await pack.getIndex({ fields: ["system.bounty", "system.monsterClass"] }))]
        .filter(e => !["humanoid", "beast"].includes(e.system?.monsterClass));
      if (idx.length) {
        const hit = pickOne(idx);
        monsterDoc = await pack.getDocument(hit._id).catch(() => null);
      }
    }
  }
  const beastName = monsterDoc?.name || monsterName || "Утопец-вожак";
  const beastClass = MONSTER_CLASSES[monsterDoc?.system?.monsterClass] ?? "Чудовище";
  const finalReward = Math.max(50, Number(reward) || Number(monsterDoc?.system?.bounty) || 250);
  const chosenTwist = String(twist || pickOne(CONTRACT_TWISTS)).trim();

  // 1. Заказчик через Кузницу НИП
  let clientActor = null;
  try {
    const nf = await import("./npc-forge.mjs");
    const bp = nf.generateNpcBlueprint({ archetype: "merchant", threat: "civilian" });
    clientActor = await nf.createForgedNpc(bp, { spawnOnScene: false, openSheet: false });
    await clientActor?.setFlag?.("vedmak", "npcMeta", {
      location,
      faction: "Местные жители",
      voice: "Взволнованный, говорит торопливо",
      attitude: "1",
      status: "alive",
      debts: `Заказчик контракта на «${beastName}» (${finalReward} кр.)`,
      notes: chosenTwist
    });
  } catch {}
  const clientName = clientActor?.name || "Староста поселения";

  // 2. Заказ на Доске заказов
  let contract = null;
  let contractsApi = null;
  try {
    contractsApi = await import("../campaign/contracts.mjs");
    contract = contractsApi.newContract({
      title: `Заказ: ${beastName} (${location})`,
      client: clientName,
      location,
      reward: `${finalReward} крон`,
      monsterUuid: monsterDoc?.uuid ?? "",
      status: "available",
      summary: `В округе ${location} объявилась тварь. Заказчик ${clientName} обещает ${finalReward} крон за доказательство смерти чудовища.`,
      gmNotes: `Истинная цель: ${beastName} (${beastClass}). Поворот: ${chosenTwist}`
    });
    const list = contractsApi.contracts();
    list.unshift(contract);
    await contractsApi.saveContracts(list);
  } catch (err) { console.warn("vedmak | turnkey contract", err); }

  // 3. Расследование с 3 уликами (цепочка + подозреваемый — Расследования 2.0)
  let mystery = null;
  try {
    const inv = await import("../investigation/investigation.mjs");
    mystery = inv.newMystery("average", {
      goal: `Охота: ${beastName} (${location})`,
      contractId: contract?.id ?? "",
      monsterUuid: monsterDoc?.uuid ?? "",
      monsterName: beastName,
      visible: true,
      notes: `Заказчик: ${clientName}. Тварь: ${beastName} (${beastClass}). Скрытый поворот: ${chosenTwist}`
    });
    const susp = inv.newSuspect({
      name: beastName,
      actorUuid: monsterDoc?.uuid ?? "",
      img: monsterDoc?.img || "icons/svg/mystery-man.svg",
      motive: `Охотничьи угодья (${location})`,
      status: "prime",
      visible: false
    });
    const c2 = inv.newClue({
      name: `Следы на месте нападения (${location})`,
      type: "scene",
      dc: 14,
      obf: 2,
      revealed: false,
      suspectId: susp.id,
      description: "Свежие следы и клочья шерсти на краю тропы.",
      reveal: "Следы уводят вглубь урочища прямо к логову твари."
    });
    const c1 = inv.newClue({
      name: "Осмотр тела последней жертвы",
      type: "body",
      dc: 14,
      obf: 0,
      keyClue: true,
      revealed: true,
      unlocksClueId: c2.id,
      suspectId: susp.id,
      description: `Осмотр ран и следов на теле жертвы близ «${location}».`,
      reveal: `Характер ран указывает на существо класса «${beastClass}» — и на земле видны следы, ведущие к месту нападения.`
    });
    const c3 = inv.newClue({
      name: `Разговор с заказчиком (${clientName})`,
      type: "interrogation",
      dc: 15,
      obf: 3,
      revealed: true,
      description: `Расспросить «${clientName}» о том, как всё началось.`,
      reveal: `Заказчик проговаривается: ${chosenTwist}`
    });
    mystery.clues.push(c1, c2, c3);
    mystery.suspects.push(susp);
    const mList = inv.mysteries();
    mList.unshift(mystery);
    await inv.saveMysteries(mList);
    if (contract && mystery?.id && contractsApi) {
      const cList = contractsApi.contracts();
      const saved = cList.find(c => c.id === contract.id);
      if (saved) {
        saved.mysteryId = mystery.id;
        contract.mysteryId = mystery.id;
        await contractsApi.saveContracts(cList, { skipHazardSync: true });
      }
    }
  } catch (err) { console.warn("vedmak | turnkey mystery", err); }

  // 4. Метка угрозы на vedmak-map (если модуль активен)
  if (game.vedmakMap?.addHazard) {
    await game.vedmakMap.addHazard({
      name: `Заказ: ${beastName}`,
      category: "contract",
      biome,
      location,
      client: clientName,
      reward: `${finalReward} кр.`,
      contractId: contract?.id ?? "",
      desc: `${location} · Награда ${finalReward} кр.`
    }).catch(() => {});
  }

  playSound("parchment");
  await ChatMessage.create({
    speaker: { alias: "Генератор заказа" },
    whisper: ChatMessage.getWhisperRecipients("GM").map(u => u.id),
    content: `<div class="vedmak-card">
      <header class="card-head">
        <span class="card-glyph"><i class="fa-solid fa-scroll"></i></span>
        <div class="card-ident">
          <span class="card-name">Заказ под ключ: ${esc(beastName)}</span>
          <span class="card-sub">${esc(location)} · ${finalReward} кр. · Заказчик: ${esc(clientName)}</span>
        </div>
      </header>
      <div class="card-body">
        <p><b>Создано:</b> контракт на Доске, расследование с 3 уликами и карточка заказчика в Реестре НИП.</p>
        <p><b>Скрытый поворот:</b> ${esc(chosenTwist)}</p>
      </div>
    </div>`
  });

  return { contract, mystery, clientActor, beastName, reward: finalReward, twist: chosenTwist };
}

/* -------------------------------------------------------------------------- */
/*  Окно «Генераторы ведущего» (ApplicationV2)                                */
/* -------------------------------------------------------------------------- */

export class GmGeneratorsApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-gm-generators",
    classes: ["vedmak", "vd-tool-win", "vd-gmgen-app"],
    window: { title: "Генераторы ведущего", icon: "fa-solid fa-wand-magic-sparkles", resizable: true },
    position: { width: 820, height: 640 },
    actions: {
      setTab: GmGeneratorsApp.#onSetTab,
      genLoot: GmGeneratorsApp.#onGenLoot,
      scaleMonster: GmGeneratorsApp.#onScaleMonster,
      buildMonster: GmGeneratorsApp.#onBuildMonster,
      genContract: GmGeneratorsApp.#onGenContract
    }
  };

  static PARTS = {
    body: { template: "systems/vedmak/templates/apps/gm-generators.hbs", scrollable: [".vd-gg-scroll"] }
  };

  activeTab = "loot";

  static open(opts = {}) {
    if (!game.user?.isGM) return refuse("Генераторы ведущего доступны только ГМ.");
    const existing = foundry.applications.instances.get(this.DEFAULT_OPTIONS.id);
    if (existing) {
      if (opts.tab) existing.activeTab = opts.tab;
      Promise.resolve(existing.render({ force: true }))
        .then(() => { if (existing.rendered) existing.bringToFront?.(); })
        .catch(() => {});
      return existing;
    }
    const app = new this();
    if (opts.tab) app.activeTab = opts.tab;
    app.render({ force: true });
    return app;
  }

  async _prepareContext() {
    const pack = game.packs.get("vedmak.bestiary");
    const rawPack = pack
      ? [...(await pack.getIndex({ fields: ["system.monsterClass"] }))]
        .map(e => ({ uuid: e.uuid, name: e.name, monsterClass: e.system?.monsterClass ?? "" }))
        .sort((a, b) => compareRu(a.name, b.name))
      : [];
    const rawWorld = game.actors
      .filter(a => a.type === "monster")
      .map(a => ({ uuid: a.uuid, name: `[Мир] ${a.name}`, monsterClass: a.system?.monsterClass ?? "" }))
      .sort((a, b) => compareRu(a.name, b.name));
    const bestiary = rawPack.map(({ uuid, name }) => ({ uuid, name }));
    const worldMonsters = rawWorld.map(({ uuid, name }) => ({ uuid, name }));
    const contractMonsterOptions = [
      ...rawWorld.filter(m => m.monsterClass !== "beast").map(({ uuid, name }) => ({ uuid, name })),
      ...rawPack.filter(m => m.monsterClass !== "beast").map(({ uuid, name }) => ({ uuid, name }))
    ];
    return {
      isLoot: this.activeTab === "loot",
      isMonster: this.activeTab === "monster",
      isContract: this.activeTab === "contract",
      archetypes: Object.entries(LOOT_ARCHETYPES).map(([key, v]) => ({ key, label: v.label })),
      wealthTiers: Object.entries(WEALTH_TIERS).map(([key, v]) => ({ key, label: v.label })),
      templates: Object.entries(MONSTER_TEMPLATES).map(([key, v]) => ({ key, label: v.label })),
      monsterOptions: [...worldMonsters, ...bestiary],
      contractMonsterOptions,
      classes: Object.entries(MONSTER_CLASSES).map(([key, label]) => ({ key, label })),
      complexities: Object.entries(THREAT_COMPLEXITY).map(([key, label]) => ({ key, label })),
      difficulties: Object.entries(THREAT_DIFFICULTY).map(([key, label]) => ({ key, label })),
      biomes: Object.entries(CONTINENT_BIOMES).map(([key, v]) => ({ key, label: v.label }))
    };
  }

  static #onSetTab(_ev, target) {
    const t = target.dataset.tab;
    if (["loot", "monster", "contract"].includes(t)) {
      this.activeTab = t;
      this.render();
    }
  }

  static async #onGenLoot() {
    const root = this.element;
    const res = await generateLootParcel({
      archetype: root.querySelector('select[name="lootArch"]')?.value,
      wealth: root.querySelector('select[name="lootWealth"]')?.value,
      name: root.querySelector('input[name="lootName"]')?.value,
      dropToken: Boolean(root.querySelector('input[name="lootDrop"]')?.checked)
    });
    if (res?.bag) {
      ui.notifications.info(`Клад «${res.bag.name}» создан (предметов: ${res.itemCount}).`);
      res.bag.sheet?.render(true);
    }
  }

  static async #onScaleMonster() {
    const root = this.element;
    const uuid = root.querySelector('select[name="scSource"]')?.value;
    const template = root.querySelector('select[name="scTpl"]')?.value;
    const customName = root.querySelector('input[name="scName"]')?.value;
    const actor = await scaleMonsterActor(uuid, { template, customName });
    if (actor) {
      ui.notifications.info(`Создан вариант чудовища: «${actor.name}» (ПЗ ${actor.system.hp.max}, Броня ${actor.system.armor}).`);
      actor.sheet?.render(true);
    }
  }

  static async #onBuildMonster() {
    const root = this.element;
    const actor = await buildQuickMonster({
      name: root.querySelector('input[name="qmName"]')?.value,
      monsterClass: root.querySelector('select[name="qmClass"]')?.value,
      complexity: root.querySelector('select[name="qmComp"]')?.value,
      difficulty: root.querySelector('select[name="qmDiff"]')?.value,
      attackName: root.querySelector('input[name="qmAtk"]')?.value
    });
    if (actor) {
      ui.notifications.info(`Чудовище «${actor.name}» создано в папке «Столкновения».`);
      actor.sheet?.render(true);
    }
  }

  static async #onGenContract() {
    const root = this.element;
    const res = await generateTurnkeyContract({
      monsterUuid: root.querySelector('select[name="ctMonster"]')?.value || "",
      location: root.querySelector('input[name="ctLoc"]')?.value || "Окрестности Велена",
      biome: root.querySelector('select[name="ctBiome"]')?.value || "forest",
      reward: Number(root.querySelector('input[name="ctReward"]')?.value) || 0,
      twist: root.querySelector('input[name="ctTwist"]')?.value || ""
    });
    if (res) ui.notifications.info(`Заказ под ключ на «${res.beastName}» полностью собран!`);
  }
}
