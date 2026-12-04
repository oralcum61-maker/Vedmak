// Боевой помощник ведущего для чудовищ и НИП: тактическая сводка хода, выбор приоритетной цели,
// быстрые способности бестиария, проверка знаний игроками с автооткрытием сведений и разделка туши.

import { SKILLS } from "../config/skills.mjs";
import { MONSTER_CLASSES } from "../data/actor/monster.mjs";
import { RESIST_KEYS } from "../config/combat.mjs";
import { STATUS_EFFECTS } from "./statuses.mjs";
import { applyStatus } from "./damage.mjs";
import { traitSummary } from "./monster-traits.mjs";
import { actorToken, tokenDistance, resolveActor, postCard, asGM, registerGMHandler } from "./common.mjs";
import { registerChatAction } from "./chat-actions.mjs";
import { currencyForName, lootCoins } from "../character/money.mjs";
import { giveItems } from "../crafting/craft.mjs";
import { esc, normName, refuse } from "../util.mjs";

const SUSCEPT_SHORT = {
  silver: "серебро", meteorite: "метеорит", fire: "огонь", dimeritium: "двимерит",
  specterOil: "масло от призраков", necrophageOil: "масло от трупоедов", vampireOil: "масло от вампиров",
  cursedOil: "масло от проклятых", beastOil: "масло от зверей", hybridOil: "масло от гибридов",
  insectoidOil: "масло от инсектоидов", ogroidOil: "масло от огров", relictOil: "масло от реликтов",
  draconidOil: "масло от драконидов", elementaOil: "масло от духов стихий", hangedMansVenom: "яд повешенного",
  moondust: "лунная пыль", yrden: "Ирден", igni: "Игни", aard: "Аард", axii: "Аксий",
  northernWind: "Северный ветер", samum: "Самум", dancingStar: "Танцующая звезда", devilsPuffball: "Чёртов гриб"
};

const STATUS_MATCHERS = [
  { id: "poisoned",    re: /отравлен|яд\b|ядовит/i },
  { id: "bleeding",    re: /кровотечен/i },
  { id: "burning",     re: /горен|поджиг|воспламен/i },
  { id: "prone",       re: /сби[тв]\s+с\s+ног|опрокид|падает\s+наземь/i },
  { id: "stun",        re: /ошеломлен|оглуш/i },
  { id: "frightened",  re: /\bстрах|пуга|ужас/i },
  { id: "blind",       re: /ослепл|слепнет|слепот/i },
  { id: "nausea",      re: /тошнот/i },
  { id: "freeze",      re: /замороз|обморож/i },
  { id: "staggered",   re: /дезориентац|шатает/i },
  { id: "grappled",    re: /захват|схватить|удержива/i }
];

const SKILL_MATCHERS = Object.entries(SKILLS)
  .map(([key, cfg]) => ({ key, label: cfg.label.split("/")[0].trim() }))
  .sort((a, b) => b.label.length - a.label.length);

function stripTags(html) {
  return String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/** Разобрать текст способности чудовища: проверка навыка, СЛ защиты и накладываемые состояния. */
export function parseAbilityMeta(actor, ability) {
  const plain = stripTags(ability?.description);
  const dcMatch = plain.match(/СЛ\s*(\d+)/i);
  const dc = dcMatch ? Number(dcMatch[1]) : 0;
  const dmgMatch = plain.match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)\s*(?:урона|ед\.\s*урона)/i);
  const damage = dmgMatch ? dmgMatch[1].replace(/\s+/g, "") : "";

  const statuses = [];
  for (const m of STATUS_MATCHERS) {
    if (m.re.test(plain)) {
      const st = STATUS_EFFECTS.find(s => s.id === m.id);
      if (st) statuses.push({ id: m.id, name: st.name });
    }
  }

  let skillKey = "";
  let skillLabel = "";
  for (const sk of SKILL_MATCHERS) {
    if (plain.toLowerCase().includes(sk.label.toLowerCase()) && (actor?.system?.skills?.[sk.key]?.total ?? 0) > 0) {
      skillKey = sk.key;
      skillLabel = sk.label;
      break;
    }
  }

  const tags = [];
  if (damage) tags.push(damage);
  if (dc) tags.push(`СЛ ${dc}`);
  for (const st of statuses.slice(0, 2)) tags.push(st.name);

  return {
    plain,
    short: plain.length > 135 ? `${plain.slice(0, 132)}…` : plain,
    dc,
    damage,
    statuses,
    skillKey,
    skillLabel,
    tags
  };
}

/** Оценить видимых противников на сцене и выбрать приоритетную цель для чудовища/НИП. */
function pickPriorityTarget(actor) {
  const myTok = actorToken(actor);
  const scene = canvas?.scene;
  if (!scene || !canvas?.tokens) return null;

  const cls = actor.system?.monsterClass ?? "humanoid";
  const bloodHunter = ["necrophage", "vampire", "beast", "cursed"].includes(cls);
  const mageHunter = ["specter", "elementa"].includes(cls) || /охотник|чароде|двимерит/i.test(actor.name);

  let best = null;
  for (const t of canvas.tokens.placeables) {
    const a = t.actor;
    if (!a || a === actor || a.type !== "character") continue;
    if (t.document.hidden && !game.user.isGM) continue;
    const hp = a.system?.hp?.value ?? 0;
    const hpMax = Math.max(1, a.system?.hp?.max ?? 1);
    if (hp <= 0 || a.statuses?.has("dead")) continue;
    // Не предлагаем дружественных того же лагеря
    if (myTok && t.document.disposition === myTok.disposition && myTok.disposition !== 0) continue;

    const hpPct = Math.round((hp / hpMax) * 100);
    const dist = myTok ? Math.round(tokenDistance(myTok, t.document) * 10) / 10 : null;
    const torsoSp = a.system?.derived?.armor?.torso?.sp ?? 0;
    const vigor = a.system?.derived?.vigor ?? 0;

    let score = 10;
    const reasons = [];
    if (dist !== null) {
      score += Math.max(0, 16 - dist);
      if (dist <= 3) reasons.push(`рядом (${dist} м)`);
    }
    if (hpPct <= 45) {
      score += bloodHunter ? 14 : 8;
      reasons.push(`ранен (${hpPct}% ПЗ)`);
    }
    if (vigor >= 5 && mageHunter) {
      score += 12;
      reasons.push(`одарённый (Энергия ${vigor})`);
    }
    if (torsoSp <= 4) {
      score += 5;
      if (!reasons.length) reasons.push(`лёгкая защита (${torsoSp} ПБ)`);
    }

    if (!best || score > best.score) {
      best = {
        score,
        tokenId: t.id,
        name: t.name || a.name,
        img: a.img,
        hp,
        hpMax,
        hpPct,
        distM: dist,
        reason: reasons.slice(0, 2).join(" · ") || (dist !== null ? `дистанция ${dist} м` : "видимая цель")
      };
    }
  }
  return best;
}

/** Собрать полную тактическую сводку для попапа «Тактика» в боевом HUD. */
export function analyzeMonsterTactics(actor) {
  if (!actor || actor.type !== "monster") return null;
  const sys = actor.system;
  const hp = sys.hp?.value ?? 0;
  const hpMax = Math.max(1, sys.hp?.max ?? 1);
  const hpPct = Math.max(0, Math.min(100, Math.round((hp / hpMax) * 100)));
  const woundThr = sys.derived?.woundThreshold ?? Math.floor(hpMax / 5);
  const intel = String(sys.info?.intelligence ?? "").toLowerCase();
  const cls = sys.monsterClass ?? "humanoid";
  const fearless = ["necrophage", "specter", "elementa", "insectoid"].includes(cls) || /неразум|безмозг|автомат/i.test(intel);

  let phase = { tone: "ok", label: "Полная сила", note: "Открывает бой сильнейшим приёмом или сближается с уязвимой целью." };
  if (hp <= 0) {
    phase = { tone: "dead", label: "Повержено", note: "Существо пало — можно разделать тушу и забрать трофеи." };
  } else if (hp <= woundThr) {
    phase = {
      tone: "bad",
      label: "Тяжело ранено (×½)",
      note: fearless
        ? "Не ведает страха — бьётся в слепой ярости до последнего издыхания."
        : cls === "beast"
          ? "Инстинкт велит рвать когти прочь; если путь отрезан — бросается на ближайшего."
          : "Ищет укрытие, отход или пощаду; бережёт последние силы на защиту."
    };
  } else if (hpPct <= 50) {
    phase = { tone: "warn", label: "Ожесточение", note: "Пускает в ход особые способности, яд, захват или смену позиции." };
  }

  const hints = [];
  const fastWeapons = (actor.itemTypes?.weapon ?? []).filter(w => w.system.equipped && (w.system.attackSpeed ?? 1) > 1);
  if (fastWeapons.length) {
    const w = fastWeapons[0];
    hints.push(`Серия ударов: «${w.name}» бьёт ${w.system.attackSpeed}× за ход.`);
  }
  const traits = traitSummary(actor);
  for (const t of traits) {
    if (typeof t === "string" && t.trim()) {
      const s = t.trim();
      hints.push(`${s.charAt(0).toUpperCase()}${s.slice(1)}.`);
    } else if (t?.label || t?.hint) {
      hints.push([t.label, t.hint].filter(Boolean).join(": "));
    }
  }
  if ((sys.vigor ?? 0) > 0 && (actor.itemTypes?.spell?.length ?? 0) > 0) {
    hints.push(`Магия: Энергия ${sys.vigor}, заклинаний — ${actor.itemTypes.spell.length}.`);
  }

  const weakParts = [];
  if (sys.weakness === "silver") weakParts.push("серебро");
  else if (sys.weakness === "meteorite") weakParts.push("метеоритная сталь");
  for (const k of sys.susceptibilities ?? []) {
    weakParts.push(SUSCEPT_SHORT[k] ?? RESIST_KEYS[k] ?? k);
  }
  if (sys.info?.susceptText) weakParts.push(sys.info.susceptText);

  const abilities = (sys.abilities ?? []).map((a, index) => {
    const meta = parseAbilityMeta(actor, a);
    return {
      index,
      name: a.name || "Способность",
      kind: a.kind || "ability",
      ...meta
    };
  });

  const abilityGroups = [
    { kind: "ability",  label: "Особые приёмы и способности", rows: abilities.filter(a => a.kind === "ability" || !["weakness", "variant", "service", "note"].includes(a.kind)) },
    { kind: "weakness", label: "Уязвимости и особенности",    rows: abilities.filter(a => a.kind === "weakness") },
    { kind: "other",    label: "Разновидности и заметки",     rows: abilities.filter(a => ["variant", "service", "note"].includes(a.kind)) }
  ].filter(g => g.rows.length > 0);

  const unharvested = (sys.loot ?? []).filter(l => !l.taken && l.name).length;

  return {
    classLabel: MONSTER_CLASSES[cls] ?? cls,
    phase,
    bestTarget: hp > 0 ? pickPriorityTarget(actor) : null,
    hints: hints.slice(0, 4),
    weaknessLine: weakParts.length ? weakParts.join(" · ") : "обычное оружие наносит полный урон",
    senses: sys.info?.senses || "",
    abilityCount: abilities.length,
    abilityGroups,
    commonDC: sys.knowledge?.commonDC || 14,
    witcherDC: sys.knowledge?.witcherDC || 14,
    hasLore: !!(stripTags(sys.commonKnowledge) || stripTags(sys.witcherKnowledge)),
    lootCount: (sys.loot ?? []).filter(l => l.name).length,
    unharvested,
    canHarvest: unharvested > 0,
    isDead: hp <= 0
  };
}

/** Применить способность чудовища из HUD: карточка в чат + кнопки состояний и броска навыка. */
export async function triggerMonsterAbility(actor, index, { rollSkillNow = false } = {}) {
  const raw = actor?.system?.abilities?.[index];
  if (!raw) return null;
  const meta = parseAbilityMeta(actor, raw);
  const buttons = [];
  for (const st of meta.statuses) {
    buttons.push({ action: `monsterStatus:${st.id}`, label: `Наложить «${st.name}» цели` });
  }
  if (rollSkillNow && meta.skillKey) {
    await actor.rollSkill(meta.skillKey, { subtitle: `Способность: ${raw.name}` });
  }
  return postCard({
    template: "systems/vedmak/templates/chat/monster-tactic.hbs",
    data: {
      actorName: actor.name,
      actorImg: actor.img,
      title: raw.name,
      subtitle: `${actor.name} · ${MONSTER_CLASSES[actor.system.monsterClass] ?? "Существо"}`,
      html: raw.description,
      tags: meta.tags,
      buttons
    },
    actor,
    flags: { monsterAbility: { actorUuid: actor.uuid, index, statuses: meta.statuses.map(s => s.id), dc: meta.dc } }
  });
}

/* --------------------- Проверка знаний о чудовище --------------------- */

function hasStorybook(actor) {
  return (actor?.itemTypes?.gear ?? []).some(g => normName(g.name) === "книга сказок" && !g.system?.stored && (g.system?.quantity ?? 1) > 0);
}

/** Отправить в чат карточку «Что известно о существе?» с кнопками броска для игроков (СЛ скрыта!). */
export async function promptMonsterKnowledge(actor) {
  if (!actor || actor.type !== "monster") return null;
  const sys = actor.system;
  const facts = [
    sys.info?.height ? `Рост: ${sys.info.height}` : "",
    sys.info?.weight ? `Вес: ${sys.info.weight}` : ""
  ].filter(Boolean).join(" · ");

  return postCard({
    template: "systems/vedmak/templates/chat/monster-lore-prompt.hbs",
    data: {
      actorName: actor.name,
      actorImg: actor.img,
      facts
    },
    actor,
    flags: {
      monsterLore: {
        monsterUuid: actor.uuid,
        commonDC: sys.knowledge?.commonDC || 14,
        witcherDC: sys.knowledge?.witcherDC || 14
      }
    }
  });
}

/** Игрок для броска знаний: выделенный свой персонаж или привязанный персонаж пользователя. */
function pickLearnerActor() {
  const ctrl = canvas?.tokens?.controlled?.find(t => t.actor?.type === "character" && t.actor.isOwner)?.actor;
  if (ctrl) return ctrl;
  if (game.user.character?.type === "character" && game.user.character.isOwner) return game.user.character;
  return game.actors.find(a => a.type === "character" && a.isOwner) ?? null;
}

function buildUnlockedLoreHtml(monster, kind) {
  const sys = monster.system;
  if (kind === "common") {
    const body = sys.commonKnowledge?.trim() || "<p>В народе об этой твари ходят лишь смутные слухи.</p>";
    return `<div data-lore-unlocked="common"><h4>Народные поверья</h4>${body}</div>`;
  }
  const cls = MONSTER_CLASSES[sys.monsterClass] ?? sys.monsterClass;
  const weak = [];
  if (sys.weakness === "silver") weak.push("серебро");
  else if (sys.weakness === "meteorite") weak.push("метеоритная сталь");
  for (const k of sys.susceptibilities ?? []) weak.push(SUSCEPT_SHORT[k] ?? RESIST_KEYS[k] ?? k);
  if (sys.info?.susceptText) weak.push(sys.info.susceptText);
  const metaLine = `<p><b>Класс:</b> ${esc(cls)}${weak.length ? ` · <b>Уязвимости:</b> ${esc(weak.join(", "))}` : ""}</p>`;
  const body = sys.witcherKnowledge?.trim() || "<p>Особых заметок цеха об этой особи нет.</p>";
  return `<div data-lore-unlocked="witcher"><h4>Ведьмачьи знания</h4>${metaLine}${body}</div>`;
}

async function writeUnlockedLoreGM(monsterUuid, kind) {
  const monster = resolveActor(monsterUuid);
  if (!monster || monster.type !== "monster") return;
  const marker = `data-lore-unlocked="${kind}"`;
  const cur = String(monster.system.playerNotes ?? "");
  if (cur.includes(marker)) return;
  const block = buildUnlockedLoreHtml(monster, kind);
  const updates = { "system.playerNotes": cur ? `${cur}\n${block}` : block };
  // Даём игрокам «Ограниченный» доступ к листу, чтобы открытые знания читались и на листе существа
  if ((monster.ownership?.default ?? 0) < CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED) {
    updates["ownership.default"] = CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED;
  }
  await monster.update(updates);
}

/* --------------------- Автоматическая разделка туши --------------------- */

async function evalLootQuantity(rawQty) {
  const q = String(rawQty || "1").trim().replace(/[кk]/gi, "d").replace(/\s+/g, "");
  if (/^\d+$/.test(q)) return { count: Number(q), formula: "", rolled: null };
  const m = q.match(/^(\d*d\d+(?:[+-]\d+)?)(?:\/(\d+))?$/i);
  if (!m) return { count: 1, formula: "", rolled: null };
  const r = await new Roll(m[1]).evaluate();
  const div = Number(m[2]) || 1;
  const count = Math.max(0, Math.floor(r.total / div));
  return { count, formula: q, rolled: r };
}

/** Разделать тушу чудовища: рассчитать все формулы добычи, сложить предметы в актёр «Добыча» (или герою) и отметить взятым. */
export async function harvestMonsterLoot(monster, { targetActor = null } = {}) {
  if (!monster || monster.type !== "monster") return null;
  if (!game.user.isGM && !monster.isOwner) return refuse("Разделать добычу чудовища может ведущий.");

  const rows = foundry.utils.deepClone(monster.system.toObject().loot ?? []);
  const pendingIdx = rows.map((r, i) => (!r.taken && r.name ? i : -1)).filter(i => i >= 0);
  if (!pendingIdx.length) {
    ui.notifications.info(`У «${monster.name}» вся добыча уже собрана.`);
    return null;
  }

  const harvestedItems = [];
  const summaryLines = [];
  const rolls = [];

  for (const idx of pendingIdx) {
    const row = rows[idx];
    // Монеты — через стандартный кошелёк или в сундук добычи
    if (!row.uuid && currencyForName(row.name)) {
      if (targetActor?.type === "character") {
        await lootCoins(monster, row);
        row.taken = true;
        summaryLines.push(`${row.name}: переведено в кошелёк ${targetActor.name}.`);
        continue;
      }
      const ev = await evalLootQuantity(row.quantity);
      if (ev.rolled) rolls.push(ev.rolled);
      row.taken = true;
      if (ev.count > 0) {
        summaryLines.push(`${row.name}: выпало ${ev.count}${ev.formula ? ` (${ev.formula})` : ""}.`);
        harvestedItems.push({
          data: {
            name: `${row.name} (${ev.count})`,
            type: "gear",
            img: "icons/commodities/currency/coins-assorted-mix-copper-silver-gold.webp",
            system: { category: "general", quantity: 1, weight: 0, cost: ev.count, description: `<p>Монеты с добычи (${esc(monster.name)}).</p>` }
          },
          quantity: 1
        });
      } else {
        summaryLines.push(`${row.name}: пусто (${ev.formula}).`);
      }
      continue;
    }

    const ev = await evalLootQuantity(row.quantity);
    if (ev.rolled) rolls.push(ev.rolled);
    row.taken = true;

    if (ev.count <= 0) {
      summaryLines.push(`${row.name}: не удалось срезать целым (выпало 0 из ${ev.formula || row.quantity}).`);
      continue;
    }

    let doc = row.uuid ? await fromUuid(row.uuid).catch(() => null) : null;
    if (!doc) {
      const pack = game.packs.get("vedmak.components");
      if (pack) {
        const hit = (await pack.getIndex()).find(e => normName(e.name) === normName(row.name));
        if (hit) doc = await pack.getDocument(hit._id);
      }
    }
    const itemData = doc ? doc.toObject() : {
      name: row.name,
      type: "component",
      img: "icons/commodities/biological/organ-heart-red.webp",
      system: { group: "monster", quantity: ev.count, weight: 0.5, cost: 20, description: `<p>Трофей с существа «${esc(monster.name)}».</p>` }
    };
    harvestedItems.push({ data: itemData, quantity: ev.count });
    summaryLines.push(`${row.name} ×${ev.count}${ev.formula ? ` (бросок ${ev.formula})` : ""}.`);
  }

  await monster.update({ "system.loot": rows });

  let container = targetActor;
  if (!container && harvestedItems.length && game.user.isGM) {
    const folder = game.folders.find(f => f.type === "Actor" && f.name === "Добыча")
      ?? await Folder.create({ name: "Добыча", type: "Actor", color: "#5c4a28" });
    container = await Actor.create({
      name: `Добыча: ${monster.name}`,
      type: "loot",
      img: monster.img || "icons/containers/bags/pack-leather-brown.webp",
      folder: folder.id,
      ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER }
    });
    const mTok = actorToken(monster);
    if (mTok && canvas?.scene) {
      await canvas.scene.createEmbeddedDocuments("Token", [{
        name: `Добыча: ${monster.name}`,
        actorId: container.id,
        actorLink: true,
        x: mTok.x,
        y: mTok.y,
        texture: { src: "icons/containers/bags/pack-leather-brown.webp" },
        disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL
      }]);
    }
  }

  if (container && harvestedItems.length) {
    await giveItems(container, harvestedItems);
  }

  return postCard({
    template: "systems/vedmak/templates/chat/alchemy.hbs",
    data: {
      title: `Разделка: ${monster.name}`,
      subtitle: container ? `Сложено в «${container.name}»` : "Трофеи осмотрены",
      lines: summaryLines,
      buttons: container ? [{ action: "openHarvestContainer", label: `Открыть «${container.name}»` }] : []
    },
    actor: monster,
    rolls,
    flags: { harvest: { containerUuid: container?.uuid ?? "" } }
  });
}

/** Сбросить отметку «взято» у всей добычи чудовища (ведущему). */
export async function resetAllMonsterLoot(monster) {
  if (!game.user.isGM || !monster) return;
  const rows = foundry.utils.deepClone(monster.system.toObject().loot ?? []);
  for (const r of rows) r.taken = false;
  await monster.update({ "system.loot": rows });
  ui.notifications.info(`Добыча «${monster.name}» восстановлена.`);
}

/* --------------------- Регистрация обработчиков чата и сокетов --------------------- */

let registered = false;
export function registerTacticsHandlers() {
  if (registered) return;
  registered = true;

  registerGMHandler("unlockMonsterLore", async ({ monsterUuid, kind }) => {
    if (!["common", "witcher"].includes(kind)) return;
    await writeUnlockedLoreGM(monsterUuid, kind);
  });

  for (const st of STATUS_MATCHERS) {
    registerChatAction(`monsterStatus:${st.id}`, async message => {
      if (!game.user.isGM) return ui.notifications.warn("Состояние способности накладывает ведущий.");
      const targets = [...game.user.targets].map(t => t.actor).filter(Boolean);
      if (!targets.length) return ui.notifications.info("Выделите цель (клавиша T по токену), чтобы наложить состояние.");
      for (const a of targets) await applyStatus(a, st.id);
      const label = STATUS_EFFECTS.find(s => s.id === st.id)?.name ?? st.id;
      ui.notifications.info(`Состояние «${label}» наложено на: ${targets.map(a => a.name).join(", ")}.`);
    });
  }

  registerChatAction("rollMonsterLoreCommon", async message => runLoreCheck(message, "common"));
  registerChatAction("rollMonsterLoreWitcher", async message => runLoreCheck(message, "witcher"));

  registerChatAction("openHarvestContainer", async message => {
    const uuid = message.flags?.vedmak?.harvest?.containerUuid;
    if (!uuid) return;
    const doc = await fromUuid(uuid);
    doc?.sheet?.render(true);
  });
}

async function runLoreCheck(message, kind) {
  const info = message.flags?.vedmak?.monsterLore;
  if (!info?.monsterUuid) return;
  const monster = resolveActor(info.monsterUuid);
  if (!monster) return ui.notifications.warn("Существо больше не найдено.");
  const learner = pickLearnerActor();
  if (!learner) return ui.notifications.warn("Выберите токен своего персонажа для проверки знаний.");

  const book = hasStorybook(learner);
  if (kind === "common") {
    if (book) {
      if (game.user.isGM) await writeUnlockedLoreGM(monster.uuid, "common");
      else await asGM("unlockMonsterLore", { monsterUuid: monster.uuid, kind: "common" });
      return postCard({
        template: "systems/vedmak/templates/chat/monster-tactic.hbs",
        data: {
          actorName: learner.name,
          actorImg: learner.img,
          title: `Народные поверья: ${monster.name}`,
          subtitle: `${learner.name} · «Книга сказок» (автоуспех)`,
          html: monster.system.commonKnowledge || "<p>Сведений нет.</p>",
          tags: ["Отмечено в листе существа"],
          buttons: []
        },
        actor: learner
      });
    }
    const dc = Number(info.commonDC) || 14;
    const res = await learner.rollSkill("education", { dc, subtitle: `Поверья о существе: ${monster.name}` });
    if (!res?.success) return;
    if (game.user.isGM) await writeUnlockedLoreGM(monster.uuid, "common");
    else await asGM("unlockMonsterLore", { monsterUuid: monster.uuid, kind: "common" });
    return postCard({
      template: "systems/vedmak/templates/chat/monster-tactic.hbs",
      data: {
        actorName: monster.name,
        actorImg: monster.img,
        title: `Народные поверья: ${monster.name}`,
        subtitle: `Открыл ${learner.name}`,
        html: monster.system.commonKnowledge || "<p>Сведений нет.</p>",
        tags: ["Добавлено в заметки существа"],
        buttons: []
      },
      actor: learner
    });
  }

  // Ведьмачьи знания: Подготовка ведьмака (если выше Монстрологии) или Монстрология; «Книга сказок» даёт +1
  const dc = Number(info.witcherDC) || 14;
  const extraParts = book ? [{ label: "Книга сказок", value: 1, always: true }] : [];
  const prof = learner.system.profession;
  const useDefining = prof?.system?.definingSkill?.name === "Подготовка ведьмака"
    && (prof.system.definingSkill.value + (learner.system.stats.int?.effective ?? 0)) >= (learner.system.skills?.monsterLore?.base ?? 0);

  const res = useDefining
    ? await learner.rollDefining({ dc, extraParts, subtitle: `Ведьмачьи знания: ${monster.name}` })
    : await learner.rollSkill("monsterLore", { dc, extraParts, subtitle: `Ведьмачьи знания: ${monster.name}` });
  if (!res?.success) return;

  if (game.user.isGM) await writeUnlockedLoreGM(monster.uuid, "witcher");
  else await asGM("unlockMonsterLore", { monsterUuid: monster.uuid, kind: "witcher" });
  return postCard({
    template: "systems/vedmak/templates/chat/monster-tactic.hbs",
    data: {
      actorName: monster.name,
      actorImg: monster.img,
      title: `Ведьмачьи знания: ${monster.name}`,
      subtitle: `Открыл ${learner.name}`,
      html: buildUnlockedLoreHtml(monster, "witcher"),
      tags: ["Уязвимости и тактика открыты"],
      buttons: []
    },
    actor: learner
  });
}
