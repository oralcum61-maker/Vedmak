// Мастер создания персонажа: загрузка индексов компендиумов и живое обновление лавки без перерисовки окна (вынесено из wizard.mjs).

import { AVAILABILITY } from "../config/items.mjs";
import { compareRu, plainText } from "../util.mjs";
import { SHOP_PAGE, SHOP_TYPES, STACKABLE_TYPES, describeShopItem } from "./wizard-shop.mjs";
import { shopTotals } from "./wizard-steps.mjs";
import { isCompendiumDocAllowed } from "../core/homebrews.mjs";

/** Расы, профессии и магия из компендиумов системы и мира. */
export async function loadWizardData() {
  const docsOf = async type => {
    const out = [];
    for (const pack of game.packs.filter(p => p.documentName === "Item")) {
      const index = await pack.getIndex({ fields: ["type"] });
      if (!index.some(i => i.type === type)) continue;
      const docs = await pack.getDocuments({ type });
      out.push(...docs);
    }
    out.push(...game.items.filter(i => i.type === type));
    return out;
  };
  const magic = [];
  for (const pack of game.packs.filter(p => p.documentName === "Item")) {
    const index = await pack.getIndex({ fields: ["type", "system.kind", "system.level", "system.danger", "system.branch", "system.staCost", "system.source.book",
      "system.element", "system.description"] });
    for (const e of index) if (e.type === "spell") magic.push({ ...e, uuid: e.uuid ?? `Compendium.${pack.collection}.Item.${e._id}` });
  }
  for (const i of game.items.filter(i => i.type === "spell")) {
    magic.push({ _id: i.id, uuid: i.uuid, name: i.name, img: i.img, type: "spell", system: i.system });
  }
  const byName = (x, y) => compareRu(x.name, y.name);
  return { races: (await docsOf("race")).sort(byName), professions: (await docsOf("profession")).sort(byName), magic };
}

/** Товары лавки: всё с ценой из компендиумов снаряжения (кроме уникального и мутагенов), с характеристиками и подкатегориями. */
export async function loadShopIndex() {
  const fields = [
    "type", "system.cost", "system.weight", "system.availability", "system.category", "system.kind",
    "system.group", "system.damage", "system.silverDamage", "system.accuracy", "system.hands",
    "system.range", "system.reliability.max", "system.isShield", "system.weightClass", "system.sp",
    "system.encumbrance", "system.toxicity", "system.effect", "system.focus", "system.description",
    "flags.vedmak"
  ];
  const out = [];
  for (const pack of game.packs.filter(p => p.documentName === "Item")) {
    const index = await pack.getIndex({ fields });
    for (const e of index) {
      if (!isCompendiumDocAllowed(e, { filterReplaced: true })) continue;
      if (!SHOP_TYPES[e.type] || !(Number(e.system?.cost) > 0) || e.system?.availability === "unique") continue;
      if (e.type === "alchemical" && e.system?.kind === "mutagen") continue;
      const sys = e.system ?? {};
      const weight = Math.round((Number(sys.weight) || 0) * 100) / 100;
      const { sub, subLabel, meta } = describeShopItem(e.type, sys, weight);
      const avail = AVAILABILITY[sys.availability]?.label ?? "";
      const desc = plainText(sys.effect || sys.description || "").slice(0, 260);
      const search = `${e.name} ${subLabel} ${meta} ${desc}`.toLowerCase().replace(/ё/g, "е");
      out.push({
        uuid: e.uuid ?? `Compendium.${pack.collection}.Item.${e._id}`,
        name: e.name, img: e.img, type: e.type, cost: Number(sys.cost), weight,
        cat: SHOP_TYPES[e.type], sub, subLabel, meta, avail, desc, search,
        stackable: STACKABLE_TYPES.includes(e.type)
      });
    }
  }
  out.sort((a, b) => compareRu(a.name, b.name));
  return out;
}

/** Отбор и сортировка товаров лавки по текущему фильтру. */
export function filteredShopItems(items, ui, left) {
  const q = ui.query.trim().toLowerCase().replace(/ё/g, "е");
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  const list = items.filter(x => {
    if (ui.cat && x.cat !== ui.cat) return false;
    if (ui.sub && x.sub !== ui.sub) return false;
    if (ui.afford && x.cost > left) return false;
    if (terms.length && !terms.every(t => x.search.includes(t))) return false;
    return true;
  });
  if (ui.sort === "cheap") list.sort((a, b) => a.cost - b.cost || compareRu(a.name, b.name));
  else if (ui.sort === "dear") list.sort((a, b) => b.cost - a.cost || compareRu(a.name, b.name));
  else list.sort((a, b) => compareRu(a.name, b.name));
  return list;
}

/** Отрисовать подкатегории выбранного раздела лавки и привязать щелчки. */
export function renderShopSubcats(element, items, ui, onPick) {
  const box = element?.querySelector("[data-shop-subcats]");
  if (!box) return;
  if (!ui.cat) { box.innerHTML = ""; box.hidden = true; return; }
  const map = new Map();
  for (const x of items) {
    if (x.cat !== ui.cat || !x.sub) continue;
    const rec = map.get(x.sub) ?? { sub: x.sub, label: x.subLabel, count: 0 };
    rec.count += 1;
    map.set(x.sub, rec);
  }
  const list = [...map.values()].sort((a, b) => compareRu(a.label, b.label));
  if (list.length <= 1) { box.innerHTML = ""; box.hidden = true; return; }
  const esc = v => foundry.utils.escapeHTML(String(v ?? ""));
  box.hidden = false;
  box.innerHTML = `<button type="button" class="shop-sub${!ui.sub ? " on" : ""}" data-shop-sub="">Все</button>`
    + list.map(s => `<button type="button" class="shop-sub${ui.sub === s.sub ? " on" : ""}" data-shop-sub="${esc(s.sub)}">${esc(s.label)} <em>${s.count}</em></button>`).join("");
  for (const btn of box.querySelectorAll("[data-shop-sub]")) {
    btn.addEventListener("click", () => {
      ui.sub = btn.dataset.shopSub ?? "";
      ui.limit = SHOP_PAGE;
      for (const b of box.querySelectorAll("[data-shop-sub]")) b.classList.toggle("on", b === btn);
      onPick();
    });
  }
}

/** Отрисовать список товаров лавки с сохранением прокрутки. */
export function renderShopResults(element, { items, ui, wiz, race, lp, keepScroll = false }) {
  const box = element?.querySelector("[data-shop-results]");
  if (!box) return;
  const prevScroll = keepScroll ? box.scrollTop : 0;
  const left = shopTotals(wiz, race, lp).left;
  const all = filteredShopItems(items, ui, left);
  const hits = all.slice(0, ui.limit);
  const more = all.length - hits.length;
  const inCart = new Map(wiz.shop.map(x => [x.uuid, x.qty]));
  const esc = v => foundry.utils.escapeHTML(String(v ?? ""));

  const countEl = element?.querySelector("[data-shop-found]");
  if (countEl) countEl.textContent = `Найдено: ${all.length}`;
  const clearQ = element?.querySelector("[data-shop-clear-q]");
  if (clearQ) clearQ.hidden = !ui.query;

  if (!hits.length) {
    box.innerHTML = `<p class="hint shop-empty">${ui.afford && left <= 0
      ? "Кроны закончились — снимите фильтр «По карману» или уберите лишнее из корзины."
      : "Ничего не нашлось — измените запрос или фильтр."}</p>`;
    return;
  }

  box.innerHTML = hits.map(x => {
    const qty = inCart.get(x.uuid) ?? 0;
    const dear = x.cost > left;
    const tip = [
      `${x.name} — ${x.cost} крон${dear ? " (не хватает крон)" : ""}`,
      x.meta,
      x.avail ? `Доступность: ${x.avail}` : "",
      x.desc
    ].filter(Boolean).join("\n");
    return `<div class="shop-row${dear ? " dear" : ""}${qty ? " in-cart" : ""}">
      <button type="button" class="shop-item" data-action="shopAdd" data-uuid="${esc(x.uuid)}" data-tooltip="${esc(tip)}">
        <img src="${esc(x.img)}" alt="" loading="lazy">
        <span class="shop-info">
          <span class="nm">${esc(x.name)}</span>
          ${x.meta ? `<span class="shop-meta">${esc(x.meta)}</span>` : ""}
        </span>
        ${qty ? `<span class="shop-badge" title="Уже в корзине">×${qty}</span>` : ""}
        <b class="shop-price">${x.cost}</b>
      </button>
      ${x.stackable ? `<button type="button" class="shop-act x5" data-action="shopAdd" data-uuid="${esc(x.uuid)}" data-step="5" data-tooltip="Добавить сразу 5 шт. (${x.cost * 5} кр.)">+5</button>` : ""}
      <button type="button" class="shop-act eye" data-action="inspectItem" data-uuid="${esc(x.uuid)}" data-tooltip="Открыть карточку предмета"><i class="fa-solid fa-eye"></i></button>
    </div>`;
  }).join("") + (more > 0 ? `<button type="button" class="shop-more" data-action="shopMore">Показать ещё (осталось ${more})</button>` : "");

  if (keepScroll) box.scrollTop = prevScroll;
}

/** Обновить корзину, бюджет, вес, подвал и каталог на месте — без полной перерисовки и без сброса прокрутки. */
export function updateShopUi(element, { items, ui, wiz, race, lp, validation }) {
  const t = shopTotals(wiz, race, lp);
  const over = t.left < 0;
  const pct = t.budget > 0 ? Math.min(100, Math.round((t.spent / t.budget) * 100)) : 0;
  const esc = v => foundry.utils.escapeHTML(String(v ?? ""));

  const bud = element?.querySelector("[data-shop-budget]");
  if (bud) {
    bud.classList.toggle("off", over);
    bud.innerHTML = `осталось <b>${t.left}</b> из ${t.budget} крон`;
  }
  const bar = element?.querySelector("[data-shop-bar]");
  if (bar) {
    bar.style.width = `${pct}%`;
    bar.classList.toggle("over", over);
  }
  const wt = element?.querySelector("[data-shop-weight]");
  if (wt) {
    wt.classList.toggle("off", t.maxWeight > 0 && t.weight > t.maxWeight);
    wt.innerHTML = `Вес покупок: <b>${t.weight}</b> / ${t.maxWeight} кг`;
  }
  const bHead = element?.querySelector("[data-shop-basket-head]");
  if (bHead) {
    bHead.innerHTML = `<span class="cap">Корзина${t.count ? ` · ${t.count} шт. · ${t.spent} кр.` : ""}</span>`
      + (wiz.shop.length ? `<button type="button" class="shop-clear" data-action="shopClear" data-tooltip="Убрать всё из корзины">Очистить</button>` : "");
  }
  const bList = element?.querySelector("[data-shop-basket]");
  if (bList) {
    bList.innerHTML = wiz.shop.length ? wiz.shop.map(x => `<div class="shop-line">
      <img src="${esc(x.img)}" alt="">
      <a class="nm" data-action="inspectItem" data-uuid="${esc(x.uuid)}" data-tooltip="Открыть карточку">${esc(x.name)}</a>
      <span class="qty">
        <a class="mini" data-action="shopQty" data-uuid="${esc(x.uuid)}" data-step="-1" aria-label="Меньше"><i class="fa-solid fa-minus"></i></a>
        <b>${x.qty}</b>
        <a class="mini" data-action="shopQty" data-uuid="${esc(x.uuid)}" data-step="1" aria-label="Больше"><i class="fa-solid fa-plus"></i></a>
      </span>
      <span class="sum">${x.cost * x.qty}</span>
      <a class="mini del" data-action="shopRemove" data-uuid="${esc(x.uuid)}" data-tooltip="Убрать из корзины"><i class="fa-solid fa-trash"></i></a>
    </div>`).join("") : `<div class="shop-basket-empty"><i class="fa-solid fa-bag-shopping"></i><p>Корзина пуста.<br>Нажмите на товар слева, чтобы добавить его, или на <i class="fa-solid fa-eye"></i> для просмотра карточки.</p></div>`;
  }

  // Обновить подвал и вешку шага «Снаряжение» без полной перерисовки
  const problem = validation.gear;
  const footer = element?.querySelector(".wizard-footer");
  const statusEl = footer?.firstElementChild;
  if (statusEl) {
    if (problem) {
      statusEl.className = "problem";
      statusEl.textContent = problem;
    } else {
      statusEl.className = "ok";
      statusEl.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i>Шаг заполнен`;
    }
  }
  const wp = element?.querySelector('.wp[data-step="gear"]');
  if (wp) {
    wp.classList.toggle("problem", !!problem);
    wp.classList.toggle("done", !problem);
    const note = wp.querySelector(".wp-note");
    if (note) note.textContent = problem ?? "готово";
  }

  renderShopResults(element, { items, ui, wiz, race, lp, keepScroll: true });
}
