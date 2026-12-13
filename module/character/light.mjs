// Источники света в снаряжении (факелы, фонари, свечи, лампы, лучины):
// зажигание в один клик с листа, обновление света на токене сцены, сохранение прежнего света,
// автоматическое догорание при сдвиге времени Календаря (updateWorldTime).

import { esc, normName, postCard } from "../util.mjs";
import { asGM, registerGMHandler, resolveActor, userOwnsAny } from "../core/sockets.mjs";
import { isAway } from "../config/containers.mjs";
import { playSound } from "../fx/sounds.mjs";

const LIGHT_NAME_RE = /факел|фонар|свеч|ламп|лучин/i;
const FEMININE_LIGHT_RE = /свеч|ламп|лучин/i;

/** Профили освещения (дистанции в метрах сцены, длительность в секундах). */
export const LIGHT_PROFILES = {
  bullseye: {
    label: "Фонарь «бычий глаз»",
    bright: 6, dim: 12, angle: 60, durationSec: 4 * 3600, consumable: false,
    color: "#ffbe6b", alpha: 0.45,
    animation: { type: "torch", speed: 3, intensity: 2 }
  },
  lantern: {
    label: "Фонарь",
    bright: 6, dim: 12, angle: 360, durationSec: 4 * 3600, consumable: false,
    color: "#ffc270", alpha: 0.45,
    animation: { type: "torch", speed: 3, intensity: 2 }
  },
  candle: {
    label: "Свеча",
    bright: 1, dim: 3, angle: 360, durationSec: 2 * 3600, consumable: true,
    color: "#ffaa44", alpha: 0.4,
    animation: { type: "torch", speed: 4, intensity: 3 }
  },
  splinter: {
    label: "Лучина",
    bright: 2, dim: 4, angle: 360, durationSec: 1800, consumable: true,
    color: "#ff9933", alpha: 0.4,
    animation: { type: "torch", speed: 5, intensity: 4 }
  },
  torch: {
    label: "Факел",
    bright: 4, dim: 8, angle: 360, durationSec: 3600, consumable: true,
    color: "#ff9d3b", alpha: 0.48,
    animation: { type: "torch", speed: 5, intensity: 4 }
  }
};

/** Является ли предмет снаряжения источником света (факел, фонарь, свеча, лампа, лучина). */
export function isLightSource(item) {
  if (!item) return false;
  if (typeof item === "string") return LIGHT_NAME_RE.test(normName(item));
  if (item.type && item.type !== "gear") return false;
  return LIGHT_NAME_RE.test(normName(item.name));
}

/** Параметры света и времени горения для предмета по его названию. */
export function lightProfileFor(item) {
  const n = normName(typeof item === "string" ? item : item?.name);
  if (/фонар/i.test(n) && /бычий\s+глаз|потайн/i.test(n)) return LIGHT_PROFILES.bullseye;
  if (/фонар|ламп/i.test(n)) return LIGHT_PROFILES.lantern;
  if (/свеч/i.test(n)) return LIGHT_PROFILES.candle;
  if (/лучин/i.test(n)) return LIGHT_PROFILES.splinter;
  return LIGHT_PROFILES.torch;
}

/** Оставшееся время горения одной короткой строкой («58 мин.», «3 ч 20 мин.»). */
export function lightRemainingLabel(until, now = globalThis.game?.time?.worldTime ?? 0) {
  if (!Number.isFinite(until)) return "";
  const sec = Math.max(0, Math.round(until - now));
  if (sec <= 0) return "догорел";
  if (sec < 60) return "< 1 мин.";
  const mins = Math.ceil(sec / 60);
  if (mins < 60) return `${mins} мин.`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hrs} ч ${rem} мин.` : `${hrs} ч`;
}

/** Собрать активные источники света актора. */
export function activeLightSources(actor) {
  if (!actor?.items) return [];
  const now = globalThis.game?.time?.worldTime ?? 0;
  const out = [];
  for (const item of actor.items) {
    if (item.type !== "gear") continue;
    if (isAway(item, actor) || !!item.system?.inside || (item.system?.quantity ?? 1) <= 0) continue;
    const lit = item.getFlag?.("vedmak", "lit") ?? item.flags?.vedmak?.lit;
    if (!lit) continue;
    const remainingSec = Number.isFinite(lit.until) ? Math.max(0, lit.until - now) : 0;
    out.push({
      id: item.id,
      item,
      name: item.name,
      lit,
      until: lit.until ?? 0,
      remainingSec,
      remainingLabel: lightRemainingLabel(lit.until, now)
    });
  }
  return out;
}

/** Найти токены актора на активной сцене (или на всех сценах при автодогорании у ведущего). */
function actorTokenDocs(actor, { allScenes = false } = {}) {
  if (!actor) return [];
  if (actor.token) return actor.token.parent ? [actor.token] : [];
  if (!allScenes) {
    const scene = canvas?.scene;
    if (!scene) return [];
    return scene.tokens.filter(t => t.actorId === actor.id && t.actorLink);
  }
  const out = [];
  for (const scene of game.scenes ?? []) {
    for (const t of scene.tokens ?? []) {
      if (t.actorId === actor.id && t.actorLink) out.push(t);
    }
  }
  return out;
}

/** Применить настройки света к токену (если игроку не хватает прав на сцену — через ведущего). */
async function applyTokenLight(tokenDoc, lightData) {
  if (!tokenDoc?.parent || !lightData) return;
  if (game.user?.isGM || tokenDoc.canUserModify?.(game.user, "update")) {
    try {
      await tokenDoc.update({ light: lightData });
      return;
    } catch (err) {
      console.warn("vedmak | обновление света токена через ведущего", err);
    }
  }
  await asGM("updateTokenLight", { sceneId: tokenDoc.parent.id, tokenId: tokenDoc.id, light: lightData });
}

function lightPatchFromProfile(profile) {
  return {
    bright: profile.bright,
    dim: profile.dim,
    angle: profile.angle ?? 360,
    color: profile.color,
    alpha: profile.alpha,
    animation: { ...(profile.animation ?? { type: "torch", speed: 4, intensity: 3 }) }
  };
}

function pickBrightestLight(sources) {
  if (!sources?.length) return null;
  return sources.reduce((best, cur) => {
    const pb = lightProfileFor(best.item), pc = lightProfileFor(cur.item);
    return (pc.dim + pc.bright) > (pb.dim + pb.bright) ? cur : best;
  });
}

async function recomputeTokenLight(actor, { excludeItemId = null, prevLight = null, allScenes = false } = {}) {
  const others = activeLightSources(actor).filter(x => x.id !== excludeItemId);
  const tokens = actorTokenDocs(actor, { allScenes });
  if (!tokens.length) return;
  if (others.length) {
    const brightest = pickBrightestLight(others);
    const patch = lightPatchFromProfile(lightProfileFor(brightest.item));
    await Promise.all(tokens.map(t => applyTokenLight(t, patch)));
  } else {
    const restore = prevLight && typeof prevLight === "object"
      ? foundry.utils.deepClone(prevLight)
      : { bright: 0, dim: 0, angle: 360, color: null, alpha: 0.5, animation: { type: null, speed: 5, intensity: 5 } };
    await Promise.all(tokens.map(t => applyTokenLight(t, restore)));
  }
}

/** Потушить источник света, очистив флаг и восстановив прежний свет токена (или другой горящий источник). */
export async function extinguishLightSource(actor, item, { burnedOut = false, allScenes = false } = {}) {
  if (!actor || !item) return null;
  const lit = item.getFlag?.("vedmak", "lit") ?? item.flags?.vedmak?.lit;
  if (!lit) return null;

  await item.unsetFlag("vedmak", "lit");
  syncActorLit(actor);
  if (!burnedOut || actor.isOwner || game.user?.isGM) playSound("torch-off");

  const profile = lightProfileFor(item);
  let remainingQty = null;
  if (burnedOut && profile.consumable) {
    const curQty = Number(item.system?.quantity ?? 1);
    if (curQty > 0) {
      remainingQty = Math.max(0, curQty - 1);
      await item.update({ "system.quantity": remainingQty });
    }
  }

  await recomputeTokenLight(actor, { excludeItemId: item.id, prevLight: lit.prevLight, allScenes });

  if (burnedOut) {
    const fem = FEMININE_LIGHT_RE.test(normName(item.name));
    const verb = fem ? "догорела и погасла" : "догорел и погас";
    const qtyNote = remainingQty === null ? "" : (remainingQty > 0 ? ` (осталось: ${remainingQty})` : " (закончились)");
    await postCard(
      actor,
      `${item.name}`,
      `<p>${esc(item.name)} ${verb}${qtyNote}.</p>`,
      { subtitle: `${actor.name} · Источник света`, icon: "fa-solid fa-fire-flame-curved" }
    );
  }
  return { lit: false, burnedOut, item };
}

/** Зажечь или потушить источник света (факел, фонарь, свечу и т. д.) у актора. */
export async function toggleLightSource(actor, item) {
  if (!actor || !item || !isLightSource(item)) return null;
  if (!actor.isOwner) {
    ui.notifications?.warn?.("Управлять источником света может только владелец или ведущий.");
    return null;
  }
  const existing = item.getFlag?.("vedmak", "lit") ?? item.flags?.vedmak?.lit;
  if (existing) {
    const res = await extinguishLightSource(actor, item, { burnedOut: false, allScenes: !actor.token });
    ui.notifications?.info?.(`${actor.name}: «${item.name}» погашен.`);
    return res;
  }
  if (isAway(item, actor) || !!item.system?.inside) {
    ui.notifications?.warn?.(`${actor.name}: «${item.name}» убран в обоз или контейнер — достаньте, чтобы зажечь.`);
    return null;
  }
  if ((item.system?.quantity ?? 1) <= 0) {
    ui.notifications?.warn?.(`${actor.name}: «${item.name}» закончились.`);
    return null;
  }

  const profile = lightProfileFor(item);
  const tokens = actorTokenDocs(actor, { allScenes: false });
  // Если уже горит другой источник, наследуем его исходный prevLight — чтобы после гашения всех вернуться к базе
  const otherLit = activeLightSources(actor)[0]?.lit ?? null;
  const rawPrev = otherLit?.prevLight
    ?? tokens[0]?.light?.toObject?.()
    ?? actor.prototypeToken?.light?.toObject?.()
    ?? { bright: 0, dim: 0, angle: 360, color: null, alpha: 0.5, animation: { type: null, speed: 5, intensity: 5 } };
  const prevLight = foundry.utils.deepClone(rawPrev);

  const now = globalThis.game?.time?.worldTime ?? 0;
  const until = now + profile.durationSec;

  await item.setFlag("vedmak", "lit", {
    until,
    startedAt: now,
    durationSec: profile.durationSec,
    bright: profile.bright,
    dim: profile.dim,
    prevLight
  });
  syncActorLit(actor);

  if (tokens.length) {
    const brightest = pickBrightestLight(activeLightSources(actor));
    const patch = lightPatchFromProfile(brightest ? lightProfileFor(brightest.item) : profile);
    await Promise.all(tokens.map(t => applyTokenLight(t, patch)));
  }

  const rem = lightRemainingLabel(until, now);
  playSound("torch-on");
  ui.notifications?.info?.(`${actor.name} зажигает «${item.name}» (${profile.bright}/${profile.dim} м, ${rem}).`);
  return { lit: true, item, until, profile };
}

/** Реестр UUID акторов с активными горящими источниками света для O(1) проверки на updateWorldTime. */
const litActors = new Set();
let litHydrated = false;

function syncActorLit(actor) {
  if (!actor?.uuid) return;
  if (activeLightSources(actor).length) litActors.add(actor.uuid);
  else litActors.delete(actor.uuid);
}

/** Однократно проиндексировать акторов мира и несвязанные токены с горящими источниками. */
function hydrateLitActors() {
  litActors.clear();
  for (const a of game.actors ?? []) syncActorLit(a);
  for (const s of game.scenes ?? []) {
    for (const t of s.tokens ?? []) {
      if (!t.actorLink && t.actor) syncActorLit(t.actor);
    }
  }
  litHydrated = true;
}

const extinguishingKeys = new Set();
let hooksRegistered = false;

/** Зарегистрировать сокет-обработчик света и хук updateWorldTime для автодогорания (ведущий). */
export function registerLightHooks() {
  if (hooksRegistered) return;
  hooksRegistered = true;

  registerGMHandler("updateTokenLight", async ({ sceneId, tokenId, light }, userId) => {
    const scene = game.scenes.get(sceneId);
    const token = scene?.tokens?.get(tokenId);
    if (!token || !light || typeof light !== "object") return;
    const actor = token.actor ?? resolveActor(token.uuid);
    if (!userOwnsAny(userId, actor)) return;
    const safe = {
      bright: Number.isFinite(Number(light.bright)) ? Math.max(0, Math.min(100, Number(light.bright))) : 0,
      dim: Number.isFinite(Number(light.dim)) ? Math.max(0, Math.min(200, Number(light.dim))) : 0,
      angle: Number.isFinite(Number(light.angle)) ? Math.max(0, Math.min(360, Number(light.angle))) : 360,
      color: typeof light.color === "string" || light.color === null ? light.color : null,
      alpha: Number.isFinite(Number(light.alpha)) ? Math.max(0, Math.min(1, Number(light.alpha))) : 0.5,
      animation: light.animation && typeof light.animation === "object"
        ? {
            type: typeof light.animation.type === "string" || light.animation.type === null ? light.animation.type : null,
            speed: Number.isFinite(Number(light.animation.speed)) ? Math.max(0, Math.min(10, Number(light.animation.speed))) : 5,
            intensity: Number.isFinite(Number(light.animation.intensity)) ? Math.max(0, Math.min(10, Number(light.animation.intensity))) : 5
          }
        : undefined
    };
    await token.update({ light: safe });
  });

  if (game?.ready) hydrateLitActors();
  else Hooks.once("ready", hydrateLitActors);

  Hooks.on("createItem", item => {
    if (!litHydrated || item?.type !== "gear") return;
    if (item.parent?.documentName === "Actor") syncActorLit(item.parent);
  });

  Hooks.on("deleteItem", item => {
    if (!litHydrated || item?.type !== "gear") return;
    if (item.parent?.documentName === "Actor") syncActorLit(item.parent);
  });

  Hooks.on("createActor", actor => {
    if (litHydrated) syncActorLit(actor);
  });

  Hooks.on("deleteActor", actor => {
    if (actor?.uuid) litActors.delete(actor.uuid);
  });

  Hooks.on("createToken", tokenDoc => {
    if (litHydrated && !tokenDoc?.actorLink && tokenDoc?.actor) syncActorLit(tokenDoc.actor);
  });

  Hooks.on("deleteToken", tokenDoc => {
    if (!tokenDoc?.actorLink && tokenDoc?.actor?.uuid) litActors.delete(tokenDoc.actor.uuid);
  });

  Hooks.on("preDeleteItem", (item, _options, userId) => {
    if (userId !== game.user?.id) return;
    const actor = item?.parent;
    if (!actor || actor.documentName !== "Actor" || item.type !== "gear") return;
    const lit = item.getFlag?.("vedmak", "lit") ?? item.flags?.vedmak?.lit;
    if (!lit) return;
    recomputeTokenLight(actor, { excludeItemId: item.id, prevLight: lit.prevLight, allScenes: !actor.token })
      .catch(err => console.error("vedmak | очистка света при удалении предмета", err));
  });

  Hooks.on("updateItem", (item, _changes, _options, userId) => {
    const actor = item?.parent;
    if (!actor || actor.documentName !== "Actor" || item.type !== "gear") return;
    if (litHydrated) syncActorLit(actor);
    if (userId !== game.user?.id) return;
    const lit = item.getFlag?.("vedmak", "lit") ?? item.flags?.vedmak?.lit;
    if (!lit) return;
    if (isAway(item, actor) || !!item.system?.inside || (item.system?.quantity ?? 1) <= 0) {
      extinguishLightSource(actor, item, { burnedOut: false, allScenes: !actor.token })
        .catch(err => console.error("vedmak | тушение света при обновлении предмета", err));
    }
  });

  Hooks.on("updateWorldTime", worldTime => {
    if (!game.users.activeGM?.isSelf) return;
    if (!litHydrated) hydrateLitActors();
    if (!litActors.size) return;
    const check = async () => {
      for (const uuid of [...litActors]) {
        const actor = fromUuidSync(uuid) ?? await fromUuid(uuid).catch(() => null);
        if (!actor) { litActors.delete(uuid); continue; }
        const sources = activeLightSources(actor);
        if (!sources.length) { litActors.delete(uuid); continue; }
        for (const entry of sources) {
          if (!Number.isFinite(entry.until) || worldTime < entry.until) continue;
          const key = `${actor.uuid}:${entry.id}`;
          if (extinguishingKeys.has(key)) continue;
          extinguishingKeys.add(key);
          try {
            await extinguishLightSource(actor, entry.item, { burnedOut: true, allScenes: true });
          } catch (err) {
            console.error("vedmak | догорание источника света", err);
          } finally {
            extinguishingKeys.delete(key);
          }
        }
      }
    };
    check().catch(err => console.error("vedmak | updateWorldTime light", err));
  });
}
