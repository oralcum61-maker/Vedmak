// Вкладка «Хоумрулы» и окно настройки у каждого хоумрула (PLAN 4.310): разделы окна настроек — настоящие вкладки,
// у каждого из 11 хоумрулов карточка с кнопкой «Настроить», общее окно хоумрула по паспорту (что даёт, условие,
// доп. опции, связанные окна), сохранение опций и синхронизация открытой формы настроек.
// Права игрока (окно не открывается, хоумрулы не видны) проверяет players.mjs.

const { HOMEBREW_FEATURES } = await import("/systems/vedmak/module/features/registry.mjs");
const keys = HOMEBREW_FEATURES.flatMap(f => [f.master, ...(f.subs ?? [])]).concat(["verbalDuel"]);
const orig = Object.fromEntries(keys.map(k => [k, game.settings.get("vedmak", k)]));
const until = async (fn, ms = 3000) => {
  for (let t = 0; t < ms; t += 100) { if (fn()) return true; await wait(100); }
  return !!fn();
};
const winOf = id => foundry.applications.instances.get(`vedmak-hb-${id}`);

try {
  stepName("1. Вкладка «Хоумрулы» в окне настроек");
  await game.vedmak.openSettings();
  await wait(260);
  const el = document.getElementById("settings-config");
  const sys = el.querySelector("section[data-category='system']");
  sys.querySelector(".vd-jump-btn[data-vd-jump='homebrew']").click();
  await wait(80);
  const shown = [...sys.querySelectorAll(".vd-set-group")].filter(g => !g.hidden).map(g => g.dataset.vdGroup);
  ok(shown.join() === "homebrew", `Открыта одна вкладка — «Хоумрулы» (${shown.join(", ")})`);
  const cards = [...sys.querySelectorAll(".vd-hb-card")];
  ok(cards.length === HOMEBREW_FEATURES.length, `Карточек хоумрулов: ${cards.length} из ${HOMEBREW_FEATURES.length}`);
  ok(cards.every(c => c.querySelector("button[data-hb-open]") && c.querySelector(".vd-set-row input[type='checkbox']")),
    "У каждой карточки — переключатель и кнопка «Настроить»");
  const cats = [...sys.querySelectorAll(".vd-hb-cat .vd-hb-cat-head h4")].map(h => h.textContent);
  ok(cats.length === 3, `Хоумрулы сгруппированы по разделам: ${cats.join(" · ")}`);
  ok(!sys.querySelector("[name='vedmak.peAltBlizzard'], [name='vedmak.bankInterestMode'], [name='vedmak.voResolveRecovery']"),
    "Доп. опции хоумрулов ушли из формы настроек в окна хоумрулов");
  ok(!sys.querySelector("button[data-key='vedmak.combatTechniquesMenu'], button[data-key='vedmak.huntersPathMenu']"),
    "Отдельных строк меню «Боевых приёмов» и «Пути охотника» больше нет — их открывает «Настроить»");
  ok(/включено \d+ из 11/.test(sys.querySelector(".vd-set-group[data-vd-group='homebrew'] .vd-hb-onoff")?.textContent ?? ""),
    `Подзаголовок вкладки считает включённые (${sys.querySelector(".vd-hb-onoff")?.textContent})`);

  stepName("2. Окно каждого хоумрула");
  for (const f of HOMEBREW_FEATURES) {
    if (f.id === "combatTechniques") continue;
    await game.vedmak.homebrews.open(f.id);
    await until(() => winOf(f.id)?.rendered);
    const w = winOf(f.id);
    const master = w?.element?.querySelector("input[name='masterEnabled']");
    const opts = w?.element?.querySelectorAll("[name^='opt.']").length ?? 0;
    const gives = w?.element?.querySelectorAll(".hb-gives li").length ?? 0;
    ok(!!master && master.checked === !!game.settings.get("vedmak", f.master) && opts === (f.subs?.length ?? 0) && gives >= 3,
      `Окно «${w?.title}»: переключатель, ${opts} доп. опц., «Что даёт» (${gives})`);
    await w?.close({ animate: false });
  }
  await game.vedmak.homebrews.open("combatTechniques");
  await until(() => foundry.applications.instances.get("vedmak-ct-config")?.rendered);
  ok(!!foundry.applications.instances.get("vedmak-ct-config")?.rendered, "«Боевые приёмы» открывают своё подробное окно");
  await foundry.applications.instances.get("vedmak-ct-config")?.close({ animate: false });

  stepName("3. Условие хоумрула и связанные окна");
  await game.vedmak.homebrews.open("verbalOverhaul");
  await until(() => winOf("verbalOverhaul")?.rendered);
  ok(!!winOf("verbalOverhaul").element.querySelector("input[name='req.verbalDuel']"), "У «Переработки словесного боя» в окне — условие «Словесная дуэль»");
  await winOf("verbalOverhaul").close({ animate: false });
  await game.vedmak.homebrews.open("huntersPath");
  await until(() => winOf("huntersPath")?.rendered);
  winOf("huntersPath").element.querySelector("[data-action='runAction'][data-id='huntingDc']")?.click();
  await until(() => foundry.applications.instances.get("vedmak-hunting-config")?.rendered);
  ok(!!foundry.applications.instances.get("vedmak-hunting-config")?.rendered, "Из окна «Пути охотника» открываются «Сложности охоты»");
  await foundry.applications.instances.get("vedmak-hunting-config")?.close({ animate: false });
  await winOf("huntersPath").close({ animate: false });

  stepName("4. Сохранение окна и открытая форма настроек");
  await game.settings.set("vedmak", "medicsLedger", false);
  await game.settings.set("vedmak", "medicsHideUndiagnosed", true);
  await wait(200);
  const medInput = () => sys.querySelector("input[name='vedmak.medicsLedger']");
  ok(medInput()?.checked === false, "До правки «Журнал медика» выключен и в форме настроек");
  await game.vedmak.homebrews.open("medicsLedger");
  await until(() => winOf("medicsLedger")?.rendered);
  const mw = winOf("medicsLedger");
  mw.element.querySelector("input[name='masterEnabled']").checked = true;
  mw.element.querySelector("input[name='opt.medicsHideUndiagnosed']").checked = false;
  mw.element.requestSubmit();
  await until(() => !winOf("medicsLedger")?.rendered && game.settings.get("vedmak", "medicsLedger") === true);
  ok(game.settings.get("vedmak", "medicsLedger") === true && game.settings.get("vedmak", "medicsHideUndiagnosed") === false,
    "Окно хоумрула записало главный переключатель и доп. опцию");
  await until(() => medInput()?.checked === true);
  const row = medInput()?.closest(".form-group");
  ok(medInput()?.checked === true && !row?.classList.contains("is-dirty") && el.querySelector(".vd-set-dirty")?.hidden === true,
    "Открытая форма настроек показала новое значение и не считает его несохранённой правкой");
  const card = sys.querySelector(".vd-hb-card[data-hb='medicsLedger']");
  ok(card?.classList.contains("is-active") && /0 из 1/.test(card.querySelector(".vd-hb-sum")?.textContent ?? ""),
    `Карточка «Журнала медика» обновилась (${card?.querySelector(".vd-hb-sum")?.textContent})`);

  stepName("5. «Сбросить» и связанное окно");
  await game.vedmak.homebrews.open("medicsLedger");
  await until(() => winOf("medicsLedger")?.rendered);
  winOf("medicsLedger").element.querySelector("[data-action='resetDefaults']").click();
  await until(() => game.settings.get("vedmak", "medicsHideUndiagnosed") === true);
  ok(game.settings.get("vedmak", "medicsHideUndiagnosed") === true, "«Сбросить» вернул доп. опции значения по умолчанию");
  winOf("medicsLedger").element.querySelector("[data-action='runAction'][data-id='medics']")?.click();
  await until(() => foundry.applications.instances.get("vedmak-medics-ledger")?.rendered, 4000);
  ok(!!foundry.applications.instances.get("vedmak-medics-ledger")?.rendered, "Кнопка «Журнал медика» открывает его окно");
  await foundry.applications.instances.get("vedmak-medics-ledger")?.close({ animate: false });
  await winOf("medicsLedger")?.close({ animate: false });
  if (typeof saveShot === "function") {
    await game.vedmak.homebrews.open("continentalBank");
    await until(() => winOf("continentalBank")?.rendered);
    await saveShot("homebrew-window", winOf("continentalBank").element);
    await winOf("continentalBank").close({ animate: false });
    await saveShot("homebrew-tab", el);
  }
} finally {
  for (const id of HOMEBREW_FEATURES.map(f => `vedmak-hb-${f.id}`).concat(["vedmak-ct-config", "vedmak-hunting-config", "vedmak-medics-ledger"])) {
    await foundry.applications.instances.get(id)?.close({ animate: false }).catch(() => {});
  }
  if (game.settings.sheet?.rendered) await game.settings.sheet.close({ animate: false }).catch(() => {});
  for (const [k, v] of Object.entries(orig)) {
    if (game.settings.get("vedmak", k) !== v) await game.settings.set("vedmak", k, v).catch(() => {});
  }
}
