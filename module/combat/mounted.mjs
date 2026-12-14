// Верховая езда и транспорт: проверка управления, потеря управления, состояние скакуна,
// разделение попаданий (1–4 скакун / 5–10 всадник) и проверка паники скакуна (стр. 169–171).

import { MOUNTS, MANEUVERS, LOSS_VEHICLE, LOSS_MOUNT } from "../config/combat.mjs";
import { isAway } from "../config/containers.mjs";
import { SKILLS } from "../config/skills.mjs";
import { performCheck } from "../dice/check.mjs";
import { bindDialog, commonFields, readCommon } from "../dice/dialog-ui.mjs";
import { renderTemplate, esc, defaultMessageMode } from "../util.mjs";
import { postCard } from "../core/cards.mjs";
import { buildSkillParts } from "../core/skill-parts.mjs";
import { registerChatAction } from "../core/chat-actions.mjs";
import { resolveActor } from "../core/sockets.mjs";

const SYS = "vedmak";
const rowFor = (table, n) => table.find(([a, b]) => n >= a && n <= b);

const MOUNT_PRESETS = {
  horse:    { name: "Лошадь",           hp: 30,  hpMax: 30,  armor: 0,  calm: true },
  warhorse: { name: "Боевой конь",      hp: 40,  hpMax: 40,  armor: 5,  calm: true },
  mule:     { name: "Мул",              hp: 25,  hpMax: 25,  armor: 0,  calm: true },
  ox:       { name: "Вол",              hp: 35,  hpMax: 35,  armor: 0,  calm: true },
  cart:     { name: "Повозка",          hp: 50,  hpMax: 50,  armor: 5,  calm: true },
  carriage: { name: "Карета",           hp: 60,  hpMax: 60,  armor: 5,  calm: true },
  sailboat: { name: "Парусная лодка",   hp: 40,  hpMax: 40,  armor: 5,  calm: true },
  ship:     { name: "Парусный корабль", hp: 100, hpMax: 100, armor: 10, calm: true },
  cutter:   { name: "Куттер",           hp: 120, hpMax: 120, armor: 10, calm: true }
};

/** Снаряжение категории «Упряжь и транспорт», которое НЕ является самим скакуном/транспортом (сёдла, сумы, броня, обвес). */
const MOUNT_TACK_RE = /(седл|шоры|сума(?![а-яё])|сумы(?![а-яё])|переметн|перемётн|доспех|обшивк|(?:шипованн\S+|стальн\S+)\s+кол[её]с|кол[её]са\s+с\s+зуб|койк|отделен|хранилищ|желоб|жёлоб|мастерск|камуфляж|затворк|дополнительн\S*\s+мест)/i;

/** Подобрать ключ справочника MOUNTS по названию скакуна или транспорта. */
export function inferMountKey(name) {
  const s = String(name ?? "").trim();
  if (!s) return "horse";
  if (/боево\S*\s+кон|дестриэ|рыцарск\S*\s+кон/i.test(s)) return "warhorse";
  if (/мул|ос[её]л|ишак/i.test(s)) return "mule";
  if (/(?<![а-яё])вол(?![а-яё])|(?<![а-яё])бык(?![а-яё])/i.test(s)) return "ox";
  if (/карет/i.test(s)) return "carriage";
  if (/повозк|фургон|теле[гж]|гэдвх|хижина\s+на\s+кол[её]с/i.test(s)) return "cart";
  if (/куттер/i.test(s)) return "cutter";
  if (/корабл|драккар|галер|судн/i.test(s)) return "ship";
  if (/лодк|баркас|парусн/i.test(s)) return "sailboat";
  return "horse";
}

/** Найти носимый (не убранный в хранилище) предмет-скакун/транспорт актёра, отсекая сёдла, сумы и улучшения. */
export function findMountGearItem(actor) {
  const items = (actor?.items ?? []).filter(i =>
    i.type === "gear"
    && i.system?.category === "mount"
    && (Number(i.system?.quantity ?? 1) > 0)
    && !isAway(i, actor)
    && !MOUNT_TACK_RE.test(String(i.name ?? ""))
  );
  if (!items.length) return null;
  items.sort((a, b) => {
    const eq = Number(!!b.system?.equipped) - Number(!!a.system?.equipped);
    if (eq) return eq;
    const vehA = MOUNTS[inferMountKey(a.name)]?.vehicle ? 1 : 0;
    const vehB = MOUNTS[inferMountKey(b.name)]?.vehicle ? 1 : 0;
    if (vehA !== vehB) return vehA - vehB;
    return (a.sort ?? 0) - (b.sort ?? 0);
  });
  return items[0] ?? null;
}

/** ПБ конских доспехов среди носимого снаряжения «Упряжь и транспорт» (для живых скакунов). */
function mountBardingArmor(actor, key) {
  if (!actor || MOUNTS[key]?.vehicle) return 0;
  let best = 0;
  for (const i of actor.items ?? []) {
    if (i.type !== "gear" || i.system?.category !== "mount" || isAway(i, actor)) continue;
    if (!/доспех/i.test(String(i.name ?? ""))) continue;
    const desc = String(i.system?.description ?? "").replace(/<[^>]+>/g, " ");
    const m = desc.match(/(?:ПБ|Прочность)\s*[:=]?\s*(\d+)/i);
    if (m) best = Math.max(best, Number(m[1]) || 0);
    else if (/кольчуж/i.test(i.name)) best = Math.max(best, 15);
    else if (/кожан/i.test(i.name)) best = Math.max(best, 10);
  }
  return best;
}

/**
 * Прочитать состояние скакуна актёра из `flags.vedmak.mount` с автоподхватом носимого предмета-скакуна
 * (`gear` категории `mount`, не убранного в хранилище), если явный флаг ещё не задан.
 */
export function getMountState(actor, mountKey = null) {
  const savedRaw = actor?.getFlag?.(SYS, "mount");
  const hasSaved = Boolean(savedRaw && typeof savedRaw === "object" && Object.keys(savedRaw).length > 0);
  const saved = hasSaved ? savedRaw : {};
  const gearItem = findMountGearItem(actor);

  const resolvedKey = (hasSaved && saved.key && MOUNTS[saved.key])
    ? saved.key
    : (hasSaved && saved.name)
      ? inferMountKey(saved.name)
      : (mountKey && MOUNTS[mountKey])
        ? mountKey
        : gearItem
          ? inferMountKey(gearItem.name)
          : "horse";

  const base = MOUNT_PRESETS[resolvedKey] ?? MOUNT_PRESETS.horse;
  let defaultName = base.name;
  let defaultHpMax = base.hpMax;
  let defaultArmor = base.armor;
  if (!hasSaved && gearItem) {
    defaultName = String(gearItem.name ?? "").trim() || base.name;
    const desc = String(gearItem.system?.description ?? "").replace(/<[^>]+>/g, " ");
    const hpMatch = desc.match(/ПЗ\s*[:=]?\s*(\d+)/i);
    if (hpMatch && Number(hpMatch[1]) > 0) defaultHpMax = Number(hpMatch[1]);
    defaultArmor = Math.max(defaultArmor, mountBardingArmor(actor, resolvedKey));
  }

  const hpMax = Math.max(1, Number(saved.hpMax ?? defaultHpMax) || defaultHpMax);
  const rawHp = saved.hp !== undefined ? Number(saved.hp) : hpMax;
  const hp = Math.max(0, Math.min(hpMax, Number.isFinite(rawHp) ? rawHp : hpMax));
  const rawArmor = saved.armor !== undefined ? Number(saved.armor) : defaultArmor;
  const armor = Math.max(0, Number.isFinite(rawArmor) ? rawArmor : defaultArmor);
  const active = hasSaved
    ? (saved.active !== undefined ? !!saved.active : true)
    : Boolean(gearItem);

  return {
    active,
    key: resolvedKey,
    itemId: gearItem?.id ?? null,
    name: String(saved.name ?? defaultName).trim() || defaultName,
    hp,
    hpMax,
    armor,
    calm: saved.calm !== undefined ? !!saved.calm : true
  };
}

/** Сохранить обновлённое состояние скакуна в `flags.vedmak.mount`. */
export async function setMountState(actor, patch = {}, mountKey = null) {
  if (!actor) return null;
  const cur = getMountState(actor, mountKey);
  const hpMax = Math.max(1, Number(patch.hpMax ?? cur.hpMax) || cur.hpMax);
  const rawHp = patch.hp !== undefined ? Number(patch.hp) : cur.hp;
  const hp = Math.max(0, Math.min(hpMax, Number.isFinite(rawHp) ? rawHp : cur.hp));
  const rawArmor = patch.armor !== undefined ? Number(patch.armor) : cur.armor;
  const armor = Math.max(0, Number.isFinite(rawArmor) ? rawArmor : cur.armor);
  const nextName = String(patch.name ?? cur.name).trim() || cur.name;
  const nextKey = (patch.key && MOUNTS[patch.key])
    ? patch.key
    : (patch.name !== undefined && !cur.key)
      ? inferMountKey(nextName)
      : cur.key;
  const next = {
    active: patch.active !== undefined ? !!patch.active : Boolean(cur.active),
    key: MOUNTS[nextKey] ? nextKey : "horse",
    name: nextName,
    hp,
    hpMax,
    armor,
    calm: patch.calm !== undefined ? !!patch.calm : cur.calm
  };
  await actor.setFlag(SYS, "mount", next);
  return { ...next, itemId: cur.itemId };
}

/** Основа управления: Реа + навык + модификатор скакуна (с учётом множителя ранений на skill.base). */
function controlBase(actor, mountKey) {
  const m = MOUNTS[mountKey] ?? MOUNTS.horse;
  const skill = actor.system.skills[m.skill];
  const stat = actor.system.stats[SKILLS[m.skill]?.stat ?? "ref"];
  const sum = (stat?.effective ?? 0) + (skill?.total ?? 0) + (skill?.penalty || 0);
  // Отрицательная основа допустима: книга (стр. 157) обрезает только вычитание критического провала
  const base = Number.isFinite(skill?.base) && skill.base !== Math.max(0, sum) ? skill.base : sum;
  return base + m.mod;
}

/** Проверка управления: Реа + Верховая езда (Мореходство) + модификатор скакуна + 1d10 против СЛ манёвра. */
export async function controlCheck(actor, { mount = null } = {}) {
  if (!mount) {
    const st = getMountState(actor);
    mount = st.active && MOUNTS[st.key] ? st.key : "horse";
  }
  const mounts = Object.entries(MOUNTS).map(([key, m]) => ({
    key, label: m.label, mod: m.mod, skillLabel: SKILLS[m.skill].label,
    base: controlBase(actor, key), selected: key === mount
  }));
  const maneuvers = Object.entries(MANEUVERS).map(([key, m]) => ({
    key, ...m, short: m.label.split(" (")[0], selected: key === "simple"
  }));
  const base = controlBase(actor, mount);
  const content = await renderTemplate("systems/vedmak/templates/dialog/control.hbs", {
    mounts, maneuvers,
    head: {
      title: "Управление", base, baseHint: "Реа + навык + скакун",
      subtitle: `${actor.name} · ${MOUNTS[mount]?.label ?? ""}`
    },
    total: { base, hint: `Нужно больше ${MANEUVERS.simple.dc}` },
    ...commonFields({ luckMax: actor.system.luck?.value ?? 0 })
  });
  const cfg = await foundry.applications.api.DialogV2.wait({
    window: { title: `Управление: ${actor.name}` },
    classes: ["vedmak", "vedmak-dialog", "check-dialog"],
    position: { width: 520 },
    content,
    render: (event, dialog) => {
      bindDialog(dialog);
      // «Без седла» — не для транспорта, «Таран упряжкой» — только упряжке: как в броске (rollControl), иначе
      // итог окна расходился бы с броском
      const form = dialog.element.querySelector("form") ?? dialog.element;
      const sync = () => {
        const m = MOUNTS[form.querySelector("input[name=mount]:checked")?.value] ?? {};
        for (const [name, off] of [["noSaddle", !!m.vehicle], ["ramDrawn", !m.drawn]]) {
          const box = form.querySelector(`input[name=${name}]`);
          if (!box) continue;
          box.disabled = off;
          if (off && box.checked) { box.checked = false; box.dispatchEvent(new Event("change", { bubbles: true })); }
        }
      };
      form.addEventListener("change", event => { if (event.target.name === "mount") sync(); });
      sync();
    },
    buttons: [{
      action: "roll", label: "Бросить", default: true,
      callback: (event, button) => {
        const f = button.form.elements;
        return {
          ...readCommon(f, actor.system.luck?.value ?? 0),
          mount: f.mount.value, maneuver: f.maneuver.value, dcCustom: "",
          noSaddle: f.noSaddle.checked, reins: f.reins.checked, ramDrawn: f.ramDrawn.checked
        };
      }
    }, {
      action: "mount", label: "Скакун (попадание/паника)",
      callback: (_event, button) => ({ action: "mount", mount: button.form?.elements?.mount?.value || mount })
    }, { action: "cancel", label: "Отмена" }],
    rejectClose: false
  });
  if (!cfg || cfg === "cancel") return null;
  if (cfg.action === "mount") return mountStatusDialog(actor, { mount: cfg.mount || mount });
  return rollControl(actor, cfg);
}

export async function rollControl(actor, cfg) {
  const m = MOUNTS[cfg.mount] ?? MOUNTS.horse;
  const extra = [{ label: m.label, value: m.mod, always: true }];
  if (cfg.noSaddle && !m.vehicle) extra.push({ label: "Без седла", value: -2 });
  if (cfg.reins) extra.push({ label: "Выронил поводья", value: -1 });
  if (cfg.ramDrawn && m.drawn) extra.push({ label: "Таран упряжкой", value: -10 });
  if (cfg.mod) extra.push({ label: "Модификатор", value: cfg.mod });
  const parts = buildSkillParts(actor, m.skill, { extra });

  const dc = cfg.dcCustom !== "" && cfg.dcCustom !== undefined ? Number(cfg.dcCustom) : (MANEUVERS[cfg.maneuver]?.dc ?? 15);
  const roll = await performCheck({ actor, title: `Управление: ${m.label}`, parts, dc, luck: cfg.luck, toChat: false });
  const loss = [];
  const rolls = [...(roll.rolls ?? [])];
  if (!roll.success) {
    if (m.vehicle) {
      const r = await new Roll("1d6").evaluate();
      rolls.push(r);
      loss.push({ who: "Транспорт", roll: r.total, text: rowFor(LOSS_VEHICLE, r.total)?.[2] ?? "" });
    } else {
      const rider = await new Roll("1d10").evaluate();
      const beast = await new Roll("1d10").evaluate();
      rolls.push(rider, beast);
      loss.push({ who: "Наездник", roll: rider.total, text: rowFor(LOSS_MOUNT, rider.total)?.[2] ?? "" });
      loss.push({ who: "Скакун", roll: beast.total, text: rowFor(LOSS_MOUNT, beast.total)?.[3] ?? "" });
    }
  }
  return postCard({
    template: "systems/vedmak/templates/chat/control.hbs",
    data: { ...roll, title: `Управление: ${m.label}`, maneuver: MANEUVERS[cfg.maneuver]?.label ?? "", loss },
    actor, rolls, messageMode: cfg.messageMode, flags: { control: { mount: cfg.mount, success: roll.success } }
  });
}

/**
 * Таран скакуном или транспортом: по умолчанию подставляет активного скакуна актёра (`getMountState(actor)`),
 * затем открывает обычное окно атаки (Shift — сразу в окно атаки активным скакуном без промежуточного выбора).
 */
export async function ramAttack(actor, { skipDialog = false } = {}) {
  if (!actor) return null;
  const st = getMountState(actor);
  const defaultKey = st.active && MOUNTS[st.key] ? st.key : "horse";
  if (skipDialog && st.active && MOUNTS[st.key]) {
    return actor.attack({ kind: "ram", key: defaultKey }, { chargeMeters: 10 });
  }
  const options = Object.entries(MOUNTS).map(([k, m]) => {
    const customName = st.active && k === defaultKey && st.name && st.name.toLowerCase() !== m.label.toLowerCase()
      ? ` — ${esc(st.name)}`
      : "";
    return `<option value="${k}"${k === defaultKey ? " selected" : ""}>${esc(m.label)}${customName} (${m.ram})</option>`;
  }).join("");
  const activeHint = st.active
    ? `<p class="hint">Активный скакун: <b>${esc(st.name)}</b> (ПЗ ${st.hp}/${st.hpMax}, ПБ ${st.armor}${st.calm ? "" : ", в панике"}).</p>`
    : "";
  const key = await foundry.applications.api.DialogV2.wait({
    window: { title: "Таран", icon: "fa-solid fa-horse" },
    classes: ["vedmak", "vedmak-dialog"],
    content: `<div class="vedmak-roll-dialog"><div class="form-group"><label>Чем таранить</label><select name="mount">${options}</select></div>${activeHint}</div>`,
    buttons: [
      { action: "ok", label: "Далее", default: true, callback: (_e, b) => b.form.elements.mount.value },
      { action: "cancel", label: "Отмена" }
    ],
    rejectClose: false
  });
  if (!key || key === "cancel") return null;
  return actor.attack({ kind: "ram", key }, { chargeMeters: 10 });
}

/**
 * Диалог состояния скакуна (`flags.vedmak.mount`: `{ active, key, name, hp, hpMax, armor, calm }`)
 * с быстрыми кнопками проверки разделения попадания (1–4 скакун / 5–10 всадник) и паники.
 */
export async function mountStatusDialog(actor, { mount = null } = {}) {
  if (!actor) return null;
  if (!actor.isOwner && !game.user?.isGM) {
    ui.notifications?.warn?.(`Управлять скакуном «${actor.name}» может владелец или ведущий.`);
    return null;
  }
  const st = getMountState(actor, mount);
  const typeOptions = Object.entries(MOUNTS)
    .map(([k, m]) => `<option value="${k}"${k === st.key ? " selected" : ""}>${esc(m.label)}</option>`)
    .join("");
  const content = `<div class="vedmak-roll-dialog mount-status-dlg">
    <header class="dlg-head">
      <div class="dlg-ident">
        <span class="dlg-title">Скакун: ${esc(st.name)}</span>
        <span class="dlg-sub">${esc(actor.name)} · ПЗ ${st.hp}/${st.hpMax} · ПБ ${st.armor} · ${st.calm ? "Спокоен" : "В панике!"}${st.active ? "" : " · спешен"}</span>
      </div>
    </header>
    <div class="dlg-body">
      <div class="dlg-group">
        <span class="dlg-label">ПАРАМЕТРЫ СКАКУНА</span>
        <div class="dlg-row">
          <label class="num grow"><span class="cap">Имя / кличка</span><input type="text" name="name" value="${esc(st.name)}"></label>
          <label class="num"><span class="cap">Вид</span><select name="key">${typeOptions}</select></label>
        </div>
        <div class="dlg-row">
          <label class="num"><span class="cap">ПЗ тек.</span><input type="number" name="hp" value="${st.hp}" min="0" step="1"></label>
          <label class="num"><span class="cap">ПЗ макс.</span><input type="number" name="hpMax" value="${st.hpMax}" min="1" step="1"></label>
          <label class="num"><span class="cap">ПБ</span><input type="number" name="armor" value="${st.armor}" min="0" step="1"></label>
        </div>
        <div class="opt-row">
          <label class="chip"><input type="checkbox" name="active" ${st.active ? "checked" : ""}><span>Верхом (активен)</span></label>
          <label class="chip"><input type="checkbox" name="calm" ${st.calm ? "checked" : ""}><span>Спокоен</span></label>
        </div>
      </div>
      <div class="dlg-group">
        <span class="dlg-label">БОЕВЫЕ ПРОВЕРКИ СКАКУНА</span>
        <div class="dlg-row">
          <label class="num"><span class="cap">Входящий урон</span><input type="number" name="incomingDamage" value="0" min="0" step="1"></label>
          <label class="num"><span class="cap">СЛ паники</span><input type="number" name="panicDc" value="14" min="1" step="1"></label>
        </div>
        <p class="hint">Разделение попадания (1d10): 1–4 — в скакуна (списание ПЗ сверх ПБ и автобросок паники), 5–10 — во всадника.</p>
      </div>
    </div>
  </div>`;

  const readForm = btn => {
    const f = btn.form.elements;
    return {
      active: !!f.active?.checked,
      key: f.key?.value || st.key,
      name: String(f.name?.value ?? "").trim() || st.name,
      hp: Math.max(0, Number(f.hp?.value) || 0),
      hpMax: Math.max(1, Number(f.hpMax?.value) || st.hpMax),
      armor: Math.max(0, Number(f.armor?.value) || 0),
      calm: !!f.calm?.checked,
      incomingDamage: Math.max(0, Number(f.incomingDamage?.value) || 0),
      panicDc: Math.max(1, Number(f.panicDc?.value) || 14)
    };
  };

  const res = await foundry.applications.api.DialogV2.wait({
    window: { title: `Скакун: ${actor.name}`, icon: "fa-solid fa-horse" },
    classes: ["vedmak", "vedmak-dialog", "check-dialog"],
    position: { width: 490 },
    content,
    buttons: [
      { action: "save", label: "Сохранить", default: true, callback: (_e, btn) => ({ action: "save", ...readForm(btn) }) },
      { action: "hitSplit", label: "Попадание (1–4)", callback: (_e, btn) => ({ action: "hitSplit", ...readForm(btn) }) },
      { action: "panic", label: "Паника скакуна", callback: (_e, btn) => ({ action: "panic", ...readForm(btn) }) },
      { action: "cancel", label: "Закрыть" }
    ],
    rejectClose: false
  });
  if (!res || res === "cancel") return null;

  const saved = await setMountState(actor, {
    active: res.active, key: res.key, name: res.name, hp: res.hp, hpMax: res.hpMax, armor: res.armor, calm: res.calm
  }, mount);
  if (res.action === "hitSplit") {
    return rollMountHitSplit(actor, { damage: res.incomingDamage, dc: res.panicDc });
  }
  if (res.action === "panic") {
    return rollMountPanic(actor, res.panicDc);
  }
  ui.notifications?.info?.(`Скакун «${saved.name}»: ПЗ ${saved.hp}/${saved.hpMax}, ПБ ${saved.armor} (${saved.calm ? "спокоен" : "в панике"}${saved.active ? "" : ", спешен"}).`);
  return saved;
}

/**
 * Разделение попадания в верховом бою (1d10): 1–4 — попадание в скакуна, 5–10 — во всадника.
 * При попадании в скакуна списывает ПЗ скакуна с учётом его ПБ и автоматически запускает проверку паники скакуна.
 */
export async function rollMountHitSplit(actor, opts = {}) {
  if (!actor) return null;
  if (!actor.isOwner && !game.user?.isGM) {
    ui.notifications?.warn?.(`Проверку попадания по скакуну «${actor.name}» может выполнить владелец или ведущий.`);
    return null;
  }
  const mount = getMountState(actor);
  if (!mount.active && !opts.forceMount) {
    ui.notifications?.info?.(`У «${actor.name}» сейчас нет активного скакуна.`);
    return null;
  }
  let roll = null;
  let total;
  if (Number.isFinite(Number(opts.forcedRoll))) {
    total = Math.max(1, Math.min(10, Math.round(Number(opts.forcedRoll))));
  } else {
    roll = await new Roll("1d10").evaluate();
    total = roll.total;
  }
  const hitMount = total <= 4;
  const incoming = Math.max(0, Number(opts.damage ?? opts.rawDamage ?? 0) || 0);
  let dealt = 0;
  let updatedMount = mount;
  const lines = [];

  if (hitMount) {
    lines.push(`<p>Бросок <b>1d10 = ${total}</b> (1–4) — <b>попадание в скакуна</b> («${esc(mount.name)}»).</p>`);
    if (incoming > 0) {
      dealt = Math.max(0, incoming - mount.armor);
      const hpBefore = mount.hp;
      const hpAfter = Math.max(0, hpBefore - dealt);
      updatedMount = await setMountState(actor, { hp: hpAfter, ...(hpAfter <= 0 ? { active: false } : {}) });
      lines.push(
        `<p>Входящий урон <b>${incoming}</b> − ПБ скакуна <b>${mount.armor}</b> = <b>${dealt}</b> урона. `
        + `ПЗ скакуна: <b>${hpBefore} → ${hpAfter}/${updatedMount.hpMax}</b>`
        + `${hpAfter <= 0 ? " — <b>скакун повержен!</b>" : "."}</p>`
      );
    } else {
      lines.push(`<p>ПЗ скакуна: <b>${mount.hp}/${mount.hpMax}</b>, ПБ <b>${mount.armor}</b>.</p>`);
    }
  } else {
    lines.push(`<p>Бросок <b>1d10 = ${total}</b> (5–10) — <b>попадание во всадника</b> (${esc(actor.name)}).</p>`);
  }

  const actorRef = actor.token?.uuid ?? actor.uuid;
  const buttons = `<div class="card-buttons">`
    + `<button type="button" data-vedmak="mountStatus" data-actor="${esc(actorRef)}" data-fallback="${esc(actor.uuid)}">Скакун</button>`
    + (hitMount && opts.skipPanic ? `<button type="button" data-vedmak="mountPanic" data-actor="${esc(actorRef)}" data-fallback="${esc(actor.uuid)}" data-dc="${opts.dc ?? 14}">Паника (СЛ ${opts.dc ?? 14})</button>` : "")
    + `</div>`;

  const card = await postCard(actor, `Верховой бой: попадание (${hitMount ? "Скакун" : "Всадник"})`,
    `${lines.join("")}${buttons}`,
    {
      subtitle: `${actor.name} · ${updatedMount.name}`,
      icon: "fa-solid fa-horse",
      rolls: roll ? [roll] : [],
      flags: { [SYS]: { mountHitSplit: { total, hitMount, incoming, dealt, mount: updatedMount } } },
      messageMode: opts.messageMode ?? defaultMessageMode()
    });

  let panic = null;
  if (hitMount && !opts.skipPanic && updatedMount.hp > 0) {
    panic = await rollMountPanic(actor, opts.dc ?? 14, {
      reason: `Попадание по скакуну (${updatedMount.name})`,
      messageMode: opts.messageMode
    });
  }
  return { roll, total, hitMount, mount: updatedMount, incoming, dealt, panic, card };
}

/**
 * Проверка паники скакуна (Реа + Верховая езда против СЛ, по умолчанию 14).
 * При провале отмечает скакуна как в панике (`calm: false`) и автоматически бросает таблицу потери управления (`LOSS_MOUNT`).
 */
export async function rollMountPanic(actor, dc = 14, opts = {}) {
  if (!actor) return null;
  if (!actor.isOwner && !game.user?.isGM) {
    ui.notifications?.warn?.(`Проверку паники скакуна «${actor.name}» может выполнить владелец или ведущий.`);
    return null;
  }
  if (dc && typeof dc === "object") { opts = dc; dc = opts.dc ?? 14; }
  const resolvedDc = Math.max(1, Number(dc) || 14);
  const mount = getMountState(actor);
  if (!mount.active && !opts.forceMount) {
    ui.notifications?.info?.(`У «${actor.name}» сейчас нет активного скакуна.`);
    return null;
  }
  const extra = [];
  if (!mount.calm) extra.push({ label: "Скакун уже в панике", value: -2 });
  if (opts.mod) extra.push({ label: "Модификатор", value: Number(opts.mod) || 0 });
  const parts = buildSkillParts(actor, "riding", { extra });

  const roll = await performCheck({
    actor,
    title: `Паника скакуна: ${mount.name}`,
    parts,
    dc: resolvedDc,
    luck: opts.luck ?? 0,
    toChat: false
  });
  const success = !!roll.success;
  const updatedMount = await setMountState(actor, { calm: success });

  const loss = [];
  const rolls = [...(roll.rolls ?? [])];
  if (!success) {
    const rider = await new Roll("1d10").evaluate();
    const beast = await new Roll("1d10").evaluate();
    rolls.push(rider, beast);
    loss.push({ who: "Наездник", roll: rider.total, text: rowFor(LOSS_MOUNT, rider.total)?.[2] ?? "" });
    loss.push({ who: "Скакун", roll: beast.total, text: rowFor(LOSS_MOUNT, beast.total)?.[3] ?? "" });
  }

  const partsText = (roll.parts ?? [])
    .filter(p => p.always || p.value)
    .map(p => `${esc(p.label)} ${p.value >= 0 ? `+${p.value}` : `−${Math.abs(p.value)}`}`)
    .join(" · ");
  const outcomeHtml = success
    ? `<div class="outcome success">Скакун удержан под контролем (${roll.total} против СЛ ${resolvedDc})</div>`
    : `<div class="outcome failure">Паника и потеря управления (${roll.total} против СЛ ${resolvedDc})</div>`
      + loss.map(l => `<div class="fumble-note"><b>${esc(l.who)} (${l.roll}):</b> ${esc(l.text)}</div>`).join("");
  const actorRef = actor.token?.uuid ?? actor.uuid;
  const body = `${opts.reason ? `<p class="dim">${esc(opts.reason)}</p>` : ""}`
    + `${partsText ? `<p class="dim">${partsText}</p>` : ""}`
    + outcomeHtml
    + `<div class="card-buttons">`
    + `<button type="button" data-vedmak="mountStatus" data-actor="${esc(actorRef)}" data-fallback="${esc(actor.uuid)}">Скакун (${updatedMount.hp}/${updatedMount.hpMax} ПЗ)</button>`
    + (!success ? `<button type="button" data-vedmak="mountPanic" data-actor="${esc(actorRef)}" data-fallback="${esc(actor.uuid)}" data-dc="${resolvedDc}">Успокоить (СЛ ${resolvedDc})</button>` : "")
    + `</div>`;

  const card = await postCard(actor, `Паника скакуна: ${mount.name}`, body, {
    subtitle: `${actor.name} · СЛ ${resolvedDc}`,
    icon: "fa-solid fa-horse-head",
    rolls,
    flags: { [SYS]: { mountPanic: { success, dc: resolvedDc, total: roll.total, loss, mount: updatedMount } } },
    messageMode: opts.messageMode ?? defaultMessageMode()
  });
  return { roll, success, dc: resolvedDc, mount: updatedMount, loss, card };
}

const resolveMountBtnActor = (button, msg = null) => {
  const dmgTarget = msg?.flags?.[SYS]?.damage?.target;
  const defTarget = msg?.flags?.[SYS]?.defense?.defender;
  return resolveActor(button?.dataset?.actor)
    ?? resolveActor(button?.dataset?.fallback)
    ?? resolveActor(dmgTarget?.tokenUuid)
    ?? resolveActor(dmgTarget?.actorUuid)
    ?? resolveActor(defTarget?.tokenUuid)
    ?? resolveActor(defTarget?.actorUuid)
    ?? canvas?.tokens?.controlled?.[0]?.actor
    ?? game.user?.character;
};

/** Обработчик кнопки чата `data-vedmak="mountHitSplit"` (1–4 Скакун / 5–10 Всадник). */
export async function handleMountHitSplit(msg, button) {
  const actor = resolveMountBtnActor(button, msg);
  if (!actor) return ui.notifications?.warn?.("Персонаж не найден.");
  const dmgFlag = msg?.flags?.[SYS]?.damage;
  const damage = Number(button?.dataset?.damage) || Number(dmgFlag?.rawDamage ?? dmgFlag?.final ?? 0) || 0;
  return rollMountHitSplit(actor, {
    damage,
    dc: Number(button?.dataset?.dc) || 14
  });
}

let mountChatActionsRegistered = false;
function registerMountChatActions() {
  if (mountChatActionsRegistered) return;
  mountChatActionsRegistered = true;
  registerChatAction("mountStatus", async (msg, button) => {
    const actor = resolveMountBtnActor(button, msg);
    if (!actor) return ui.notifications?.warn?.("Персонаж не найден.");
    return mountStatusDialog(actor);
  });
  registerChatAction("mountHitSplit", handleMountHitSplit);
  registerChatAction("mountPanic", async (msg, button) => {
    const actor = resolveMountBtnActor(button, msg);
    if (!actor) return ui.notifications?.warn?.("Персонаж не найден.");
    return rollMountPanic(actor, Number(button?.dataset?.dc) || 14);
  });
}
registerMountChatActions();
