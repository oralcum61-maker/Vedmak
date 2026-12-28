// Живой обмен «Игрок ↔ Игрок» (Player Trade UI, PLAN 4.368):
// Многоклиентское окно обмена предметами и валютами через сокет ведущего (`playerTradeOp` / `playerTradeSync`).
// Безопасность:
//  - Все изменения сессии и финальный перевод вещей/монет проходят через activeGM внутри последовательной очереди;
//  - Любое изменение состава вещей или монет сбрасывает готовность ОБЕИХ сторон (`aReady = false, bReady = false`);
//  - Перед фиксацией перепроверяются владение, наличие точных количеств и остатки монет (защита от дюпа и минуса);
//  - С переносимых вещей снимаются `equipped`, `stored`, `inside` и активность трофея.

import { SYSTEM_ID, compareRu, esc, fmtNum, normName, partyActors, refuse } from "../util.mjs";
import { CURRENCY_KEYS, currencies, toCrowns } from "../config/money.mjs";
import { isAway, isContainer, containerOf, containerContents } from "../config/containers.mjs";
import { asGM, broadcast, registerGMHandler, registerBroadcast, resolveActor, userOwnsAny, notifyUser } from "../core/sockets.mjs";
import { postCard } from "../core/cards.mjs";
import { playSound } from "../fx/sounds.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const NON_TRANSFERABLE_TYPES = new Set(["race", "profession", "spell", "technique", "critWound"]);
const STACKABLE_TYPES = new Set(["gear", "component", "alchemical", "enhancement"]);

const TRADE_STATE = (globalThis.__vedmakTradeState ??= {
  sessions: new Map(),
  clientSession: null,
  clientSessions: new Map(),
  openApps: new Map(),
  autoOpened: new Set(),
  registered: false
});
TRADE_STATE.clientSessions ??= new Map();
TRADE_STATE.openApps ??= new Map();

function emptyCoins() {
  const out = {};
  for (const k of CURRENCY_KEYS) out[k] = 0;
  return out;
}

function hasQty(item) {
  return Number.isFinite(Number(item?.system?.quantity));
}

function qtyOf(item) {
  return hasQty(item) ? Math.max(0, Math.floor(Number(item.system.quantity))) : 1;
}

function isTradeActor(actor) {
  if (!actor || actor.documentName !== "Actor") return false;
  if (actor.type === "character") return true;
  if (actor.type === "monster" && actor.system?.isHumanoid) return true;
  return false;
}

/** Можно ли передать предмет при обмене между персонажами. */
export function isTransferableItem(item, actor = item?.parent) {
  if (!item || !actor || item.parent !== actor) return false;
  if (NON_TRANSFERABLE_TYPES.has(item.type)) return false;
  if (item.system?.applied || item.system?.tattoo?.applied) return false;
  if (qtyOf(item) <= 0) return false;
  if (isAway(item, actor)) return false;
  if (isContainer(item) && containerContents(item, actor).items.length > 0) return false;
  return true;
}

function canStackMerge(item) {
  if (!STACKABLE_TYPES.has(item.type)) return false;
  if (isContainer(item)) return false;
  const fl = item.flags?.[SYSTEM_ID];
  if (fl?.trophy || fl?.tomeUuid || fl?.tomePageFrag || fl?.bankCheck || fl?.tattoo?.applied || fl?.mutagen?.applied) return false;
  return true;
}

function canUserTradeWith(user, actor) {
  if (!user || !actor) return false;
  if (user.isGM) return true;
  if (actor.testUserPermission?.(user, "OWNER")) return true;
  if (actor.testUserPermission?.(user, "LIMITED")) return true;
  if (actor.type === "character" && actor.hasPlayerOwner) return true;
  return false;
}

function sessionHasAnyOffer(session) {
  if (!session) return false;
  if ((session.aOffers?.length ?? 0) > 0 || (session.bOffers?.length ?? 0) > 0) return true;
  for (const k of CURRENCY_KEYS) {
    if ((Number(session.aCoins?.[k]) || 0) > 0 || (Number(session.bCoins?.[k]) || 0) > 0) return true;
  }
  return false;
}

function cloneSession(s) {
  return s ? foundry.utils.deepClone(s) : null;
}

function emitTradeSync(session, { isNew = false, notice = "", initiatorUserId = "", sound = "" } = {}) {
  const payload = {
    session: cloneSession(session),
    isNew: Boolean(isNew),
    notice: String(notice ?? ""),
    initiatorUserId: String(initiatorUserId ?? ""),
    sound: String(sound ?? ""),
    senderId: game.user?.id ?? ""
  };
  // Обновляем локальный клиент ведущего и рассылаем адресно участникам сделки и ведущим
  handleTradeSync(payload, game.user?.id);
  const actorA = resolveActor(session?.aUuid);
  const actorB = resolveActor(session?.bUuid);
  const recipients = (game.users ?? [])
    .filter(u => u.active && !u.isSelf && (
      u.isGM
      || actorA?.testUserPermission?.(u, "OWNER")
      || actorB?.testUserPermission?.(u, "OWNER")
    ))
    .map(u => u.id);
  broadcast("playerTradeSync", payload, { recipients });
}

/** Атомарная проверка и проведение обмена на activeGM (вызывается внутри последовательной очереди). */
async function commitTradeSession(session, userId) {
  if (!session || session.status !== "open") {
    return { ok: false, error: "Сессия обмена уже закрыта." };
  }
  const actorA = resolveActor(session.aUuid);
  const actorB = resolveActor(session.bUuid);
  if (!actorA || !actorB || actorA.uuid === actorB.uuid) {
    return { ok: false, error: "Участники обмена недоступны или совпадают." };
  }
  if (!sessionHasAnyOffer(session)) {
    return { ok: false, error: "Нельзя провести пустой обмен — добавьте предмет или монеты хотя бы с одной стороны." };
  }

  const validateSide = (actor, offers, coins) => {
    const seen = new Set();
    const validatedItems = [];
    for (const raw of offers ?? []) {
      const id = String(raw?.itemId ?? "");
      const qty = Math.floor(Number(raw?.qty) || 0);
      if (!id || seen.has(id) || qty < 1) {
        return { ok: false, error: `Некорректная позиция обмена у «${actor.name}».` };
      }
      seen.add(id);
      const item = actor.items.get(id);
      if (!item || !isTransferableItem(item, actor)) {
        return { ok: false, error: `Предмет у «${actor.name}» больше недоступен для передачи.` };
      }
      const have = qtyOf(item);
      const maxQty = hasQty(item) ? have : 1;
      if (qty > maxQty) {
        return { ok: false, error: `У «${actor.name}» недостаточно «${item.name}» (есть ${maxQty}, предложено ${qty}).` };
      }
      validatedItems.push({ item, qty, have, stackable: canStackMerge(item), hasQty: hasQty(item) });
    }

    const validatedCoins = emptyCoins();
    for (const k of CURRENCY_KEYS) {
      const amt = Math.floor(Number(coins?.[k]) || 0);
      if (amt < 0) return { ok: false, error: `Отрицательная сумма монет у «${actor.name}».` };
      const have = Math.max(0, Math.floor(Number(actor.system?.money?.[k]) || 0));
      if (amt > have) {
        return { ok: false, error: `У «${actor.name}» не хватает монет (${k}: есть ${have}, предложено ${amt}).` };
      }
      validatedCoins[k] = amt;
    }
    return { ok: true, items: validatedItems, coins: validatedCoins };
  };

  const valA = validateSide(actorA, session.aOffers, session.aCoins);
  if (!valA.ok) {
    session.aReady = false;
    session.bReady = false;
    emitTradeSync(session, { notice: valA.error });
    notifyUser(userId, valA.error, "warn");
    return valA;
  }
  const valB = validateSide(actorB, session.bOffers, session.bCoins);
  if (!valB.ok) {
    session.aReady = false;
    session.bReady = false;
    emitTradeSync(session, { notice: valB.error });
    notifyUser(userId, valB.error, "warn");
    return valB;
  }

  // Снимаем копии предметов ДО любых мутаций обоих актёров (включая исходный объект для отката)
  const snapshotSide = list => list.map(entry => {
    const origData = entry.item.toObject();
    const data = foundry.utils.deepClone(origData);
    delete data._id;
    if (entry.hasQty) data.system.quantity = entry.qty;
    if ("equipped" in data.system) data.system.equipped = false;
    if ("stored" in data.system) data.system.stored = false;
    if ("inside" in data.system) data.system.inside = "";
    if (data.flags?.[SYSTEM_ID]?.trophy?.active) {
      data.flags[SYSTEM_ID].trophy.active = false;
    }
    return {
      sourceId: entry.item.id,
      name: entry.item.name,
      type: entry.item.type,
      qty: entry.qty,
      have: entry.have,
      hasQty: entry.hasQty,
      stackable: entry.stackable,
      data,
      origData
    };
  });

  const snapA = snapshotSide(valA.items);
  const snapB = snapshotSide(valB.items);

  const hasNonZeroCoins = coins => CURRENCY_KEYS.some(k => (Number(coins?.[k]) || 0) > 0);

  const verifyActorCoins = (actor, coins) => {
    for (const k of CURRENCY_KEYS) {
      const need = Math.floor(Number(coins?.[k]) || 0);
      if (need <= 0) continue;
      const have = Math.max(0, Math.floor(Number(actor.system?.money?.[k]) || 0));
      if (have < need) {
        return { ok: false, error: `У «${actor.name}» не хватает монет (${k}: есть ${have}, предложено ${need}).` };
      }
    }
    return { ok: true };
  };

  const verifyActorItems = (actor, snaps) => {
    for (const s of snaps) {
      const item = actor.items.get(s.sourceId);
      if (!item || !isTransferableItem(item, actor)) {
        return { ok: false, error: `Предмет «${s.name}» у «${actor.name}» больше недоступен для передачи.` };
      }
      const have = qtyOf(item);
      const maxQty = hasQty(item) ? have : 1;
      if (s.qty > maxQty) {
        return { ok: false, error: `У «${actor.name}» недостаточно «${s.name}» (есть ${maxQty}, предложено ${s.qty}).` };
      }
      s.have = have;
    }
    return { ok: true };
  };

  const adjustCoins = async (actor, coins, sign) => {
    if (!hasNonZeroCoins(coins)) return false;
    const upd = {};
    for (const k of CURRENCY_KEYS) {
      const delta = Math.floor(Number(coins?.[k]) || 0);
      if (delta <= 0) continue;
      const cur = Math.max(0, Math.floor(Number(actor.system?.money?.[k]) || 0));
      const next = cur + sign * delta;
      if (sign < 0 && next < 0) {
        throw new Error(`У «${actor.name}» недостаточно монет (${k}).`);
      }
      upd[`system.money.${k}`] = Math.max(0, next);
    }
    if (!Object.keys(upd).length) return false;
    await actor.update(upd);
    return true;
  };

  const deductSide = async (actor, snaps) => {
    const toDelete = [];
    const toUpdate = [];
    const log = [];
    for (const s of snaps) {
      if (!s.hasQty || s.qty >= s.have) {
        toDelete.push(s.sourceId);
        log.push({ kind: "deleted", snap: s });
      } else {
        toUpdate.push({ _id: s.sourceId, "system.quantity": s.have - s.qty });
        log.push({ kind: "decremented", snap: s });
      }
    }
    const applied = [];
    try {
      if (toUpdate.length) {
        await actor.updateEmbeddedDocuments("Item", toUpdate);
        for (const entry of log) if (entry.kind === "decremented") applied.push(entry);
      }
      if (toDelete.length) {
        await actor.deleteEmbeddedDocuments("Item", toDelete);
        for (const entry of log) if (entry.kind === "deleted") applied.push(entry);
      }
      return applied;
    } catch (err) {
      await restoreDeducted(actor, applied).catch(() => {});
      throw err;
    }
  };

  const restoreDeducted = async (actor, applied) => {
    if (!applied?.length) return;
    const toUpdate = [];
    const toCreate = [];
    for (const entry of applied) {
      const s = entry.snap;
      if (entry.kind === "decremented") {
        const cur = actor.items.get(s.sourceId);
        if (cur) {
          toUpdate.push({ _id: s.sourceId, "system.quantity": qtyOf(cur) + s.qty });
        } else {
          const copy = foundry.utils.deepClone(s.origData);
          delete copy._id;
          if (s.hasQty) copy.system.quantity = s.qty;
          toCreate.push(copy);
        }
      } else {
        const copy = foundry.utils.deepClone(s.origData);
        delete copy._id;
        toCreate.push(copy);
      }
    }
    if (toUpdate.length) await actor.updateEmbeddedDocuments("Item", toUpdate);
    if (toCreate.length) await actor.createEmbeddedDocuments("Item", toCreate);
  };

  const grantSide = async (toActor, snaps) => {
    const toCreate = [];
    const toUpdate = [];
    const mergedAdds = new Map();
    const addedQty = new Map();
    for (const s of snaps) {
      let merged = false;
      if (s.stackable) {
        const same = toActor.items.find(i =>
          i.type === s.type
          && i.name === s.name
          && !i.system?.applied
          && !i.system?.inside
          && !i.system?.stored
          && canStackMerge(i)
        );
        if (same) {
          mergedAdds.set(same.id, (mergedAdds.get(same.id) ?? qtyOf(same)) + s.qty);
          addedQty.set(same.id, (addedQty.get(same.id) ?? 0) + s.qty);
          merged = true;
        }
      }
      if (!merged) toCreate.push(s.data);
    }
    for (const [_id, quantity] of mergedAdds.entries()) {
      toUpdate.push({ _id, "system.quantity": quantity });
    }
    const granted = { createdIds: [], addedQty };
    if (toUpdate.length) await toActor.updateEmbeddedDocuments("Item", toUpdate);
    try {
      if (toCreate.length) {
        const created = await toActor.createEmbeddedDocuments("Item", toCreate);
        granted.createdIds = (created ?? []).map(i => i.id).filter(Boolean);
      }
    } catch (err) {
      if (toUpdate.length) await undoGranted(toActor, { createdIds: [], addedQty }).catch(() => {});
      throw err;
    }
    return granted;
  };

  const undoGranted = async (toActor, granted) => {
    if (!granted) return;
    if (granted.createdIds?.length) {
      const ids = granted.createdIds.filter(id => toActor.items.has(id));
      if (ids.length) await toActor.deleteEmbeddedDocuments("Item", ids);
    }
    if (granted.addedQty?.size) {
      const toUpdate = [];
      for (const [id, delta] of granted.addedQty.entries()) {
        const cur = toActor.items.get(id);
        if (cur) toUpdate.push({ _id: id, "system.quantity": Math.max(0, qtyOf(cur) - delta) });
      }
      if (toUpdate.length) await toActor.updateEmbeddedDocuments("Item", toUpdate);
    }
  };

  // Транзакционный обмен: сначала списываем монеты и предметы с ОБЕИХ сторон (с перепроверкой перед каждым шагом),
  // и только потом зачисляем; при любом сбое выполняем полный откат уже применённых шагов.
  let coinsDeductedA = false;
  let coinsDeductedB = false;
  let itemsDeductedA = null;
  let itemsDeductedB = null;
  let itemsGrantedB = null;
  let itemsGrantedA = null;
  let coinsCreditedA = false;
  let coinsCreditedB = false;

  try {
    // 1. Повторная проверка кошельков и списание монет с обеих сторон ДО любого начисления
    const chkCoinsA = verifyActorCoins(actorA, valA.coins);
    if (!chkCoinsA.ok) throw new Error(chkCoinsA.error);
    const chkCoinsB = verifyActorCoins(actorB, valB.coins);
    if (!chkCoinsB.ok) throw new Error(chkCoinsB.error);

    coinsDeductedA = await adjustCoins(actorA, valA.coins, -1);

    const chkCoinsB2 = verifyActorCoins(actorB, valB.coins);
    if (!chkCoinsB2.ok) throw new Error(chkCoinsB2.error);
    coinsDeductedB = await adjustCoins(actorB, valB.coins, -1);

    // 2. Повторная проверка предметов и списание с обеих сторон ДО любого начисления
    const chkItemsA = verifyActorItems(actorA, snapA);
    if (!chkItemsA.ok) throw new Error(chkItemsA.error);
    itemsDeductedA = await deductSide(actorA, snapA);

    const chkItemsB = verifyActorItems(actorB, snapB);
    if (!chkItemsB.ok) throw new Error(chkItemsB.error);
    itemsDeductedB = await deductSide(actorB, snapB);

    // 3. Начисление предметов и монет обеим сторонам
    itemsGrantedB = await grantSide(actorB, snapA);
    itemsGrantedA = await grantSide(actorA, snapB);
    coinsCreditedA = await adjustCoins(actorA, valB.coins, +1);
    coinsCreditedB = await adjustCoins(actorB, valA.coins, +1);
  } catch (err) {
    console.error("vedmak | сбой при проведении обмена, выполняется откат", err);
    if (coinsCreditedB) await adjustCoins(actorB, valA.coins, -1).catch(() => {});
    if (coinsCreditedA) await adjustCoins(actorA, valB.coins, -1).catch(() => {});
    if (itemsGrantedA) await undoGranted(actorA, itemsGrantedA).catch(() => {});
    if (itemsGrantedB) await undoGranted(actorB, itemsGrantedB).catch(() => {});
    if (itemsDeductedB) await restoreDeducted(actorB, itemsDeductedB).catch(() => {});
    if (itemsDeductedA) await restoreDeducted(actorA, itemsDeductedA).catch(() => {});
    if (coinsDeductedB) await adjustCoins(actorB, valB.coins, +1).catch(() => {});
    if (coinsDeductedA) await adjustCoins(actorA, valA.coins, +1).catch(() => {});

    const errMsg = err?.message || "Не удалось провести обмен — изменения отменены.";
    session.aReady = false;
    session.bReady = false;
    session.revision = (Number(session.revision) || 0) + 1;
    session.updatedAt = Date.now();
    emitTradeSync(session, { notice: errMsg });
    notifyUser(userId, errMsg, "warn");
    return { ok: false, error: errMsg, session: cloneSession(session) };
  }

  session.status = "committed";
  session.updatedAt = Date.now();
  TRADE_STATE.sessions.delete(session.id);

  // 3. Гравированная сводка обмена в чат
  const curList = currencies();
  const formatBundle = (snaps, coins) => {
    const bits = [];
    for (const s of snaps) {
      bits.push(`<b>${esc(s.name)}</b>${s.qty > 1 ? ` ×${s.qty}` : ""}`);
    }
    for (const c of curList) {
      const n = coins[c.key] || 0;
      if (n > 0) bits.push(`<b>${n} ${esc(c.abbr)}</b>`);
    }
    return bits.length ? bits.join(", ") : `<span class="dim">ничего</span>`;
  };

  const lines = [
    `<p><b>${esc(actorA.name)}</b> → <b>${esc(actorB.name)}</b>: ${formatBundle(snapA, valA.coins)}.</p>`,
    `<p><b>${esc(actorB.name)}</b> → <b>${esc(actorA.name)}</b>: ${formatBundle(snapB, valB.coins)}.</p>`
  ];
  await postCard(actorA, "Обмен завершён", lines.join(""), {
    subtitle: `${actorA.name} ↔ ${actorB.name}`,
    icon: "fa-solid fa-handshake",
    messageMode: "public"
  });

  emitTradeSync(session, {
    notice: `Обмен между ${actorA.name} и ${actorB.name} завершён.`,
    sound: "ui-coin"
  });
  return { ok: true, session: cloneSession(session) };
}

/** Обработчик всех сокет-операций обмена на activeGM. */
async function handleTradeOp(payload, userId) {
  const user = game.users.get(userId);
  if (!user || !payload || typeof payload !== "object") return { ok: false, error: "Некорректный запрос обмена." };
  const op = String(payload.op ?? "");

  if (op === "create") {
    const actorA = resolveActor(payload.aUuid);
    const actorB = resolveActor(payload.bUuid);
    if (!isTradeActor(actorA) || !isTradeActor(actorB)) {
      return { ok: false, error: "Выберите двух персонажей для обмена." };
    }
    if (actorA.uuid === actorB.uuid) {
      return { ok: false, error: "Нельзя обмениваться с самим собой." };
    }
    if (!userOwnsAny(userId, actorA)) {
      return { ok: false, error: "Инициатор обмена должен владеть первым персонажем." };
    }
    if (!canUserTradeWith(user, actorB)) {
      return { ok: false, error: "Второй персонаж недоступен для обмена." };
    }
    // Закрыть прежнюю открытую сессию между этой же парой, если была
    for (const [sid, ex] of TRADE_STATE.sessions.entries()) {
      const samePair = (ex.aUuid === actorA.uuid && ex.bUuid === actorB.uuid)
        || (ex.aUuid === actorB.uuid && ex.bUuid === actorA.uuid);
      if (samePair && ex.status === "open") {
        TRADE_STATE.sessions.delete(sid);
      }
    }
    const session = {
      id: foundry.utils.randomID(10),
      aUuid: actorA.uuid,
      bUuid: actorB.uuid,
      aOffers: [],
      bOffers: [],
      aCoins: emptyCoins(),
      bCoins: emptyCoins(),
      aReady: false,
      bReady: false,
      revision: 1,
      status: "open",
      initiatorId: userId,
      updatedAt: Date.now()
    };
    TRADE_STATE.sessions.set(session.id, session);
    emitTradeSync(session, {
      isNew: true,
      initiatorUserId: userId,
      notice: `${actorA.name} предлагает обмен персонажу ${actorB.name}.`
    });
    return { ok: true, session: cloneSession(session) };
  }

  const sessionId = String(payload.sessionId ?? "");
  const session = TRADE_STATE.sessions.get(sessionId);
  if (!session) return { ok: false, error: "Активная сессия обмена не найдена." };
  const actorA = resolveActor(session.aUuid);
  const actorB = resolveActor(session.bUuid);

  if (op === "sync") {
    if (!userOwnsAny(userId, actorA, actorB)) return { ok: false, error: "Нет доступа к этой сессии обмена." };
    return { ok: true, session: cloneSession(session) };
  }

  if (op === "cancel") {
    if (!userOwnsAny(userId, actorA, actorB)) return { ok: false, error: "Отменить обмен могут только участники или ведущий." };
    session.status = "cancelled";
    session.updatedAt = Date.now();
    TRADE_STATE.sessions.delete(session.id);
    emitTradeSync(session, {
      initiatorUserId: userId,
      notice: `Обмен между ${actorA?.name ?? "стороной А"} и ${actorB?.name ?? "стороной Б"} отменён.`
    });
    return { ok: true, session: cloneSession(session) };
  }

  if (session.status !== "open") return { ok: false, error: "Обмен уже завершён или отменён." };

  if (op === "setActors") {
    const newA = resolveActor(payload.aUuid);
    const newB = resolveActor(payload.bUuid);
    if (!isTradeActor(newA) || !isTradeActor(newB) || newA.uuid === newB.uuid) {
      return { ok: false, error: "Выберите двух разных персонажей." };
    }
    if (!userOwnsAny(userId, actorA, actorB) || !userOwnsAny(userId, newA)) {
      return { ok: false, error: "Нет прав сменить участников обмена." };
    }
    if (!canUserTradeWith(user, newB)) {
      return { ok: false, error: "Второй персонаж недоступен для обмена." };
    }
    session.aUuid = newA.uuid;
    session.bUuid = newB.uuid;
    session.aOffers = [];
    session.bOffers = [];
    session.aCoins = emptyCoins();
    session.bCoins = emptyCoins();
    session.aReady = false;
    session.bReady = false;
    session.revision = (Number(session.revision) || 0) + 1;
    session.updatedAt = Date.now();
    emitTradeSync(session, {
      isNew: true,
      initiatorUserId: userId,
      notice: `${newA.name} предлагает обмен персонажу ${newB.name}.`
    });
    return { ok: true, session: cloneSession(session) };
  }

  if (op === "setOffer") {
    const side = payload.side === "b" ? "b" : "a";
    const sideActor = side === "a" ? actorA : actorB;
    if (!sideActor || !userOwnsAny(userId, sideActor)) {
      return { ok: false, error: "Вы можете изменять только своё предложение." };
    }
    const itemId = String(payload.itemId ?? "");
    const rawQty = Math.floor(Number(payload.qty) || 0);
    const offers = side === "a" ? session.aOffers : session.bOffers;
    const idx = offers.findIndex(o => o.itemId === itemId);

    if (rawQty <= 0) {
      if (idx >= 0) offers.splice(idx, 1);
    } else {
      const item = sideActor.items.get(itemId);
      if (!item || !isTransferableItem(item, sideActor)) {
        return { ok: false, error: "Этот предмет нельзя добавить к обмену." };
      }
      const maxQty = hasQty(item) ? qtyOf(item) : 1;
      const clamped = Math.max(1, Math.min(maxQty, rawQty));
      if (idx >= 0) offers[idx].qty = clamped;
      else offers.push({ itemId, qty: clamped });
    }
    // ИНВАРИАНТ: любая правка предложения сбрасывает готовность ОБЕИХ сторон
    session.aReady = false;
    session.bReady = false;
    session.revision = (Number(session.revision) || 0) + 1;
    session.updatedAt = Date.now();
    emitTradeSync(session, { initiatorUserId: userId });
    return { ok: true, session: cloneSession(session) };
  }

  if (op === "setCoins") {
    const side = payload.side === "b" ? "b" : "a";
    const sideActor = side === "a" ? actorA : actorB;
    if (!sideActor || !userOwnsAny(userId, sideActor)) {
      return { ok: false, error: "Вы можете менять только свои монеты." };
    }
    const currency = String(payload.currency ?? "");
    if (!CURRENCY_KEYS.includes(currency)) return { ok: false, error: "Неизвестная валюта." };
    const have = Math.max(0, Math.floor(Number(sideActor.system?.money?.[currency]) || 0));
    const clamped = Math.max(0, Math.min(have, Math.floor(Number(payload.amount) || 0)));
    const coins = side === "a" ? session.aCoins : session.bCoins;
    coins[currency] = clamped;
    // ИНВАРИАНТ: любая правка монет сбрасывает готовность ОБЕИХ сторон
    session.aReady = false;
    session.bReady = false;
    session.revision = (Number(session.revision) || 0) + 1;
    session.updatedAt = Date.now();
    emitTradeSync(session, { initiatorUserId: userId });
    return { ok: true, session: cloneSession(session) };
  }

  if (op === "toggleReady") {
    const side = payload.side === "b" ? "b" : "a";
    const sideActor = side === "a" ? actorA : actorB;
    if (!sideActor || !userOwnsAny(userId, sideActor)) {
      return { ok: false, error: "Подтверждать готовность может только владелец персонажа или ведущий." };
    }
    if (payload.revision !== undefined && payload.revision !== null) {
      const reqRev = Number(payload.revision);
      const curRev = Number(session.revision) || 0;
      if (!Number.isFinite(reqRev) || reqRev !== curRev) {
        emitTradeSync(session, { initiatorUserId: userId });
        return {
          ok: false,
          stale: true,
          session: cloneSession(session),
          error: "Предложение изменилось — проверьте состав обмена и подтвердите готовность заново."
        };
      }
    }
    const nextReady = payload.ready !== undefined ? Boolean(payload.ready) : !(side === "a" ? session.aReady : session.bReady);
    if (nextReady && !sessionHasAnyOffer(session)) {
      return { ok: false, error: "Сначала добавьте хотя бы один предмет или монеты к обмену." };
    }
    if (side === "a") session.aReady = nextReady;
    else session.bReady = nextReady;
    session.updatedAt = Date.now();

    if (session.aReady && session.bReady) {
      return commitTradeSession(session, userId);
    }
    emitTradeSync(session, { initiatorUserId: userId });
    return { ok: true, session: cloneSession(session) };
  }

  if (op === "forceCommit") {
    if (!user.isGM) return { ok: false, error: "Принудительно завершить сделку может только ведущий." };
    return commitTradeSession(session, userId);
  }

  return { ok: false, error: `Неизвестная операция обмена: ${op}` };
}

export function handleTradeSync(payload, senderId) {
  if (!payload?.session) return;
  if (!senderId || !game.users.get(senderId)?.isGM) return;
  const s = payload.session;
  const actorA = resolveActor(s.aUuid);
  const actorB = resolveActor(s.bUuid);
  const uid = game.user?.id;
  if (!uid || !userOwnsAny(uid, actorA, actorB)) return;

  const cloned = cloneSession(s);
  TRADE_STATE.clientSession = cloned;
  if (cloned.status === "open") TRADE_STATE.clientSessions.set(cloned.id, cloned);
  else TRADE_STATE.clientSessions.delete(cloned.id);

  if (payload.sound) playSound(payload.sound);
  if (payload.notice && payload.initiatorUserId !== uid) {
    ui.notifications?.info?.(payload.notice);
  }

  // Найти открытое окно именно для этой сессии (поддержка нескольких одновременных окон обмена у ГМ)
  let existing = TRADE_STATE.openApps.get(cloned.id);
  if (!existing?.rendered) {
    existing = null;
    for (const inst of foundry.applications.instances.values()) {
      if (!(inst instanceof PlayerTradeApp) || !inst.rendered) continue;
      if (inst.session?.id === cloned.id) {
        existing = inst;
        break;
      }
      if (!game.user?.isGM && (!inst.session || inst.session.status !== "open")) {
        existing = inst;
        break;
      }
    }
  }
  if (existing?.rendered) {
    existing.syncFromSession(cloned);
    existing.render();
    return;
  }

  // Автооткрытие окна у приглашённого участника при старте новой сделки
  if (s.status === "open" && payload.isNew && payload.initiatorUserId !== uid && !TRADE_STATE.autoOpened.has(s.id)) {
    const isRecipient = actorB?.testUserPermission(game.user, "OWNER") || actorA?.testUserPermission(game.user, "OWNER");
    if (isRecipient && !game.user?.isGM) {
      TRADE_STATE.autoOpened.add(s.id);
      if (TRADE_STATE.autoOpened.size > 60) TRADE_STATE.autoOpened.clear();
      const app = new PlayerTradeApp({ id: `vedmak-player-trade-${s.id}` });
      app.syncFromSession(cloned);
      app.render({ force: true });
    }
  }
}

/** Зарегистрировать сокет-обработчики обмена «Игрок ↔ Игрок». Идемпотентно. */
export function registerPlayerTradeSockets() {
  if (TRADE_STATE.registered) return;
  TRADE_STATE.registered = true;
  registerGMHandler("playerTradeOp", handleTradeOp, {
    auth: "active",
    serialKey: () => "player-trade"
  });
  registerBroadcast("playerTradeSync", handleTradeSync);
}

async function tradeOp(payload) {
  registerPlayerTradeSockets();
  return asGM("playerTradeOp", payload);
}

/* -------------------------------------------------------------------------- */
/*  Окно «Обмен между персонажами» (ApplicationV2)                            */
/* -------------------------------------------------------------------------- */

export class PlayerTradeApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vedmak-player-trade",
    classes: ["vedmak", "vd-tool-win", "vd-trade-app"],
    window: { title: "Обмен между персонажами", icon: "fa-solid fa-handshake", resizable: true },
    position: { width: 920, height: 640 },
    actions: {
      startNewTrade: PlayerTradeApp.#onStartNewTrade,
      cancelTrade: PlayerTradeApp.#onCancelTrade,
      addOffer: PlayerTradeApp.#onAddOffer,
      addAllOffer: PlayerTradeApp.#onAddAllOffer,
      incOffer: PlayerTradeApp.#onIncOffer,
      decOffer: PlayerTradeApp.#onDecOffer,
      removeOffer: PlayerTradeApp.#onRemoveOffer,
      toggleReady: PlayerTradeApp.#onToggleReady,
      forceCommit: PlayerTradeApp.#onForceCommit,
      maxCoin: PlayerTradeApp.#onMaxCoin
    }
  };

  static PARTS = {
    body: {
      template: "systems/vedmak/templates/apps/player-trade.hbs",
      scrollable: [".vd-trd-inv-a", ".vd-trd-inv-b", ".vd-trd-basket-a", ".vd-trd-basket-b"]
    }
  };

  session = null;
  draftAUuid = "";
  draftBUuid = "";
  searchA = "";
  searchB = "";

  syncFromSession(session) {
    const prevId = this.session?.id;
    if (prevId && prevId !== session?.id && TRADE_STATE.openApps.get(prevId) === this) {
      TRADE_STATE.openApps.delete(prevId);
    }
    this.session = cloneSession(session);
    if (this.session) {
      this.draftAUuid = this.session.aUuid;
      this.draftBUuid = this.session.bUuid;
      TRADE_STATE.openApps.set(this.session.id, this);
    }
  }

  _onClose(options) {
    const sid = this.session?.id;
    if (sid && TRADE_STATE.openApps.get(sid) === this) {
      TRADE_STATE.openApps.delete(sid);
    }
    return super._onClose?.(options);
  }

  static #candidateActors() {
    const party = partyActors();
    const seen = new Set(party.map(a => a.uuid));
    const extras = (game.actors?.contents ?? [])
      .filter(a => !seen.has(a.uuid) && isTradeActor(a) && (game.user?.isGM || a.isOwner || a.hasPlayerOwner))
      .sort((a, b) => compareRu(a.name, b.name));
    return [...party, ...extras];
  }

  static #defaultSideAActor(pool) {
    const ctrl = canvas?.tokens?.controlled?.find(t => isTradeActor(t.actor) && t.actor.isOwner)?.actor;
    if (ctrl) return ctrl;
    if (game.user?.character && isTradeActor(game.user.character) && game.user.character.isOwner) {
      return game.user.character;
    }
    return pool.find(a => a.isOwner) ?? pool[0] ?? null;
  }

  static async open(opts = {}) {
    registerPlayerTradeSockets();
    const pool = this.#candidateActors();
    const explicitSessionId = String(opts?.sessionId ?? "");
    const explicitA = opts?.aUuid || opts?.actorA?.uuid || "";
    const explicitB = opts?.bUuid || opts?.actorB?.uuid || "";
    const forceNew = Boolean(opts?.newSession || (explicitA && explicitB));

    if (explicitSessionId) {
      const bySid = TRADE_STATE.openApps.get(explicitSessionId);
      const cached = TRADE_STATE.clientSessions.get(explicitSessionId)
        ?? (TRADE_STATE.clientSession?.id === explicitSessionId ? TRADE_STATE.clientSession : null);
      const app = bySid ?? new this({ id: `vedmak-player-trade-${explicitSessionId}` });
      if (cached) app.syncFromSession(cached);
      await app.render({ force: true });
      if (app.element) app.bringToFront?.();
      return app;
    }

    const activeApps = [...foundry.applications.instances.values()].filter(i => i instanceof PlayerTradeApp && i.rendered);
    if (!forceNew && TRADE_STATE.clientSession?.status === "open") {
      const bySid = TRADE_STATE.openApps.get(TRADE_STATE.clientSession.id) ?? activeApps[0];
      const app = bySid ?? new this({ id: `vedmak-player-trade-${TRADE_STATE.clientSession.id}` });
      app.syncFromSession(TRADE_STATE.clientSession);
      await app.render({ force: true });
      if (app.element) app.bringToFront?.();
      return app;
    }

    const defA = (explicitA ? resolveActor(explicitA) : null) ?? this.#defaultSideAActor(pool);
    const defB = (explicitB ? resolveActor(explicitB) : null)
      ?? pool.find(a => a.uuid !== defA?.uuid)
      ?? null;

    // У ведущего не перезаписываем уже открытое окно другой активной сделки — открываем параллельное
    let existing = activeApps.find(i =>
      i.session?.status === "open"
      && defA && defB
      && ((i.session.aUuid === defA.uuid && i.session.bUuid === defB.uuid)
        || (i.session.aUuid === defB.uuid && i.session.bUuid === defA.uuid))
    ) ?? activeApps.find(i => !i.session || i.session.status !== "open");
    if (!existing && !game.user?.isGM) existing = activeApps[0] ?? null;

    let createdSession = null;
    if (defA && defB && (game.user?.isGM || game.users?.activeGM)) {
      const res = await tradeOp({ op: "create", aUuid: defA.uuid, bUuid: defB.uuid });
      if (res?.ok && res.session) createdSession = res.session;
    }

    const app = existing ?? new this({
      id: createdSession?.id
        ? `vedmak-player-trade-${createdSession.id}`
        : (activeApps.length ? `vedmak-player-trade-${foundry.utils.randomID(6)}` : this.DEFAULT_OPTIONS.id)
    });

    app.draftAUuid = defA?.uuid ?? "";
    app.draftBUuid = defB?.uuid ?? "";
    if (createdSession) app.syncFromSession(createdSession);
    else app.session = null;

    await app.render({ force: true });
    if (app.element) app.bringToFront?.();
    return app;
  }

  #buildSideContext(side, actor, offers, coins, ready, editable, searchValue) {
    const curList = currencies();
    if (!actor) {
      return {
        side,
        hasActor: false,
        editable: false,
        ready: false,
        offers: [],
        inventory: [],
        coins: [],
        totalWeight: "0",
        totalCrowns: "0",
        searchValue
      };
    }

    const offerMap = new Map((offers ?? []).map(o => [o.itemId, Math.max(1, Math.floor(Number(o.qty) || 1))]));
    const offerRows = [];
    let weightSum = 0;

    for (const o of offers ?? []) {
      const item = actor.items.get(o.itemId);
      if (!item) continue;
      const qty = Math.max(1, Math.floor(Number(o.qty) || 1));
      const maxQty = hasQty(item) ? qtyOf(item) : 1;
      const unitW = Number(item.system?.weight) || 0;
      const w = unitW * qty;
      weightSum += w;
      offerRows.push({
        itemId: item.id,
        name: item.name,
        img: item.img || "icons/svg/item-bag.svg",
        qty,
        maxQty,
        canInc: editable && qty < maxQty,
        canDec: editable && qty > 1,
        weightLabel: w > 0 ? `${fmtNum(w, 1)} кг` : ""
      });
    }

    const invRows = [];
    for (const item of actor.items) {
      if (!isTransferableItem(item, actor)) continue;
      const total = hasQty(item) ? qtyOf(item) : 1;
      const offered = offerMap.get(item.id) ?? 0;
      const left = Math.max(0, total - offered);
      const bag = containerOf(item, actor);
      const unitW = Number(item.system?.weight) || 0;
      invRows.push({
        itemId: item.id,
        name: item.name,
        img: item.img || "icons/svg/item-bag.svg",
        qty: total,
        offered,
        left,
        exhausted: left <= 0,
        canAdd: editable && left > 0,
        canAddAll: editable && left > 1 && hasQty(item),
        equipped: Boolean(item.system?.equipped),
        bagName: bag?.name ?? "",
        weightLabel: unitW > 0 ? `${fmtNum(unitW, 1)} кг` : "",
        search: normName(`${item.name} ${bag?.name ?? ""}`)
      });
    }
    invRows.sort((a, b) => compareRu(a.name, b.name));

    const coinRows = [];
    for (const c of curList) {
      const have = Math.max(0, Math.floor(Number(actor.system?.money?.[c.key]) || 0));
      const offered = Math.max(0, Math.floor(Number(coins?.[c.key]) || 0));
      // Показываем кроны всегда + все валюты, которые есть в кошельке или уже в предложении
      if (c.key !== "crowns" && have <= 0 && offered <= 0) continue;
      coinRows.push({
        key: c.key,
        label: c.label,
        abbr: c.abbr,
        have,
        offered,
        canEdit: editable && (have > 0 || offered > 0)
      });
    }

    const coinsValue = toCrowns(coins ?? {});
    const purseCrowns = Math.floor(toCrowns(actor.system?.money ?? {}));

    return {
      side,
      hasActor: true,
      uuid: actor.uuid,
      name: actor.name,
      img: actor.img || "icons/svg/mystery-man.svg",
      editable,
      ready: Boolean(ready),
      offers: offerRows,
      hasOffers: offerRows.length > 0,
      inventory: invRows,
      coins: coinRows,
      purseCrowns: fmtNum(purseCrowns, 0),
      totalWeight: fmtNum(weightSum, 1),
      totalCrowns: fmtNum(coinsValue, 1),
      searchValue
    };
  }

  async _prepareContext() {
    const gm = Boolean(game.user?.isGM);
    const hasGM = gm || Boolean(game.users?.activeGM);
    const pool = PlayerTradeApp.#candidateActors();
    const s = this.session;
    const status = s?.status ?? "draft";
    const isOpen = status === "open";
    const isCommitted = status === "committed";
    const isCancelled = status === "cancelled";

    const aUuid = s?.aUuid || this.draftAUuid || pool[0]?.uuid || "";
    const bUuid = s?.bUuid || this.draftBUuid || pool.find(a => a.uuid !== aUuid)?.uuid || "";
    const actorA = resolveActor(aUuid);
    const actorB = resolveActor(bUuid);

    const ownsA = Boolean(actorA && (gm || actorA.isOwner));
    const ownsB = Boolean(actorB && (gm || actorB.isOwner));
    const canEditA = isOpen && ownsA && hasGM;
    const canEditB = isOpen && ownsB && hasGM;

    // Выбор стороны А — свои актёры (у ГМ — все); стороны Б — любые актёры, кроме А
    const optionsA = pool
      .filter(a => gm || a.isOwner || a.uuid === aUuid)
      .map(a => ({ uuid: a.uuid, name: a.name, selected: a.uuid === aUuid, disabled: a.uuid === bUuid }));
    const optionsB = pool
      .map(a => ({ uuid: a.uuid, name: a.name, selected: a.uuid === bUuid, disabled: a.uuid === aUuid }));

    const sideA = this.#buildSideContext("a", actorA, s?.aOffers, s?.aCoins, s?.aReady, canEditA, this.searchA);
    const sideB = this.#buildSideContext("b", actorB, s?.bOffers, s?.bCoins, s?.bReady, canEditB, this.searchB);
    const hasAnyOffer = sessionHasAnyOffer(s);

    let statusLabel = "Подготовка обмена";
    let statusTone = "neu";
    if (isCommitted) { statusLabel = "Сделка заключена"; statusTone = "ok"; }
    else if (isCancelled) { statusLabel = "Обмен отменён"; statusTone = "danger"; }
    else if (isOpen && s.aReady && s.bReady) { statusLabel = "Проведение сделки…"; statusTone = "ok"; }
    else if (isOpen && (s.aReady || s.bReady)) { statusLabel = "Одна сторона готова"; statusTone = "amber"; }
    else if (isOpen) { statusLabel = "Открыт живой обмен"; statusTone = "gold"; }

    return {
      gm,
      hasGM,
      hasTwoActors: pool.length >= 2,
      sessionId: s?.id ?? "",
      isOpen,
      isCommitted,
      isCancelled,
      hasAnyOffer,
      statusLabel,
      statusTone,
      canSwitchActors: (gm || ownsA) && hasGM && (isOpen || !s),
      optionsA,
      optionsB,
      sideA,
      sideB,
      canReadyA: canEditA && hasAnyOffer,
      canReadyB: canEditB && hasAnyOffer,
      canForceCommit: gm && isOpen && hasAnyOffer
    };
  }

  #filterSideInventory(side, root = this.element) {
    if (!root) return;
    const q = normName(side === "a" ? this.searchA : this.searchB);
    const list = root.querySelector(`.vd-trd-inv-${side}`);
    if (!list) return;
    for (const row of list.querySelectorAll(".vd-trd-inv-row")) {
      const hay = normName(row.dataset.search || row.textContent);
      const hide = Boolean(q && !hay.includes(q));
      row.hidden = hide;
      row.style.display = hide ? "none" : "";
    }
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const root = this.element;
    if (!root) return;

    for (const sel of root.querySelectorAll("select[data-trade-actor]")) {
      if (sel.dataset.bound) continue;
      sel.dataset.bound = "1";
      sel.addEventListener("change", async () => {
        const aSel = root.querySelector('select[data-trade-actor="a"]');
        const bSel = root.querySelector('select[data-trade-actor="b"]');
        const nextA = aSel?.value || this.draftAUuid;
        const nextB = bSel?.value || this.draftBUuid;
        if (!nextA || !nextB || nextA === nextB) {
          ui.notifications.warn("Выберите двух разных персонажей для обмена.");
          this.render();
          return;
        }
        this.draftAUuid = nextA;
        this.draftBUuid = nextB;
        const res = this.session?.status === "open"
          ? await tradeOp({ op: "setActors", sessionId: this.session.id, aUuid: nextA, bUuid: nextB })
          : await tradeOp({ op: "create", aUuid: nextA, bUuid: nextB });
        if (res?.ok && res.session) this.syncFromSession(res.session);
        else if (res?.error) ui.notifications.warn(res.error);
        this.render();
      });
    }

    for (const inp of root.querySelectorAll("input[data-trade-coin]")) {
      if (inp.dataset.bound) continue;
      inp.dataset.bound = "1";
      inp.addEventListener("change", async () => {
        if (!this.session || this.session.status !== "open") return;
        const side = inp.dataset.side;
        const currency = inp.dataset.tradeCoin;
        const amount = Math.max(0, Math.floor(Number(inp.value) || 0));
        const res = await tradeOp({ op: "setCoins", sessionId: this.session.id, side, currency, amount });
        if (res?.ok && res.session) this.syncFromSession(res.session);
        else if (res?.error) ui.notifications.warn(res.error);
        this.render();
      });
    }

    for (const sInp of root.querySelectorAll("input[data-trade-search]")) {
      if (sInp.dataset.bound) continue;
      sInp.dataset.bound = "1";
      const side = sInp.dataset.tradeSearch;
      sInp.addEventListener("input", () => {
        if (side === "a") this.searchA = sInp.value;
        else this.searchB = sInp.value;
        this.#filterSideInventory(side, root);
      });
    }
    this.#filterSideInventory("a", root);
    this.#filterSideInventory("b", root);
  }

  static async #onStartNewTrade() {
    if (!game.user?.isGM && !game.users?.activeGM) {
      return refuse("Для обмена нужен ведущий в игре.");
    }
    const pool = PlayerTradeApp.#candidateActors();
    const aUuid = this.draftAUuid || pool[0]?.uuid || "";
    const bUuid = (this.draftBUuid && this.draftBUuid !== aUuid)
      ? this.draftBUuid
      : (pool.find(a => a.uuid !== aUuid)?.uuid ?? "");
    if (!aUuid || !bUuid) return refuse("Для обмена нужны минимум два персонажа.");
    const res = await tradeOp({ op: "create", aUuid, bUuid });
    if (res?.ok && res.session) {
      this.syncFromSession(res.session);
      playSound("ui-click");
      this.render();
    } else if (res?.error) {
      ui.notifications.warn(res.error);
    }
  }

  static async #onCancelTrade() {
    if (!this.session || this.session.status !== "open") return;
    const res = await tradeOp({ op: "cancel", sessionId: this.session.id });
    if (res?.ok && res.session) {
      this.syncFromSession(res.session);
      playSound("ui-click");
      this.render();
    } else if (res?.error) {
      ui.notifications.warn(res.error);
    }
  }

  static async #mutateOffer(app, side, itemId, qty) {
    if (!app.session || app.session.status !== "open") return;
    const res = await tradeOp({ op: "setOffer", sessionId: app.session.id, side, itemId, qty });
    if (res?.ok && res.session) {
      app.syncFromSession(res.session);
      playSound("ui-click");
      app.render();
    } else if (res?.error) {
      ui.notifications.warn(res.error);
    }
  }

  static async #onAddOffer(_ev, target) {
    const side = target.dataset.side;
    const itemId = target.dataset.itemId;
    const cur = (side === "a" ? this.session?.aOffers : this.session?.bOffers)?.find(o => o.itemId === itemId)?.qty ?? 0;
    await PlayerTradeApp.#mutateOffer(this, side, itemId, cur + 1);
  }

  static async #onAddAllOffer(_ev, target) {
    const side = target.dataset.side;
    const itemId = target.dataset.itemId;
    const max = Math.max(1, Math.floor(Number(target.dataset.max) || 1));
    await PlayerTradeApp.#mutateOffer(this, side, itemId, max);
  }

  static async #onIncOffer(_ev, target) {
    const side = target.dataset.side;
    const itemId = target.dataset.itemId;
    const cur = (side === "a" ? this.session?.aOffers : this.session?.bOffers)?.find(o => o.itemId === itemId)?.qty ?? 0;
    await PlayerTradeApp.#mutateOffer(this, side, itemId, cur + 1);
  }

  static async #onDecOffer(_ev, target) {
    const side = target.dataset.side;
    const itemId = target.dataset.itemId;
    const cur = (side === "a" ? this.session?.aOffers : this.session?.bOffers)?.find(o => o.itemId === itemId)?.qty ?? 1;
    await PlayerTradeApp.#mutateOffer(this, side, itemId, Math.max(0, cur - 1));
  }

  static async #onRemoveOffer(_ev, target) {
    await PlayerTradeApp.#mutateOffer(this, target.dataset.side, target.dataset.itemId, 0);
  }

  static async #onMaxCoin(_ev, target) {
    if (!this.session || this.session.status !== "open") return;
    const side = target.dataset.side;
    const currency = target.dataset.currency;
    const have = Math.max(0, Math.floor(Number(target.dataset.have) || 0));
    const res = await tradeOp({ op: "setCoins", sessionId: this.session.id, side, currency, amount: have });
    if (res?.ok && res.session) {
      this.syncFromSession(res.session);
      playSound("ui-click");
      this.render();
    } else if (res?.error) {
      ui.notifications.warn(res.error);
    }
  }

  static async #onToggleReady(_ev, target) {
    if (!this.session || this.session.status !== "open") return;
    const side = target.dataset.side === "b" ? "b" : "a";
    const curReady = side === "a" ? this.session.aReady : this.session.bReady;
    const res = await tradeOp({
      op: "toggleReady",
      sessionId: this.session.id,
      side,
      ready: !curReady,
      revision: this.session.revision
    });
    if (res?.ok && res.session) {
      this.syncFromSession(res.session);
      if (res.session.status !== "committed") playSound("ui-click");
      this.render();
    } else {
      if (res?.session) {
        this.syncFromSession(res.session);
        this.render();
      }
      if (res?.error) ui.notifications.warn(res.error);
    }
  }

  static async #onForceCommit() {
    if (!game.user?.isGM || !this.session || this.session.status !== "open") return;
    const res = await tradeOp({ op: "forceCommit", sessionId: this.session.id });
    if (res?.ok && res.session) {
      this.syncFromSession(res.session);
      this.render();
    } else if (res?.error) {
      ui.notifications.warn(res.error);
    }
  }
}

export function openPlayerTrade(opts = {}) {
  return PlayerTradeApp.open(opts);
}
