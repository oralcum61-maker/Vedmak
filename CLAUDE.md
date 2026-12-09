# «Ведьмак: НРИ» — система для Foundry VTT v14

Неофициальная фанатская система для настольной ролевой игры «Ведьмак» (R. Talsorian Games).
Пишется с нуля и только на русском. Главный документ проекта — **`docs/PLAN.md`**: там этапы,
что сделано, почему так решено и что перенесено на потом. Права на ассеты описаны в `README.md`.

## Где что лежит на компьютере автора

Репозиторий живёт в рабочей папке `D:\Witcher\vedmak`: корень репозитория — это корень системы.

| Путь | Что там | В репозитории? |
|---|---|---|
| `D:\Witcher\vedmak` | рабочие исходники системы | да, весь репозиторий |
| `D:\Witcher\vedmak\packs-src\*.json` | источники компендиумов | да |
| `D:\FoundryVTT-WindowsPortable-14.365\Data\systems\vedmak` | копия для игры, её делает `tools\sync-to-foundry.ps1` (robocopy `/MIR` без `.git`, `node_modules`, `packs-src`). Git там нет и быть не должно | — |
| `D:\Witcher\_notes\kornik.md` | конспект корника; «стр. N» в коде — страница русского корника | нет |
| `D:\Witcher\_tools\*.py` | генераторы `packs-src`: извлечение из PDF, значки, папки | нет |
| `D:\Witcher\_ref\` | чужие системы для сверки: TheWitcherTRPG (GPL-3.0 — **код не копировать**), Deathmarch | нет |
| `D:\Witcher\_foundry_test` | тестовый Foundry: порт 30014, мир `test-vedmak`, система там — копия репозитория, её обновляют перед каждым прогоном `run.mjs` и `freeze.mjs` (`tools/bench/lib/sync.mjs`) | нет |

Сборка компендиумов:
1. `gen_*.py` — корник;
2. `dlc_*.py` — дополнения;
3. `fix_icons.py` — значки;
4. `restructure_folders.py` — папки;
5. `node tools/build-packs.mjs` — у обоих Foundry свои копии, `packs/` репозитория они не держат. Сборщик сам применяет
   правки поверх генераторов из `tools/pack-overrides.mjs`.

**Ни `packs/`, ни `packs-src/` руками не править.** `packs-src` целиком перегенерируют скрипты `_tools`,
поэтому ручная правка пропадёт при следующем запуске. Значки меняются в `fix_icons.py`, папки — в
`restructure_folders.py`, записи — в `gen_*`/`dlc_*`/`bs_*`. Пересобранные `packs/` коммитятся вместе с `packs-src`.
Правки, которые нельзя внести в генераторы (из облака их не видно), — в `tools/pack-overrides.mjs`:
переименование (заодно в чертежах, бестиарии, генераторах и профессиях), поля и картинки, удаление, копия.
`check.mjs` проверяет компендиумы уже с этими правками.
В облачной сессии `_tools` нет, поэтому `packs-src` можно только проверять: картинки, ссылки, повторы значков.

Правки из облачной сессии доходят до игры так: коммит → `git pull` в `D:\Witcher\vedmak` →
`tools\sync-to-foundry.ps1`. `build-packs.mjs` берёт `classic-level` из Foundry по `FOUNDRY_APP`; в облаке
можно подставить заглушку с `classic-level@1` из npm (как делает сценарий «Выпуск») и собрать нужные пакеты
из готового `packs-src` — генераторы `_tools` при этом не запускаются.

## Порядок работы
1. **Перед задачей** прочитай нужный раздел `docs/PLAN.md` и очередь в 4.24 — там записано, что уже решено
   и почему.
2. **После правок** — `node tools/check.mjs` (навык `/check`). С ошибками не коммитить. Foundry грузит не исходники, а
   собранный `vedmak.bundle.mjs` (system.json → esmodules), а шаблоны — из `templates/templates-bundle.json.gz`:
   после правки кода или шаблона — `node tools/build-bundle.mjs` (собирает оба; нужен esbuild: `.ds-sync/node_modules`
   или переменная `ESBUILD`), `--check` — только сверить. Бандлы коммитятся вместе с правкой. Шаблоны браузер держит
   ещё и в IndexedDB по ключу «версия системы + `TPL_REV`» (`module/helpers.mjs`): правка шаблона без нового
   выпуска — поднять `TPL_REV`, иначе у игроков останется старый шаблон. Если правка влияет на игру,
   скажи пользователю, что открыть в Foundry для проверки: проверка не видит поведения в игре.
   На компьютере автора поведение проверяют автотесты в настоящем Foundry: `node tools/bench/run.mjs --start`
   (быстрый набор `tools/bench/scenarios`, ~3 мин; `полный` — обходы `tools/bench/sweeps`, долго). Новая возможность —
   новый сценарий с проверками `ok(условие, текст)`. Прогоны пишут только в копию системы тестового Foundry —
   репозиторий не трогают; если сервер уже работал, пакеты в копии не обновляются (перезапустить с `--start`).
   Правка того, что делает игрок (права Foundry: создать или удалить актёра, чужой документ), — ещё
   `node tools/bench/players.mjs --start`: ведущий и игрок в двух браузерах. Быстрый набор идёт одним ведущим и
   такого не видит (игрок-правитель терял людей при наборе отряда, PLAN 4.226).
   **Firefox** — браузер автора: `--browser=firefox` у `run.mjs` и `players.mjs` ведёт настоящий Firefox по WebDriver
   BiDi (`tools/bench/lib/browser.mjs`, результаты — `tools/bench/results/firefox`). Правка CSS, списков, прокрутки,
   окон — прогнать и в нём: там нет `::-webkit-scrollbar` и `appearance: base-select`. Параллельно (`--parallel=3`)
   безголовый Firefox медленный и ловит гонки по времени — упавшее перепрогнать по одному.
   Мёртвые кнопки и стили — `node tools/dead-ui.mjs` (отчёт `tools/bench/results/dead-ui.md`): `data-action` без
   обработчика, обработчики без кнопок, классы стилей, которых нет ни в шаблонах, ни в коде. `--prune` убирает
   правила с мёртвыми селекторами из `styles/*.css`; после — сверить отпечаток стилей (`style-snapshot.js`/`style-diff.mjs`).
   Окна поселения и войска — `realmPrompt`/`realmConfirm` (`module/apps/realm-dialog.mjs`) с шаблоном в
   `templates/dialog/realm/`, не строки HTML в коде листа.
   Жалоба на фризы или правка, которая может их дать (CSS с широкими селекторами, обработчики мыши, перерисовка окон), —
   `node tools/bench/freeze.mjs --start`: настоящие движения мыши и клавиатуры, длинные кадры, пересчёт стилей, А/Б без
   стилей системы и самые дорогие селекторы; отчёт — `tools/bench/results/freeze.md`. Переписывая селекторы ради
   скорости, сверяйте отпечаток стилей до и после: `tools/bench/style-snapshot.js` и `tools/bench/style-diff.mjs`.
3. **Записывай в `docs/PLAN.md` по ходу работы**, а не в самом конце: сессия переноса BS & Tobi оборвалась
   на лимите, и её итоги пришлось восстанавливать. Сделанное — разделом этапа, отложенное — в «Не сделано».
4. **Коммит по-русски**, затем отправка. Облачная сессия отправляет и в `main`: автор так попросил.
5. **До игры правка доходит** через навык `/sync` на компьютере автора: `git pull`, затем `sync-to-foundry.ps1`.

Навыки проекта (`.claude/skills/`):
- `/check` — проверки и что делать с каждой ошибкой;
- `/sync` — выгрузка в Foundry;
- `/build-packs` — порядок сборки компендиумов. `/sync` и `/build-packs` работают только на компьютере автора;
- `/release` — выпуск версии: сценарий «Выпуск» на GitHub, запуск кнопкой или тегом `vX.Y.Z`.
  Из облака теги не отправить, поэтому — кнопкой. Ссылка для установки в Foundry —
  `https://github.com/oralcum61-maker/Vedmak/releases/latest/download/system.json`.

На GitHub `tools/check.mjs` запускается сам на каждую отправку (`.github/workflows/check.yml`).
Проверки без запроса разрешены в `.claude/settings.json`.

## Принципы (из PLAN.md)
- Правила как в книге (RAW). Необязательные правила включаются переключателями в настройках.
- Всё считается автоматически, но у Мастера всегда есть ручная правка.
- Никаких зависимостей и сборки: ES-модули `.mjs`, Handlebars, CSS. Модели данных на `TypeDataModel`
  (без `template.json`), листы на `ApplicationV2`.
- Интерфейс, комментарии и коммиты — по-русски.
- Ассеты по играм принадлежат CD Projekt RED, их правила описаны в `assets/fan/О-ПРАВАХ.txt`.
  Жетоны в `assets/tokens/` раздавать нельзя: в выпуски они не входят (`tools/release.mjs`).
- **Репозиторий публичный** — так решил автор 30.09, чтобы систему можно было ставить в Foundry по ссылке.
  Не клади в него секреты, книги и конспекты книг.

## Карта кода
- `vedmak.mjs` — точка входа: `CONFIG.VEDMAK`, `game.vedmak`, регистрация листов и хуков.
- `module/config/` — справочники: параметры, навыки, бой, магия, персонаж, ремесло, эффекты, таблицы жизненного пути.
- `module/data/` — модели данных (`TypeDataModel`); `module/documents/` — классы Actor и Item.
- `module/sheets/` — листы: персонаж, чудовище, предмет, активный эффект. Лист актора перерисовывает только открытую
  вкладку (PLAN 4.34): слушатели в `_onRender` вешать через `this._listen`, тяжёлое для одной вкладки считать в
  `_preparePartContext`. Сортировка по-русски — `compareRu` из `util.mjs`, не `localeCompare`.
- `module/dice/` — проверка d10 и окна бросков. Общая часть окон — `dialog-ui.mjs`: живой пересчёт по `data-base`/`data-mod`/`data-dc`.
- `module/combat/` — атака, защита, урон, испытания, состояния, ход, словесная дуэль, верховой бой.
- `module/magic/`, `module/character/` (развитие, жизненный путь, мастер создания), `module/crafting/`, `module/apps/combat-hud.mjs`
  (худ «Медальон на цепи», стили — `styles/hud.css`, движение — `module/fx/hud-motion.mjs`).
- `templates/` — Handlebars; `styles/vedmak.css` — все стили; `lang/ru.json`. Подшаблон (`{{> …}}`)
  работает, только если его путь есть в `TEMPLATE_PATHS` в `module/helpers.mjs`.
- `module/character/race.mjs` — черты расы при появлении на листе: естественное оружие, выбор навыков гнома.
- `module/relations/` — карты отношений (PLAN 4.307, 4.311): несколько на мир в настройке `relationMaps` (прежняя
  `relationMap` читается как первая карта), правки только операциями `relationMapOp` через ведущего (`relations.mjs`),
  SVG-доска и окно — `relation-map-ui.mjs`, вкладка листа «Связи», группа «Связи» в доке экрана ведущего. Узел — актёр
  или картинка (`uuid: ""`, путь через `safeImg`).
- `module/combat/chat-actions.mjs` — реестр кнопок карточек чата (`registerChatAction`): модуль без импортов, чтобы
  регистрирующие модули не тянули боевой чат и не замыкали циклы. Общие помощники (`esc`, `signed`, `fmtNum`,
  `diceRandom`, `motionOn`, `partyActors`) — в `util.mjs`, своих копий в модулях не заводить.
- Снаряжение ведьмачьих школ («Снаряжение ведьмака»): справочник — `config/school-gear.mjs` (свойства брони, комплекты
  школ, `isWitcherWeapon`); что срабатывает на карточке защиты — `combat/school-perks.mjs`, кнопки приёмов —
  `combat/school-perk-actions.mjs`; бесплатный приём — `attack(…, { perk })`, не доп. действие.
- Мастер создания: окно — `character/wizard.mjs`, перенос итога на персонажа — `wizard-apply.mjs`, лавка —
  `wizard-shop.mjs`, стартовое снаряжение по строкам таблиц — `item-lookup.mjs`.
- `tools/build-bundle.mjs` — сборка `vedmak.bundle.mjs`; `tools/build-packs.mjs` — сборка компендиумов; `tools/check.mjs` — статические проверки;
  `tools/sync-to-foundry.ps1` — выгрузка в Foundry; `tools/release.mjs` — сборка выпуска в `dist/`;
  `tools/pack-overrides.mjs` — правки компендиумов поверх генераторов; `tools/square-icons.py` — значки из игры в квадрат.
- `module/fx/` — анимации и звуки (`fx.mjs` — хуки, `scene.mjs` — свои эффекты на PIXI, `jb2a.mjs` — Sequencer и JB2A,
  `sounds.mjs`); звуки синтезирует `tools/make-sounds.py` (numpy, scipy, ffmpeg) в `assets/sounds/` — свои, их можно раздавать.

## Дизайн
Лист оформлен в стиле «Гравюра» (PLAN 4.45; до него «тёмная сталь и золото» — 4.44, «кожа и железо» — 4.9, 4.15):
- **Шрифты:** Forum — имена, вкладки, разделы и числа (клейма, итоги, производные); IBM Plex Sans (вариативный) — текст, подписи, поля, кнопки (кнопки действий — 600 заглавными с разрядкой), цифры моноширинные. Оба лежат локально в `fonts/` подмножествами WOFF2 под именами «Vedmak Display» и «Vedmak Sans» (так требует OFL для изменённой версии); собирает их `tools/make-fonts.py` из исходных TTF google/fonts.
- **Палитра:** токены `--vd-*` в начале `styles/vedmak.css`: фон `#17181b`, пластина `#1f2024`, текст `#e2ddd0`, серебро `#f1ece0`, киноварь `#b8432c`. Акцент держится светлотой, а не цветом; латунь `--vd-brass` — только Удача.
- **Материал и свет** — слой «Гравюра» в конце `styles/vedmak.css`: выпуклое нажимают (пластины `--vd-lift`, кнопки, клейма), в утопленное вводят или читают (колодцы `--vd-sink`, поля, шкалы). Цифры клейм отлиты металлом (`--vd-metal` через `background-clip: text` — число должно быть отдельным `<b>` внутри клейма).
- **Фактуры** — серые плитки `assets/textures/*.webp` (ambientCG, CC0) со средним 50 % серого и зерно `--vd-grain`, всегда `background-blend-mode: overlay`: меняют светлоту, не цвет. Новую плитку собирать `_tools/textures.sh`, не подкрашивать.
- **Цвет по смыслу** (`--vd-accent`, `--vd-go`): сталь — проверка, киноварь — атака, фиолет — магия. Кромок слева у карточек и строк нет: исход — нитью по верху шапки, состояние — цветом клейма.
- Значок — только там, где он сам кнопка; рядом с подписью значков нет.
- **Выпадающие списки** — один шаблон `styles/core/select.css` (PLAN 4.303). В других файлах у `<select>` только раскладка
  (width, flex, margin) и размер переменными `--vd-sel-h`/`--vd-sel-fs`/`--vd-sel-px`; фон, рамку, шрифт ловит
  `check.mjs`. Раскрытый список своей плашкой (base-select) включает `module/core/select-ui.mjs`.
- **Поля ввода** — переменные `--vd-field*` (`core/engraving.css`, PLAN 4.304): фон и кромку поля задают только они или
  прозрачность, `check.mjs` ловит свои цвета. Цветные полоски по левому краю (`inset 2–4px 0 0`, `border-left: 2px solid`)
  ловит он же: состояние — кольцом `inset 0 0 0 1px` или цветом клейма.
- **Символы вместо текста** (PLAN 4.46): части брони — коваными значками (`parts/armor-part.hbs`), тип урона, хват,
  надёжность насечками, инструменты, уровень ромбами, стихии — алхимическими треугольниками (`ELEMENT_GLYPHS`),
  субстанции — знаками автора (`assets/substances`). Металл значков — градиенты `#vd-metal-ok/worn/broken`: их один раз
  на страницу ставит `injectMetalDefs` (vedmak.mjs), в шаблоны их не копировать.
- **Окна проверок и чат вычищают встроенный `<svg>`** (DialogV2 и ChatMessage чистят разметку): значки там — файлы
  `assets/glyphs/*.svg` фоном через CSS (`node tools/make-glyphs.mjs`), а не подшаблон со `<svg>`.
- **Курсоры** — 18 своих рисунков в `assets/cursors`; таблица `CURSORS` в vedmak.mjs ставит их переменными на body и
  в стили холста. Новый курсор — файл, строка в `CURSORS` и правило в разделе «Курсоры» стилей.
- Общие мелочи вкладок «Ремесло», «Магия», «Дневник» и мастера (`.cap`, `.go-btn`, `.mini`, `.lvl`) собраны правилами
  `:is(.craft-tab, .magic-tab, .bio-tab, .wizard)`; выбор без перерисовки (отбор субстанций, знак и его Вын) живёт
  свойством окна и `_listen`, а не флагом документа.

Макеты с холстов claude.ai лежат в `design/`. Всё по ним **уже сделано** в коде:

| Папка | Холст | Где в PLAN |
|---|---|---|
| `design/01-params-tab` | [Вкладка «Параметры»](https://claude.ai/artifact/HVcgTx9znhgiJZPwRcWAYK) | 4.7, 4.9 — позже заменено 4.18 |
| `design/02-roll-dialogs` | [Окно проверки — Ведьмак](https://claude.ai/artifact/4uWVPXr3warkVtZi6iEoR7) | 4.17 |
| `design/03-params-and-rail` | [Параметры и колонка листа](https://claude.ai/artifact/PSGQjMb9bbnqwcoMCjvkD6) | 4.18 |
| `design/04-combat-tab` | [Вкладка «Бой»](https://claude.ai/artifact/639jmEa5tfgT32WAjFasGA) | 4.19 |
| `design/05-gravure` | [Ведьмак: новый облик листа](https://claude.ai/artifact/U4C9XoLqYACmyGrUAsZLyX) | 4.45 |
| `design/06-tabs` | [Снаряжение, ремесло, магия, дневник, мастер и курсоры](https://claude.ai/artifact/LEfcJsPuVxDbDGDQ7oYe8a) | 4.46 |
| `design/07-dialogs` | [Окна проверок и карточки чата](https://claude.ai/artifact/5TmpWK5jDLiXMc6DMLgjPP) | 4.47 |
| `design/08-chat-medal` | [Карточки чата в духе листа: «Медальон»](https://claude.ai/artifact/6r5nKNduXpwfgnZBvmViKZ) | 4.51 |
| `design/09-scrollbar` | [Ползунок прокрутки: «Ремень»](https://claude.ai/artifact/H62zqvKRcHe4G9DhjyZn7X) | 4.52 |
| `design/10-sheet` | [Лист: колонка и вкладки одним языком](https://claude.ai/artifact/CEYi5Yk5nGp34vzELs25a8) | 4.55 |
| `design/11-hud-and-sheets` | [Худ, профессия, чудовище, окна и предмет](https://claude.ai/artifact/XKwhutWYDAHwktTe2sfHrz) | 4.58–4.62 |
| `design/12-hud-medallion` | [Худ «Медальон на цепи»](https://claude.ai/artifact/59X3SZGhChsbhRSNeiJ2nN) — живой макет, `build-artifact.mjs` | 4.163 |

В каждой папке `canvas.json` хранит раскладку холста и заметки «что было — что стало».
Файлы `*.dc.html` — артборды в формате холста: сами по себе они не открываются, им нужен `support.js` холста.
Текстуры макетов подключены как `/_blob/<id>`, их копии лежат в `design/textures/`:
`leather`, `steel`, `bronze`, `stone`.
