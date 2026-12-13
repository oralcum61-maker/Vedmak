# Witcher Tomes, Scrolls & Runic Tablets Implementation Plan

> **For agentic workers:** Implementing approved design spec task-by-task with verification after each cohesive deliverable.

**Goal:** Build a native Foundry v14 lazy `JournalEntry` sheet (`TomeJournalSheet`) inside `vedmak` delivering 4 Heavy Lore-inspired tactile Witcher artifact formats (`tome`, `scroll`, `tablet`, `diary`) with CSS 3D animations, 12 presets, 4 bespoke lightweight WebP textures, anti-spoiler `loreVault`, Witcher language/cipher decoding (unlimited retries + full GM manual overrides), interactive page attachments (recipes/spells/physical items/bestiary/clues), player margin notes, inventory item binding (`readTome`), and GM "Put on Table" broadcast.

**Architecture:** Thin lazy wrapper (`module/sheets/tome-sheet.mjs`) registers `JournalEntry` sheet with `makeDefault: false` so startup JS/CSS cost is 0 KB. Heavy rendering/editing lives in `tome-sheet-impl.mjs` + `styles/tome-sheet.css` (bundled into `vedmak-rare.min.css`). Config/presets/SVG hardware/rune scrambler live in `module/config/tomes.mjs`. Vault, socket ops (`vedmakTomeOp`), broadcasts (`vedmakTomeShow`), creation helpers, and inventory item linking live in `module/campaign/tomes.mjs`.

**Tech Stack:** Foundry VTT v14 `DocumentSheetV2` + `HandlebarsApplicationMixin`, CSS 3D (`perspective`, `rotateY`) + `@container` queries + `@media (prefers-reduced-motion: no-preference)`, inline SVG wax seals/clasps/corners, WebP textures, `vedmak` sockets (`asGM`, `registerLazyGMHandler`, `verifiedCheckTotal`, `setWorldSetting`).

**Spec:** `d:\Witcher\vedmak\docs\superpowers\specs\2026-12-13-witcher-tomes-design.md`

## Global Constraints
- `makeDefault: false` on `JournalEntry` sheet registration — default Foundry journals and compendiums stay untouched.
- Startup bundle impact = 0 KB: `tome-sheet.mjs` is thin lazy wrapper; `tome-sheet.css` goes strictly into `vedmak-rare.min.css` in `tools/build-bundle.mjs`.
- `<select>` styling strictly forbidden outside `styles/core/select.css` (verified by `check.mjs`).
- Every `.hbs` template registered in `TEMPLATE_PATHS` (`module/helpers.mjs`).
- `async _onRender(context, options)` MUST `await super._onRender(context, options)` and re-enable safe controls for `!this.isEditable` Observer players.
- No artificial daily lockout on failed decode rolls; GM has 1-click manual overrides for every lock/seal/tear/attachment.
- Language auto-read checks `skill.total >= autoSkillMin` (invested skill rank, NOT `skill.base`) and applies ONLY to `gate.kind === "language"`.

## Review Focus
1. **Observer player opening closed/sealed/gated Tome:** Can open cover, flip pages, crack wax seal, read auto-decoded language or roll to decode, claim attachments, and add margin notes — without Foundry disabling interactive buttons or throwing permission errors.
2. **Untrained PC (`INT 8`, `langElder.total = 0`):** Does NOT auto-read an Elder Speech page (`autoSkillMin: 6`); sees scrambled Elder runes and decode button; plaintext is absent from `page.text.content` and DOM.
3. **Physical `item` attachment double-claim race:** Two players clicking simultaneously cannot duplicate the item (`serialKey` + `singleClaim: true`), while GM can reset/toggle single-claim anytime.
4. **Switching existing `JournalEntry` (with 0 pages or many pages, or image pages) to `TomeJournalSheet`:** Renders gracefully without crashing when `flags.vedmak.tome` is absent or `pages.size === 0`.
5. **Narrow window (`< 780px`) & `prefers-reduced-motion: reduce`:** 2-page spread collapses cleanly to 1-page view via `@container`, and page flip completes immediately without hanging on `animationend`.

---

### Task 1: Bespoke Lightweight Textures (`assets/textures/tomes/`)
**Files:**
- Create: `assets/textures/tomes/{cover-leather-dark,parchment-aged,slate-tablet,sandstone-clay}.webp`
- Steps:
  - [x] Generate `cover-leather-dark.png` and `parchment-aged.png` via `image-generator`.
  - [ ] Generate `slate-tablet.png` and `sandstone-clay.png` via `image-generator`.
  - [ ] Convert all 4 to optimized WebP (`~512x512`, quality 78–82, `< 45 KB` each) and delete raw `.png` files.

### Task 2: Config, Presets, SVG Seals/Hardware & Rune Scrambler (`module/config/tomes.mjs`)
**Files:**
- Create: `module/config/tomes.mjs`
**Interfaces:**
- Produces: `TOME_FORMATS`, `TOME_MATERIALS`, `TOME_PAPERS`, `TOME_CLASPS`, `TOME_SEAL_CRESTS`, `TOME_SEAL_COLORS`, `TOME_BOOKMARK_COLORS`, `TOME_WEAR_LAYERS`, `TOME_GATE_KINDS`, `TOME_PRESETS`, `defaultTomeConfig(presetKey)`, `defaultPageConfig()`, `getTomeConfig(journal)`, `getPageConfig(page)`, `sealSvg(crestKey, colorKey, broken)`, `claspSvg(claspKey)`, `scrambleToRunes(text, kind, seed)`, `normalizeTomeConfig(raw)`, `normalizePageConfig(raw)`.

### Task 3: Vault, Socket Ops, Creation, Attachments & Item Binding (`module/campaign/tomes.mjs` + `world-settings.mjs` + `sockets.mjs`)
**Files:**
- Create: `module/campaign/tomes.mjs`
- Modify: `module/core/world-settings.mjs` (register `loreVault` setting `{ scope: "world", config: false, type: Object, default: { v: 1, entries: {} } }`)
- Modify: `module/core/sockets.mjs` (add `"loreVault"` to `SAFE_WORLD_SETTINGS`)
**Interfaces:**
- Consumes: `module/config/tomes.mjs`, `module/core/sockets.mjs`, `module/campaign/party-bestiary.mjs`, `module/investigation/investigation.mjs`, `module/config/skills.mjs`.
- Produces: `registerTomes()`, `createWitcherTome(opts)`, `openCreateTomeDialog()`, `showTomeToPlayers(journal, opts)`, `giveTomeAsItem(journal, actor)`, `openTomeFromItem(item)`, `isTomeJournal(doc)`, `actorCanAutoReadPage(actor, gate)`, `readVaultEntry(key)`, `writeVaultEntry(key, html)`, `deleteVaultEntry(key)`, `tomeOp(payload)`, `handleTomeShowBroadcast(data, senderId)`.
- GM Socket actions inside `vedmakTomeOp`: `breakSeal`, `setSeal`, `readVault`, `unlockPage`, `gmToggleGateUnlock`, `gmToggleTorn`, `addMarginNote`, `deleteMarginNote`, `claimAttachment`, `gmResetAttachment`, `gmToggleSingleClaim`.

### Task 4: Lazy Sheet Wrapper, Implementation, Templates & CSS 3D Styling
**Files:**
- Create: `module/sheets/tome-sheet.mjs` (thin wrapper, exact action + lifecycle parity with `tome-sheet-impl.mjs`)
- Create: `module/sheets/tome-sheet-impl.mjs` (full spread/scroll/tablet/diary rendering, CSS 3D flip with `getAnimations()` reduced-motion safety, GM live edit drawer + ProseMirror/page editor, drag-and-drop attachments, GM manual overrides, Observer button re-enabling)
- Create: `templates/journal/tome-sheet.hbs`
- Create: `styles/tome-sheet.css`
- Modify: `module/helpers.mjs` (register `systems/vedmak/templates/journal/tome-sheet.hbs` in `TEMPLATE_PATHS`)
- Modify: `tools/build-bundle.mjs` (add `"tome-sheet.css"` to `vedmak-rare.min.css`)
- Modify: `lang/ru.json` (add `"VEDMAK.SheetTome": "Ведьмачий фолиант / табличка"`)

### Task 5: System Entry Points & Integrations
**Files:**
- Modify: `vedmak.mjs` (register `TomeJournalSheet` with `makeDefault: false`, expose `game.vedmak.tomes = tomesLazyApi`, call `registerTomesUiLazy()`)
- Modify: `module/apps/lazy-ui.mjs` (`tomesLazyApi`, `registerTomesUiLazy()`: `+ Фолиант` in Journal Directory, `registerLazyGMHandler("vedmakTomeOp", ...)`, `registerBroadcast("vedmakTomeShow", ...)` with GM `senderId` guard, cleanup hooks `deleteJournalEntry`/`deleteJournalEntryPage`)
- Modify: `module/apps/handouts-spotlight.mjs` & `templates/apps/handouts-spotlight.hbs` (button to create multi-page Witcher Tome / list existing Tomes)
- Modify: `module/apps/command-palette.mjs` (tool entry + `/фолиант` / `/tome` GM slash command + Tome icon/subtitle in journal search)
- Modify: `module/sheets/base/gear-magic-context.mjs`, `templates/actor/tab-gear.hbs`, `module/sheets/actor-sheet-base.mjs`, `module/sheets/item-sheet.mjs` (`readTome` button on gear items linked via `flags.vedmak.tomeUuid` + drag-and-drop Journal onto Item sheet to bind!)

### Task 6: Build, Static Check, Live E2E (`tomes.js`), 2-Client Test, Visual Inspection & Graphify
**Files:**
- Create: `tools/bench/scenarios/tomes.js`
- Verify: `node tools/build-bundle.mjs; node tools/check.mjs` (0 errors)
- Verify: `node tools/bench/run.mjs --start tomes` (100% pass, 0 errors)
- Verify: 2-client GM + Player check (anti-spoiler, `skill.total` language gate, unlimited retry + GM override, seal crack, single-claim item attachment, margin note)
- Verify: Live screenshots of all 4 formats (`tome` cover + spread, `scroll` sealed + unrolled, `tablet` with runes, `diary` with torn page) inspected via `read_file`!
- Sync to Foundry, update `architecture-map.md`, refresh Graphify (`update-graphify.ps1`).
