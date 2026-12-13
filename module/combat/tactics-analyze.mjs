// Синхронный тактический анализ чудовища и разбор способностей (вынесено из combat/tactics.mjs ради code-splitting).

import { SKILLS } from "../config/skills.mjs";
import { MONSTER_CLASSES } from "../data/actor/monster.mjs";
import { RESIST_KEYS } from "../config/combat.mjs";
import { STATUS_EFFECTS } from "./statuses.mjs";
import { traitSummary } from "./monster-traits.mjs";
import { actorToken, tokenDistance } from "./common.mjs";
import { sameOrVisibleLevel, tokenLevelId } from "../core/levels.mjs";

export const SUSCEPT_SHORT = {
  silver: "серебро", meteorite: "метеорит", fire: "огонь", dimeritium: "двимерит",
  specterOil: "масло от призраков", necrophageOil: "масло от трупоедов", vampireOil: "масло от вампиров",
  cursedOil: "масло от проклятых", beastOil: "масло от зверей", hybridOil: "масло от гибридов",
  insectoidOil: "масло от инсектоидов", ogroidOil: "масло от огров", relictOil: "масло от реликтов",
  draconidOil: "масло от драконидов", elementaOil: "масло от духов стихий", hangedMansVenom: "яд повешенного",
  moondust: "лунная пыль", yrden: "Ирден", igni: "Игни", aard: "Аард", axii: "Аксий",
  northernWind: "Северный ветер", samum: "Самум", dancingStar: "Танцующая звезда", devilsPuffball: "Чёртов гриб"
};

export const STATUS_MATCHERS = [
  { id: "poisoned",    re: /отравлен|(?:^|[^а-яё])яд(?=$|[^а-яё])|ядовит/i },
  { id: "bleeding",    re: /кровотечен/i },
  { id: "burning",     re: /горен|поджиг|воспламен/i },
  { id: "prone",       re: /сби[тв]\s+с\s+ног|опрокид|падает\s+наземь/i },
  { id: "staggered",   re: /ошеломлен|оглуш|шатает/i },
  { id: "frightened",  re: /(?:^|[^а-яё])страх|пуга|ужас/i },
  { id: "blind",       re: /ослепл|слепнет|слепот/i },
  { id: "nauseated",   re: /тошнот/i },
  { id: "frozen",      re: /замороз|обморож/i },
  { id: "disoriented", re: /дезориентац/i },
  { id: "grappled",    re: /захват|схватить|удержива/i }
];

const SKILL_MATCHERS = Object.entries(SKILLS)
  .map(([key, cfg]) => ({ key, label: cfg.label.split("/")[0].trim() }))
  .sort((a, b) => b.label.length - a.label.length);

export function stripTags(html) {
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
    const myDisp = myTok?.document?.disposition ?? myTok?.disposition;
    if (myTok && t.document.disposition === myDisp && myDisp !== 0) continue;
    if (myTok && !sameOrVisibleLevel(myTok, t, scene)) continue;

    const hpPct = Math.round((hp / hpMax) * 100);
    const rawDist = myTok ? tokenDistance(myTok, t) : null;
    const dist = rawDist !== null ? Math.round(rawDist * 10) / 10 : null;
    const torsoSp = a.system?.derived?.armor?.torso?.sp ?? 0;
    const vigor = a.system?.derived?.vigor ?? 0;

    let score = 10;
    if (myTok && tokenLevelId(myTok) && tokenLevelId(t) && tokenLevelId(myTok) !== tokenLevelId(t)) score -= 6;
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
  const fastWeapons = (actor.itemTypes?.weapon ?? []).filter(w => (actor.type === "monster" || w.system.equipped) && (w.system.attackSpeed ?? 1) > 1);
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
