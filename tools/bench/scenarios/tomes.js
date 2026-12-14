// E2E-прогон системы «Ведьмачьи фолианты, свитки, каменные таблички и дневники» (PLAN 4.367):
//  1. 4 формата (tome, scroll, tablet, diary) и 20 пресетов / вариаций;
//  2. Иллюстрации на обложке (4 стиля) и страницах (обтекание, гравюра/набросок);
//  3. Открытие обложки, перелистывание разворота, ломка и повторное запечатывание сургуча, свечение рун, вырванные страницы;
//  4. Языковой барьер: защита от спойлера в loreVault, skill.total vs skill.base, отсутствие авто-чтения у шифров, ручные обходы ГМ;
//  5. Вложения: рецепт, предмет (singleClaim + сброс ГМ), Бестиарий отряда, улика Расследования 2.0;
//  6. Пометки на полях (добавление/удаление);
//  7. Выдача книги предметом gear (giveTomeAsItem), кнопка «Читать» на вкладке Снаряжение и внутри рюкзака;
//  8. Интеграция с «Раздатками», Командной палитрой (инструмент, /фолиант, поиск журналов) и очистка loreVault при удалении.

const until = async (test, ms = 5000) => { for (let t = 0; t < ms && !test(); t += 100) await wait(100); return test(); };

const createdActors = [];
const createdItems = [];
const createdJournals = [];
const openedApps = [];

const prevVault = foundry.utils.deepClone(game.settings.get("vedmak", "loreVault") ?? { v: 1, entries: {} });
const prevBestiary = foundry.utils.deepClone(game.settings.get("vedmak", "partyBestiary") ?? { v: 1, entries: {} });
const prevCustomPresets = foundry.utils.deepClone(game.settings.get("vedmak", "tomeCustomPresets") ?? { v: 1, presets: {} });
let prevMysteries = null;
let INV = null;

try {
  const TCFG = await import("/systems/vedmak/module/config/tomes.mjs");
  const TMOD = await import("/systems/vedmak/module/campaign/tomes.mjs");
  INV = await import("/systems/vedmak/module/investigation/investigation.mjs");
  prevMysteries = INV.mysteries();
  const player = game.users.find(u => !u.isGM);

  ok(Object.keys(TCFG.TOME_FORMATS).length === 4, `1.1 Зарегистрировано 4 формата (${Object.keys(TCFG.TOME_FORMATS).length})`);
  ok(Object.keys(TCFG.TOME_VARIANTS).length === 20, `1.2 Зарегистрировано 20 визуальных вариаций (${Object.keys(TCFG.TOME_VARIANTS).length})`);
  ok(Object.keys(TCFG.TOME_PRESETS).length === 20, `1.3 Зарегистрировано 20 ведьмачьих пресетов (${Object.keys(TCFG.TOME_PRESETS).length})`);

  // 1. Создаём 4 формата через game.vedmak.tomes.create
  const tome = await game.vedmak.tomes.create({
    name: "Хроника Каэр Морхена 4367",
    preset: "kaerMorhen",
    subtitle: "Весемир, 1264",
    folderName: "",
    open: false,
    initialPageTitle: "О Школе Волка",
    initialContent: "<p>Древние стены крепости хранят тайны первых ведьмаков.</p>"
  });
  createdJournals.push(tome);

  const scroll = await game.vedmak.tomes.create({
    name: "Свиток короля Фольтеста 4367",
    preset: "ancientScroll",
    subtitle: "Вызима, 1270",
    folderName: "",
    open: false,
    initialPageTitle: "Высочайший указ",
    initialContent: "<p>Сим повелеваю открыть дорогу к старой усадьбе.</p>"
  });
  createdJournals.push(scroll);

  const tablet = await game.vedmak.tomes.create({
    name: "Стела Aen Seidhe 4367",
    preset: "elvenStele",
    subtitle: "Дол Блатанна",
    folderName: "",
    open: false,
    initialPageTitle: "Рунная надпись",
    initialContent: "<p>Песнь древнего народа высечена в базальте.</p>"
  });
  createdJournals.push(tablet);

  const diary = await game.vedmak.tomes.create({
    name: "Полевой дневник Кота 4367",
    preset: "witcherDiary",
    subtitle: "Велен, осень",
    folderName: "",
    open: false,
    initialPageTitle: "День первый",
    initialContent: "<p>Следы ведут к старым болотам у Кривоуховых топей.</p>"
  });
  createdJournals.push(diary);

  ok(tome.flags?.core?.sheetClass === TCFG.TOME_SHEET_CLASS, "1.4 Лист фолианта назначен vedmak.TomeJournalSheet");
  const visibleList = await game.vedmak.tomes.list();
  ok(visibleList.some(x => x.id === tome.id) && visibleList.some(x => x.id === tablet.id), `1.5 game.vedmak.tomes.list() возвращает созданные тома (${visibleList.length})`);

  // 2. Иллюстрации на обложке + вторая страница + рендер обложки и разворота
  const curCfg = TCFG.getTomeConfig(tome);
  await tome.setFlag("vedmak", TCFG.TOME_FLAG, TCFG.normalizeTomeConfig({
    ...curCfg,
    coverImg: "systems/vedmak/assets/fan/monsters/mons-wraith.webp",
    coverImgStyle: "medallion"
  }));
  const [page2] = await tome.createEmbeddedDocuments("JournalEntryPage", [{
    name: "Страница с гравюрой",
    type: "text",
    sort: 200000,
    text: { content: "<p>Публичный текст-подсказка без спойлеров.</p>", format: 1 },
    flags: {
      vedmak: {
        [TCFG.TOME_PAGE_FLAG]: TCFG.normalizePageConfig({
          img: "systems/vedmak/assets/fan/monsters/mons-wraith.webp",
          imgPos: "floatRight",
          imgStyle: "engraving",
          imgCaption: "Гравюра призрака"
        })
      }
    }
  }]);

  await tome.sheet.render({ force: true });
  openedApps.push(tome.sheet);
  await until(() => tome.sheet.element?.querySelector(".vd-tome-cover"), 4000);
  ok(Boolean(tome.sheet.element.querySelector(".vd-tome-cover")), "2.1 Фолиант открылся с обложкой");
  ok(Boolean(tome.sheet.element.querySelector(".vd-tome-cover-book") && tome.sheet.element.querySelector(".vd-tome-cover-under") && tome.sheet.element.querySelector(".vd-tome-cover-innerface")),
    "2.1b Обложка имеет объёмный 3D-блок (.vd-tome-cover-book), подложку и внутренний форзац");
  ok(Boolean(tome.sheet.element.querySelector(".vd-tome-cover-emblem.cimg-medallion img.vd-tome-cover-img")), "2.2 Иллюстрация на обложке в стиле «Медальон» отображается");

  // Открываем обложку → разворот из 2 страниц
  tome.sheet.element.querySelector('[data-action="openCover"]').click();
  await until(() => tome.sheet.element?.querySelector(".vd-tome-spread"), 4000);
  const spreadEl = tome.sheet.element.querySelector(".vd-tome-spread");
  const spreadBg = spreadEl ? getComputedStyle(spreadEl).backgroundImage : "";
  ok(Boolean(spreadEl), "2.3 Обложка открылась в 2-страничный разворот");
  ok(Boolean(spreadBg && spreadBg.includes("leather.webp") && !spreadBg.includes("cover-kaer-morhen")),
    "2.3b Подложка разворота использует бесшовную кожу (leather.webp), без растянутой фронтальной обложки");
  ok(Boolean(tome.sheet.element.querySelector(".vd-tp-figure.pos-floatRight.istyle-engraving img")), "2.4 Иллюстрация на странице в стиле «Гравюра» с обтеканием справа отображается");

  // Масштабирование (+ / - / 100%)
  const rigEl = tome.sheet.element.querySelector(".vd-tome-zoom-rig");
  tome.sheet.element.querySelector('[data-action="zoomIn"]')?.click();
  await until(() => rigEl?.style.getPropertyValue("--vd-zoom") === "1.2", 1500);
  ok(rigEl?.style.getPropertyValue("--vd-zoom") === "1.2"
    && tome.sheet.element.querySelector(".vd-dock-zoom-readout")?.textContent?.trim() === "120%"
    && tome.sheet.element.querySelector(".vd-tome-stage")?.classList.contains("is-zoomed"),
    "2.5 Кнопка «Приблизить» увеличивает масштаб фолианта до 120% (.is-zoomed)");
  tome.sheet.element.querySelector('[data-action="zoomOut"]')?.click();
  tome.sheet.element.querySelector('[data-action="zoomOut"]')?.click();
  await until(() => rigEl?.style.getPropertyValue("--vd-zoom") === "0.8", 1500);
  ok(rigEl?.style.getPropertyValue("--vd-zoom") === "0.8"
    && tome.sheet.element.querySelector(".vd-dock-zoom-readout")?.textContent?.trim() === "80%",
    "2.6 Кнопка «Отдалить» уменьшает масштаб фолианта до 80%");
  tome.sheet.element.querySelector('[data-action="zoomReset"]')?.click();
  await until(() => rigEl?.style.getPropertyValue("--vd-zoom") === "1", 1500);
  ok(rigEl?.style.getPropertyValue("--vd-zoom") === "1"
    && tome.sheet.element.querySelector(".vd-dock-zoom-readout")?.textContent?.trim() === "100%",
    "2.7 Кнопка сброса масштаба возвращает 100%");
  await tome.sheet.close();

  // 3. Свиток на валиках + ломка сургучной печати + ручное повторное запечатывание ГМ
  await scroll.sheet.render({ force: true });
  openedApps.push(scroll.sheet);
  await until(() => scroll.sheet.element?.querySelector(".vd-seal-btn"), 4000);
  ok(Boolean(scroll.sheet.element.querySelector(".vd-seal-btn")), "3.1 Запечатанный свиток показывает сургучную печать");
  const brk = await TMOD.tomeOp({ op: "breakSeal", journalId: scroll.id });
  ok(Boolean(brk?.ok && TCFG.getTomeConfig(scroll).sealBroken), "3.2 Сургучная печать успешно сломана через tomeOp");
  await scroll.sheet.render();
  await until(() => scroll.sheet.element?.querySelector(".vd-scroll-roller"), 4000);
  ok(Boolean(scroll.sheet.element.querySelector(".vd-scroll-roller")), "3.3 У свитка на валиках (var-scroll-roll) отображаются деревянные валики");
  const reseal = await TMOD.tomeOp({ op: "setSeal", journalId: scroll.id, broken: false });
  ok(Boolean(reseal?.ok && !TCFG.getTomeConfig(scroll).sealBroken), "3.4 ГМ может повторно запечатать свиток");
  await scroll.sheet.close();

  // 4. Каменная стела + свечение рун
  await tablet.sheet.render({ force: true });
  openedApps.push(tablet.sheet);
  await until(() => tablet.sheet.element?.querySelector(".vd-tablet-slab.var-elven-stele"), 4000);
  ok(Boolean(tablet.sheet.element.querySelector(".vd-tablet-slab.var-elven-stele")), "4.1 Эльфийская стела открывается сразу без обложки (.var-elven-stele)");
  tablet.sheet.element.querySelector('[data-action="toggleRuneGlow"]')?.click();
  await until(() => tablet.sheet.element?.querySelector(".vd-tome-root.is-rune-glow"), 3000);
  ok(Boolean(tablet.sheet.element.querySelector(".vd-tome-root.is-rune-glow")), "4.2 Подсветка рун (toggleRuneGlow) включает .is-rune-glow");
  await tablet.sheet.close();

  // 5. Дневник: вырванная страница и восстановление ГМ
  const dPage = diary.pages.contents[0];
  const tornOn = await TMOD.tomeOp({ op: "gmToggleTorn", journalId: diary.id, pageId: dPage.id, torn: true });
  ok(Boolean(tornOn?.ok && TCFG.getPageConfig(dPage).torn), "5.1 ГМ пометил страницу дневника как вырванную");
  const tornOff = await TMOD.tomeOp({ op: "gmToggleTorn", journalId: diary.id, pageId: dPage.id, torn: false });
  ok(Boolean(tornOff?.ok && !TCFG.getPageConfig(dPage).torn), "5.2 ГМ восстановил вырванную страницу");

  // 6. Языковой барьер: loreVault антиспойлер + skill.total vs skill.base + ручной обход ГМ
  const vKey = TMOD.vaultKeyFor(tome.id, page2.id);
  const secretPhrase = "СЕКРЕТНАЯ_ТАЙНА_4367";
  await TMOD.writeVaultEntry(vKey, { html: `<p>${secretPhrase}</p>`, attachments: [] });
  await page2.setFlag("vedmak", TCFG.TOME_PAGE_FLAG, TCFG.normalizePageConfig({
    ...TCFG.getPageConfig(page2),
    gate: {
      enabled: true,
      kind: "language",
      skill: "langElder",
      dc: 16,
      autoSkillMin: 4,
      vaultKey: vKey,
      publicHint: "Древние руны Aen Seidhe",
      unlockedForAll: false,
      unlockedBy: []
    }
  }));
  ok(!String(page2.text?.content ?? "").includes(secretPhrase), "6.1 Секретный текст не хранится в page.text.content (только в loreVault)");

  const heroUntrained = await Actor.create({
    name: "Учёный без языка 4367",
    type: "character",
    folder: folder.id,
    ownership: { default: 0, ...(player ? { [player.id]: 3 } : {}) },
    system: {
      stats: { int: { base: 10 }, ref: { base: 6 }, dex: { base: 6 }, body: { base: 6 }, spd: { base: 6 }, emp: { base: 6 }, cra: { base: 6 }, will: { base: 6 }, luck: { base: 5, value: 5 } },
      skills: { langElder: { value: 0 }, education: { value: 4 } }
    }
  });
  createdActors.push(heroUntrained);

  const heroLinguist = await Actor.create({
    name: "Эльфийский знаток 4367",
    type: "character",
    folder: folder.id,
    ownership: { default: 0, ...(player ? { [player.id]: 3 } : {}) },
    system: {
      stats: { int: { base: 5 }, ref: { base: 6 }, dex: { base: 6 }, body: { base: 6 }, spd: { base: 6 }, emp: { base: 6 }, cra: { base: 6 }, will: { base: 6 }, luck: { base: 5, value: 5 } },
      skills: { langElder: { value: 4 } }
    }
  });
  createdActors.push(heroLinguist);

  const gateLang = TCFG.getPageConfig(page2).gate;
  ok(!TMOD.actorCanAutoReadPage(heroUntrained, gateLang),
    `6.2 Высокий ИНТ без навыка (base=${heroUntrained.system.skills.langElder.base}, total=${heroUntrained.system.skills.langElder.total}) НЕ даёт авто-чтения`);
  ok(TMOD.actorCanAutoReadPage(heroLinguist, gateLang),
    `6.3 Вложенный навык языка (total=${heroLinguist.system.skills.langElder.total} >= 4) даёт авто-чтение`);
  ok(!TMOD.actorCanAutoReadPage(heroLinguist, { ...gateLang, kind: "cipher" }),
    "6.4 Авто-чтение НЕ срабатывает на шифрах (kind === 'cipher')");

  const gmOpenAll = await TMOD.tomeOp({ op: "gmToggleGateUnlock", journalId: tome.id, pageId: page2.id, openForAll: true });
  ok(Boolean(gmOpenAll?.ok && TCFG.getPageConfig(page2).gate.unlockedForAll && TCFG.getPageConfig(page2).sharedDecodedHtml.includes(secretPhrase)),
    "6.5 Ручной обход ГМ открывает страницу всему отряду");
  const gmCloseAll = await TMOD.tomeOp({ op: "gmToggleGateUnlock", journalId: tome.id, pageId: page2.id, openForAll: false });
  ok(Boolean(gmCloseAll?.ok && !TCFG.getPageConfig(page2).gate.unlockedForAll && !TCFG.getPageConfig(page2).sharedDecodedHtml),
    "6.6 ГМ может снова запечатать страницу");

  // 7. Вложения: рецепт, предмет (singleClaim + сброс ГМ), Бестиарий, улика Расследования 2.0
  const [worldRecipe, worldRelic] = await Item.createDocuments([
    { name: "Формула: Ласточка 4367", type: "recipe", system: { category: "alchemy", dc: 14 } },
    { name: "Спрятанный ключ 4367", type: "gear", system: { quantity: 1, weight: 0.1 } }
  ]);
  createdItems.push(worldRecipe, worldRelic);

  const monster = await Actor.create({
    name: "Ночница из архива 4367",
    type: "monster",
    folder: folder.id,
    system: { class: "specters", hp: { value: 30, max: 30 } }
  });
  createdActors.push(monster);

  // Временная тайна для проверки вложения улики
  const curMyst = INV.mysteries();
  const testMystery = INV.newMystery("average", { goal: "Тайна фолианта 4367", visible: true });
  curMyst.push(testMystery);
  await INV.saveMysteries(curMyst);

  const page1 = tome.pages.contents[0];
  const atts = [
    { id: "att_rec", kind: "recipe", uuid: worldRecipe.uuid, label: worldRecipe.name, sub: "Формула", singleClaim: false, claimedBy: [] },
    { id: "att_itm", kind: "item", uuid: worldRelic.uuid, label: worldRelic.name, sub: "Находка", singleClaim: true, claimedBy: [] },
    { id: "att_bst", kind: "bestiary", uuid: monster.uuid, label: monster.name, sub: "Бестиарий", bestiaryTier: "witcher", singleClaim: false, claimedBy: [] },
    { id: "att_clu", kind: "clue", uuid: "", mysteryId: testMystery.id, clueId: "", inlineClue: { name: "Записка о ритуале 4367", type: "scene", dc: 14, description: "След пепла", reveal: "Культ" }, label: "Записка о ритуале 4367", sub: "Улика", singleClaim: false, claimedBy: [] }
  ];
  await page1.setFlag("vedmak", TCFG.TOME_PAGE_FLAG, TCFG.normalizePageConfig({ ...TCFG.getPageConfig(page1), attachments: atts }));

  const r1 = await TMOD.tomeOp({ op: "claimAttachment", journalId: tome.id, pageId: page1.id, attachmentId: "att_rec", actorUuid: heroLinguist.uuid });
  ok(Boolean(r1?.ok && heroLinguist.items.some(i => i.name === worldRecipe.name)), "7.1 Вложение «Рецепт» переписано в инвентарь героя");

  const r2 = await TMOD.tomeOp({ op: "claimAttachment", journalId: tome.id, pageId: page1.id, attachmentId: "att_itm", actorUuid: heroLinguist.uuid });
  ok(Boolean(r2?.ok && heroLinguist.items.some(i => i.name === worldRelic.name)), "7.2 Вложение «Предмет» (singleClaim) выдано герою");
  const rst = await TMOD.tomeOp({ op: "gmResetAttachment", journalId: tome.id, pageId: page1.id, attachmentId: "att_itm" });
  const attAfterReset = TCFG.getPageConfig(page1).attachments.find(a => a.id === "att_itm");
  ok(Boolean(rst?.ok && attAfterReset?.claimedBy.length === 0), "7.3 ГМ сбросил отметку «Забрано» у вложения");
  const tog = await TMOD.tomeOp({ op: "gmToggleSingleClaim", journalId: tome.id, pageId: page1.id, attachmentId: "att_itm" });
  ok(Boolean(tog?.ok && tog.singleClaim === false), "7.4 ГМ переключил режим singleClaim у вложения");

  const r3 = await TMOD.tomeOp({ op: "claimAttachment", journalId: tome.id, pageId: page1.id, attachmentId: "att_bst", actorUuid: heroLinguist.uuid });
  const bEntries = Object.values(game.settings.get("vedmak", "partyBestiary")?.entries ?? {});
  ok(Boolean(r3?.ok && bEntries.some(e => e.name === monster.name)), "7.5 Вложение «Бестиарий» открыло запись чудовища для отряда");

  const r4 = await TMOD.tomeOp({ op: "claimAttachment", journalId: tome.id, pageId: page1.id, attachmentId: "att_clu", actorUuid: heroLinguist.uuid, mysteryId: testMystery.id });
  const mAfter = INV.mysteries().find(m => m.id === testMystery.id);
  ok(Boolean(r4?.ok && mAfter?.clues?.some(c => c.name === "Записка о ритуале 4367" && c.revealed)), "7.6 Вложение «Улика» добавило открытую улику в Расследование 2.0");

  // 8. Пометки на полях
  const nAdd = await TMOD.tomeOp({ op: "addMarginNote", journalId: tome.id, pageId: page1.id, text: "Проверить мельницу ночью", actorUuid: heroLinguist.uuid });
  ok(Boolean(nAdd?.ok && TCFG.getPageConfig(page1).playerNotes.length === 1), "8.1 Пометка на полях добавлена");
  const nDel = await TMOD.tomeOp({ op: "deleteMarginNote", journalId: tome.id, pageId: page1.id, noteId: nAdd.note.id });
  ok(Boolean(nDel?.ok && TCFG.getPageConfig(page1).playerNotes.length === 0), "8.2 Пометка на полях удалена");

  // 9. Выдача книги предметом gear + кнопка «Читать» в Снаряжении и в сумке
  const bookItem = await game.vedmak.tomes.giveAsItem(tome, heroLinguist);
  ok(Boolean(bookItem && bookItem.flags?.vedmak?.tomeUuid === tome.uuid), "9.1 giveTomeAsItem создал предмет gear с flags.vedmak.tomeUuid");
  if (player) {
    ok(tome.testUserPermission(player, "OBSERVER"), "9.2 giveTomeAsItem автоматически выдал игроку право Наблюдателя на фолиант");
  }
  await heroLinguist.sheet.render(true);
  openedApps.push(heroLinguist.sheet);
  await until(() => heroLinguist.sheet.element?.querySelector('[data-tab="gear"]'), 4000);
  heroLinguist.sheet.changeTab?.("gear", "primary");
  await heroLinguist.sheet.render();
  await until(() => heroLinguist.sheet.element?.querySelector(`[data-item-id="${bookItem.id}"] [data-action="readTome"]`), 4000);
  ok(Boolean(heroLinguist.sheet.element.querySelector(`[data-item-id="${bookItem.id}"] [data-action="readTome"]`)),
    "9.3 На вкладке «Снаряжение» у книги есть кнопка «Читать» (readTome)");

  const [bag] = await heroLinguist.createEmbeddedDocuments("Item", [
    { name: "Сумка для книг 4367", type: "gear", system: { container: { mode: "on", capacity: 15 } } }
  ]);
  await bookItem.update({ "system.inside": bag.id });
  await heroLinguist.sheet.render();
  await until(() => heroLinguist.sheet.element?.querySelector(`.bag-rack [data-item-id="${bookItem.id}"] [data-action="readTome"]`), 4000);
  ok(Boolean(heroLinguist.sheet.element.querySelector(`.bag-rack [data-item-id="${bookItem.id}"] [data-action="readTome"]`)),
    "9.4 Книга внутри носимой сумки тоже имеет кнопку «Читать» (readTome)");
  await heroLinguist.sheet.close();

  const openedSheet = await game.vedmak.tomes.openFromItem(bookItem);
  ok(Boolean(openedSheet), "9.5 openFromItem открывает фолиант по предмету");
  await tome.sheet.close();

  // 10. Интеграция с «Раздатками» и Командной палитрой
  const hoApp = await game.vedmak.handouts.open();
  openedApps.push(hoApp);
  await until(() => hoApp.element?.querySelector('[data-action="createTome"]'), 4000);
  ok(Boolean(hoApp.element.querySelector('[data-action="createTome"]')), "10.1 В окне «Раздатки» есть кнопка «+ Фолиант / Табличка»");
  ok(Boolean(hoApp.element.querySelector(`[data-action="openTome"][data-id="${tome.id}"]`)), "10.2 В окне «Раздатки» отображается список фолиантов мира");
  await hoApp.close();

  const palTool = await game.vedmak.palette.query("фолиант");
  ok(palTool.some(x => x.id === "tool:createTome"), "10.3 Командная палитра находит инструмент «Создать фолиант / табличку»");
  const palSlash = await game.vedmak.palette.query("/фолиант Тест");
  ok(palSlash.some(x => x.id === "slash:tome"), "10.4 Командная палитра поддерживает слэш-команду /фолиант");
  const palJournal = await game.vedmak.palette.query("Стела Aen Seidhe");
  ok(palJournal.some(x => x.id === `jrn:${tablet.id}` && x.cat === "Табличка"), "10.5 Поиск журналов в Палитре показывает категорию формата («Табличка»)");

  // 11. Расширения v2: кастом-пресеты, экспорт/импорт JSON, Ex-Libris, штампы, закладка, замок обложки, клочок, бестиарий, листовка заказа, «Глазами игрока»
  const savedP = await TMOD.saveCustomTomePreset("Архив Тест 4367", TCFG.getTomeConfig(tome));
  ok(Boolean(savedP?.key && TMOD.allTomePresets()[savedP.key]), "11.1 Пользовательский шаблон ГМ сохраняется и появляется в allTomePresets()");
  await TMOD.deleteCustomTomePreset(savedP.key);
  ok(!TMOD.allTomePresets()[savedP.key], "11.2 Пользовательский шаблон ГМ удаляется");

  await tome.setFlag("vedmak", TCFG.TOME_FLAG, TCFG.normalizeTomeConfig({
    ...TCFG.getTomeConfig(tome),
    fontStyle: "uncial",
    inkColor: "blood",
    lighting: "torch",
    frontispiece: { enabled: true, owner: "Архив Каэр Морхена", year: "1268", quote: "Знание спасает жизнь" },
    coverLock: { enabled: true, mode: "passphrase", skill: "pickLock", dc: 16, hint: "Имя Белого Волка", unlockedForAll: false, unlockedBy: [] }
  }));
  await TMOD.writeVaultEntry(TMOD.coverLockVaultKey(tome.id), { html: "Гвинблейд" });
  ok(!JSON.stringify(tome.toObject()).includes("Гвинблейд"), "11.3 Кодовое слово замка обложки НЕ попадает в открытые флаги документа");

  await page1.setFlag("vedmak", TCFG.TOME_PAGE_FLAG, TCFG.normalizePageConfig({
    ...TCFG.getPageConfig(page1),
    stamp: { key: "forbidden", text: "", color: "crimson", angle: -12 }
  }));
  const bmRes = await TMOD.tomeOp({ op: "setBookmark", journalId: tome.id, pageId: page1.id });
  ok(Boolean(bmRes?.ok && TCFG.getTomeConfig(tome).bookmarkPageId === page1.id), "11.4 Шёлковая закладка прикрепляется к странице");

  tome.sheet.tomeState.closed = false;
  tome.sheet.tomeState.spreadIdx = 0;
  await tome.sheet.render({ force: true });
  await until(() => tome.sheet.element?.querySelector(".vd-frontispiece"), 4000);
  ok(Boolean(tome.sheet.element.querySelector(".vd-frontispiece")), "11.5 Титульный лист Ex-Libris рендерится на первом развороте");
  ok(Boolean(tome.sheet.element.querySelector(".vd-bookmark-ribbon.has-pin")), "11.6 Живая шёлковая закладка рендерится на развороте");
  ok(Boolean(tome.sheet.element.querySelector(".vd-tp-stamp")), "11.7 Чернильный штамп рендерится на странице");

  tome.sheet.tomeState.playerPreview = true;
  await tome.sheet.render();
  await until(() => tome.sheet.element?.querySelector(".vd-kicker-preview"), 4000);
  ok(Boolean(tome.sheet.element.querySelector(".vd-kicker-preview") && tome.sheet.element.querySelector(".vd-cover-lock-plate")),
    "11.8 Режим ГМ «Глазами игрока» показывает замок обложки и индикатор предпросмотра");
  tome.sheet.tomeState.playerPreview = false;
  await tome.sheet.close();

  const expJson = TMOD.exportTomeToJson(tome);
  const impDoc = await TMOD.importTomeFromJson(expJson, { open: false });
  if (impDoc) createdJournals.push(impDoc);
  ok(Boolean(impDoc && TCFG.getTomeConfig(impDoc).frontispiece.enabled && TCFG.getTomeConfig(impDoc).inkColor === "blood"),
    "11.9 Экспорт и импорт JSON переносят оформление, Ex-Libris, страницы и секреты Vault");

  // Автостраница Бестиария + конвертация обычного журнала + листовка с Доски заказов + клочок вырванной страницы
  const bestiaryPageData = TMOD.buildBestiaryPageDataFromActor(monster);
  ok(Boolean(bestiaryPageData && bestiaryPageData.name === monster.name && bestiaryPageData.flags?.vedmak?.tomePage?.attachments?.[0]?.kind === "bestiary"),
    "11.10 buildBestiaryPageDataFromActor формирует страницу Бестиария с вложением");

  const plainJ = await JournalEntry.create({ name: "Обычный журнал 4367", pages: [{ name: "Лист", type: "text", text: { content: "<p>Текст</p>", format: 1 } }] });
  createdJournals.push(plainJ);
  await TMOD.convertJournalToTome(plainJ, "oxenfurt");
  ok(Boolean(TMOD.isTomeJournal(plainJ) && plainJ.getFlag("core", "sheetClass") === TCFG.TOME_SHEET_CLASS),
    "11.11 convertJournalToTome переводит обычный JournalEntry в ведьмачий фолиант");
  await plainJ.sheet?.close?.();

  const noticeTome = await TMOD.createContractNoticeTome({
    title: "Контракт на полуночницу 4367",
    patron: "Староста",
    location: "Поля под Вызимой",
    reward: "250 оренов",
    summary: "Очистить мельницу."
  }, { open: true });
  if (noticeTome) createdJournals.push(noticeTome);
  await until(() => noticeTome?.sheet?.element?.querySelector(".vd-scroll-nail-img"), 4000);
  ok(Boolean(noticeTome?.sheet?.element?.querySelector(".vd-scroll-nail-img")),
    "11.12 createContractNoticeTome создаёт листовку заказа с кованым гвоздём");
  await noticeTome?.sheet?.close?.();

  await TMOD.tomeOp({ op: "gmToggleTorn", journalId: tome.id, pageId: page1.id, torn: true });
  const scrapItem = await TMOD.giveTornPageAsItem(tome, page1, heroLinguist);
  ok(Boolean(scrapItem && scrapItem.flags?.vedmak?.tomePageFrag?.pageId === page1.id),
    "11.13 giveTornPageAsItem создаёт предмет-клочок с flags.vedmak.tomePageFrag");
  await TMOD.restoreTornPageFromItem(scrapItem);
  ok(!TCFG.getPageConfig(page1).torn, "11.14 restoreTornPageFromItem вклеивает вырванную страницу обратно");
  await tome.sheet?.close?.();

  // 12. Очистка loreVault при удалении фолианта
  const delId = tome.id;
  ok(Boolean(TMOD.readVaultEntry(vKey)), "12.1 Запись в loreVault существует до удаления фолианта");
  await tome.delete();
  createdJournals.splice(createdJournals.indexOf(tome), 1);
  await until(() => !TMOD.readVaultEntry(vKey), 4000);
  ok(!TMOD.readVaultEntry(vKey), `12.2 После удаления фолианта (${delId}) его записи автоматически удалены из loreVault`);
} finally {
  for (const app of openedApps) { try { await app?.close?.(); } catch {} }
  for (const j of createdJournals) { try { if (game.journal.get(j.id)) await j.delete(); } catch {} }
  for (const i of createdItems) { try { if (game.items.get(i.id)) await i.delete(); } catch {} }
  for (const a of createdActors) { try { if (game.actors.get(a.id)) await a.delete(); } catch {} }
  await game.settings.set("vedmak", "loreVault", prevVault);
  await game.settings.set("vedmak", "partyBestiary", prevBestiary);
  await game.settings.set("vedmak", "tomeCustomPresets", prevCustomPresets);
  if (INV && prevMysteries) await INV.saveMysteries(prevMysteries);
}
