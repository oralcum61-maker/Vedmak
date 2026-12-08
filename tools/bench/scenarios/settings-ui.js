// Проверка улучшенного окна настроек Foundry (#settings-config) и кнопки быстрого входа в боковой панели.

const origCt = game.settings.get("vedmak", "combatTechniques");

try {
  stepName("1. Боковая панель «Настройки» и быстрый вход");
  await ui.sidebar.changeTab("settings", "primary");
  await wait(120);
  const sysQuickBtn = document.querySelector("#settings section.settings button.vd-open-sys-settings");
  ok(!!sysQuickBtn, "В боковой панели «Настройки» есть кнопка быстрого входа «Настройки «Ведьмак: НРИ»»");

  stepName("2. Открытие окна настроек сразу на вкладке системы");
  const app = await game.vedmak.openSettings();
  await wait(220);
  const el = document.getElementById("settings-config");
  ok(!!el && el.classList.contains("vd-settings"), "Окно #settings-config получило класс .vd-settings");
  ok(el.getBoundingClientRect().width >= 780, `Комфортная ширина окна настроек (${Math.round(el.getBoundingClientRect().width)} px)`);

  const sysTab = el.querySelector("section[data-category='system']");
  ok(!!sysTab && sysTab.classList.contains("active"), "Вкладка «Ведьмак: НРИ» активна сразу после openSettings()");
  ok(!!sysTab.querySelector(".vd-set-hero") && !!sysTab.querySelector(".vd-set-tabs"), "Отрисованы шапка системы и вкладки разделов");

  const groups = [...sysTab.querySelectorAll(".vd-set-group")];
  ok(groups.length >= 8, `Настройки системы разбиты по тематическим разделам (${groups.length})`);
  const shownGroups = () => [...sysTab.querySelectorAll(".vd-set-group")].filter(g => !g.hidden);
  ok(shownGroups().length === 1, `Разделы — настоящие вкладки: открыт ровно один (${shownGroups().map(g => g.dataset.vdGroup).join(", ")})`);
  const tabBtn = id => sysTab.querySelector(`.vd-jump-btn[data-vd-jump='${id}']`);
  ok(!!tabBtn("homebrew") && tabBtn("homebrew").textContent.trim() === "Хоумрулы", "Есть вкладка «Хоумрулы»");
  tabBtn("combat").click();
  await wait(60);
  ok(shownGroups().length === 1 && shownGroups()[0].dataset.vdGroup === "combat" && tabBtn("combat").classList.contains("active"),
    "Щелчок по вкладке «Бой» показывает только раздел «Бой»");
  tabBtn("homebrew").click();
  await wait(60);
  ok(shownGroups().length === 1 && shownGroups()[0].dataset.vdGroup === "homebrew", "Щелчок по «Хоумрулы» открывает вкладку хоумрулов");

  const spotlight = sysTab.querySelector(".vd-hb-card[data-hb='combatTechniques']");
  ok(!!spotlight && !!spotlight.querySelector("input[name='vedmak.combatTechniques']") && !!spotlight.querySelector("button[data-hb-open='combatTechniques']"),
    "Карточка «Боевых приёмов» объединяет переключатель и кнопку «Настроить»");

  const switches = sysTab.querySelectorAll("input[type='checkbox'].vd-switch");
  ok(switches.length >= 20, `Булевы настройки оформлены коваными тумблерами (${switches.length})`);

  const rangePills = [...sysTab.querySelectorAll(".vd-range-pill")].map(p => p.textContent.trim());
  ok(rangePills.length >= 4 && rangePills.every(t => t.endsWith("%")), `Ползунки показывают живые проценты (${rangePills.join(", ")})`);

  stepName("3. Фильтр Мир/Клиент, поиск и трекер изменений");
  const clientBtn = sysTab.querySelector("[data-vd-scope-filter='client']");
  const allBtn = sysTab.querySelector("[data-vd-scope-filter='all']");
  ok(!!clientBtn && !!allBtn, "Для ведущего отображается переключатель фильтра Все/Мир/Клиент");
  clientBtn.click();
  await wait(80);
  const worldVisible = [...sysTab.querySelectorAll(".form-group[data-vd-scope='world']")].filter(g => !g.classList.contains("vd-scope-hidden")).length;
  const clientVisible = [...sysTab.querySelectorAll(".form-group[data-vd-scope='client']")].filter(g => !g.classList.contains("vd-scope-hidden")).length;
  ok(worldVisible === 0 && clientVisible > 0, `Фильтр «Клиент» скрыл настройки мира (мир=${worldVisible}, клиент=${clientVisible})`);
  allBtn.click();
  await wait(80);

  // Поиск по слову «адреналин» (совпадает в «Правила» и в подсказке «Бой: урон сразу» — должно остаться ровно 2 из 7 разделов)
  const search = el.querySelector("aside input[type='search']");
  search.value = "адреналин";
  search.dispatchEvent(new Event("input", { bubbles: true }));
  await wait(320);
  const visibleGroupsAfterSearch = [...sysTab.querySelectorAll(".vd-set-group")].filter(g => !g.hidden).length;
  ok(visibleGroupsAfterSearch === 2, `Поиск «адреналин» показал совпадения из всех вкладок — ровно 2 раздела (${visibleGroupsAfterSearch})`);
  el.querySelector("aside .vd-search-clear")?.click();
  await wait(320);
  ok(shownGroups().length === 1 && shownGroups()[0].dataset.vdGroup === "homebrew", "Очистка поиска вернула открытую вкладку «Хоумрулы»");

  // Трекер несохранённых правок
  const ctInput = sysTab.querySelector("input[name='vedmak.combatTechniques']");
  const dirtyBadge = el.querySelector(".vd-set-dirty");
  const submitBtn = el.querySelector(".main > footer button[type='submit']");
  ok(dirtyBadge?.hidden === true, "До правок индикатор несохранённых изменений скрыт");
  ctInput.checked = !ctInput.checked;
  ctInput.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(80);
  ok(dirtyBadge?.hidden === false && submitBtn?.classList.contains("is-dirty"), "После правки появился индикатор изменений и подсветилась кнопка сохранения");
  ok(spotlight.classList.contains("is-active") === ctInput.checked, "Статус парной карточки «Боевых приёмов» обновился мгновенно");
  // Вернём чекбокс обратно
  ctInput.checked = origCt;
  ctInput.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(60);
  ok(dirtyBadge?.hidden === true, "После возврата значения индикатор изменений снова скрыт");

  stepName("4. Вкладка «Основные» и подменю модулей");
  app.changeTab("core", "categories");
  await wait(120);
  const coreRows = el.querySelectorAll("section[data-category='core'] .form-group.vd-set-row").length;
  ok(coreRows > 5, `Вкладка «Основные» оформлена в едином стиле (${coreRows} строк)`);

  await app.close({ animate: false });
} finally {
  if (game.settings.sheet?.rendered) await game.settings.sheet.close({ animate: false }).catch(() => {});
}
