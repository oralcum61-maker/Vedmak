// Проверки двумя клиентами: ведущий и игрок — два безголовых Edge в тестовом мире (PLAN 4.226).
// Ловят то, чего не видит быстрый набор (он идёт одним ведущим): права Foundry у игрока. Игрок-правитель набирал отряд
// и распускал его — актёров создавать и удалять Foundry игроку не даёт, люди списывались или удваивались.
//
//   node tools/bench/players.mjs          — сервер должен работать на VD_PORT (как у run.mjs)
//   node tools/bench/players.mjs --start  — поднять тестовый Foundry самому и остановить после
//   node tools/bench/players.mjs --start --browser=firefox — ведущий и игрок в Firefox
//
// Пути — как у run.mjs (VD_FOUNDRY, VD_DATA, VD_NODE, VD_EDGE, VD_PORT, VD_WORLD, VD_USER); игрок — VD_PLAYER
// (пользователь мира с ролью игрока и пустым паролем). Живой мир пользователя не используется.

import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { syncSystem } from "./lib/sync.mjs";
import { openClient, sleep } from "./lib/cdp.mjs";
import { browserFromArgs, BROWSER_LABEL } from "./lib/browser.mjs";

const env = (k, d) => process.env[k] || d;
const CFG = {
  foundry: env("VD_FOUNDRY", "D:/FoundryVTT-WindowsPortable-14.365/App/resources/app"),
  data: env("VD_DATA", "D:/Witcher/_foundry_test"),
  node: env("VD_NODE", "D:/New Folder/node.exe"),
  edge: env("VD_EDGE", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"),
  port: Number(env("VD_PORT", 30014)),
  world: env("VD_WORLD", "test-vedmak"),
  gm: env("VD_USER", "iRVlIbuaU0okU3Ky"),
  player: env("VD_PLAYER", "USl6aWmmccLzLSKJ")
};
const URL = `http://localhost:${CFG.port}`;
const up = async () => { try { return (await fetch(`${URL}/join`)).ok; } catch { return false; } };

let server = null;
if (!(await up())) {
  if (!process.argv.includes("--start")) { console.error(`Тестовый Foundry не отвечает на ${URL}. Запустите с --start.`); process.exit(2); }
  syncSystem(CFG.data, { packs: true });
  rmSync(join(CFG.data, "Config/options.json.lock"), { recursive: true, force: true });
  server = spawn(CFG.node, ["main.mjs", `--dataPath=${CFG.data}`, `--port=${CFG.port}`, "--noupnp", "--noupdate", `--world=${CFG.world}`],
    { cwd: CFG.foundry, stdio: "ignore" });
  for (let i = 0; i < 120 && !(await up()); i++) await sleep(1000);
} else syncSystem(CFG.data, { packs: false });

const out = [];
const ok = (c, t) => { out.push(`${c ? "✓" : "✗"} ${t}`); return !!c; };
// Браузер обоих клиентов: Edge по умолчанию, --browser=firefox (или --firefox) — Firefox (PLAN 4.335)
const BROWSER = browserFromArgs(process.argv.slice(2));
console.log(`Клиенты: ${BROWSER_LABEL[BROWSER]}`);
const gm = await openClient({ url: URL, user: CFG.gm, port: 9642, kind: BROWSER });
const pl = await openClient({ url: URL, user: CFG.player, port: 9643, kind: BROWSER });
const P = JSON.stringify(CFG.player);
const CONST_PLAYER = 1; // CONST.USER_ROLES.PLAYER
const unitByName = n => `game.actors.find(a => a.name === ${JSON.stringify(n)})`;
const confirmYes = body => `(async () => { const D = foundry.applications.api.DialogV2; const c = D.confirm; D.confirm = async () => true;
  try { ${body} } finally { D.confirm = c; } return 1; })()`;

try {
  await gm.ev(`(async () => {
    for (const a of game.actors.filter(a => a.name.startsWith("Правитель:"))) await a.delete();
    const O = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const town = await Actor.create({ name: "Правитель: Липов", type: "settlement", ownership: { default: 0, ${P}: O.OWNER },
      system: { militia: 30, families: 6, wealth: 5, stock: { "Еда": 40, "Древесина": 60, "Камень": 30, "Доски": 30 } } });
    window.__town = town.uuid; return 1; })()`);
  await sleep(1500);
  const town = JSON.stringify(await gm.ev("window.__town"));
  const T = `fromUuidSync(${town})`;

  // Набор нового отряда: списание и создание идут атомарно на клиенте ведущего, лист открывается у игрока
  await pl.ev(`(async () => { await game.vedmak.army.recruit(${T}, { origin: "militia", count: 10, kind: "infantry", name: "Правитель: Ополчение" }); return 1; })()`);
  await sleep(2500);
  const militiaAfter = await pl.ev(`${T}.system.militia`);
  const made = await gm.ev(`(() => { const u = ${unitByName("Правитель: Ополчение")}; return u ? { soldiers: u.system.soldiers, home: u.system.settlement === ${town},
    owner: u.testUserPermission(game.users.get(${P}), "OWNER"), folder: u.folder?.name } : null; })()`);
  ok(made?.soldiers === 10 && made.home, `игрок набрал новый отряд — его создал ведущий (${JSON.stringify(made)})`);
  ok(made?.owner, "отряд — во владении игрока");
  ok(militiaAfter === 20, `Ополчение списано один раз: ${militiaAfter}`);
  ok(await pl.ev(`!!${unitByName("Правитель: Ополчение")}?.sheet.rendered`), "у игрока открылся лист нового отряда");

  // Наёмники и пополнение своего отряда
  await pl.ev(`(async () => { await game.vedmak.army.recruit(${T}, { origin: "mercenary", count: 5, kind: "archers", name: "Правитель: Стрелки" }); return 1; })()`);
  await sleep(2500);
  ok(await gm.ev(`${unitByName("Правитель: Стрелки")}?.system.soldiers`) === 5, "игрок нанял наёмников");
  await pl.ev(`(async () => { await game.vedmak.army.recruit(${T}, { origin: "militia", count: 5, unit: ${unitByName("Правитель: Ополчение")} }); return 1; })()`);
  await sleep(1500);
  ok(await gm.ev(`${unitByName("Правитель: Ополчение")}?.system.soldiers`) === 15, "пополнение своего отряда");

  // Поход и возвращение
  await pl.ev(`(async () => { await game.vedmak.army.marchOut(${unitByName("Правитель: Ополчение")}, 2); return 1; })()`);
  await sleep(1200);
  const march = await gm.ev(`(() => { const u = ${unitByName("Правитель: Ополчение")}; return { campaign: u.system.campaign, supplies: u.system.supplies }; })()`);
  ok(march.campaign && march.supplies > 0, `игрок вывел отряд в поход (${JSON.stringify(march)})`);
  await pl.ev(`(async () => { await game.vedmak.army.returnHome(${unitByName("Правитель: Ополчение")}); return 1; })()`);
  await sleep(1200);

  // Роспуск: отряд убирает ведущий, люди возвращаются один раз; удаление — без возврата
  await pl.ev(confirmYes(`await game.vedmak.army.disband(${unitByName("Правитель: Ополчение")});`));
  await sleep(1800);
  const back = await gm.ev(`({ gone: !${unitByName("Правитель: Ополчение")}, militia: ${T}.system.militia })`);
  ok(back.gone && back.militia === 30, `роспуск игроком: отряд убран, Ополчение вернулось (${JSON.stringify(back)})`);
  await pl.ev(`(async () => { await game.vedmak.army.removeUnit(${unitByName("Правитель: Стрелки")}); return 1; })()`);
  await sleep(1800);
  const del = await gm.ev(`({ gone: !${unitByName("Правитель: Стрелки")}, militia: ${T}.system.militia })`);
  ok(del.gone && del.militia === 30, `удаление игроком: наёмники убраны, Ополчение не тронуто (${JSON.stringify(del)})`);

  // Стройка и снос
  const was = await gm.ev(`${T}.system.buildingActors.length`);
  ok(await pl.ev(`(async () => String(await game.vedmak.settlement.build(${T}, "house")))()`) === "true", "игрок закладывает дом");
  await sleep(2000);
  ok(await gm.ev(`${T}.system.buildingActors.length`) === was + 1, "постройку создал ведущий");
  await pl.ev(confirmYes(`const t = ${T}; await game.vedmak.settlement.demolish(t, t.system.buildingActors.at(-1).id);`));
  await sleep(2000);
  ok(await gm.ev(`${T}.system.buildingActors.length`) === was, "игрок снёс постройку");

  // Что только для ведущего (PLAN 4.240–4.250): у игрока нет печати шаблона и отмены недели, экрана ведущего, кнопок Совета
  const seen = await pl.ev(`(async () => { const s = ${T}.sheet; await s.render({ force: true }); await new Promise(r => setTimeout(r, 1200));
    const sheet = { stamp: !!s.element.querySelector("[data-action=saveTemplate]"), undo: !!s.element.querySelector("[data-action=undoWeek]") }; await s.close();
    const gmApp = game.vedmak.gmScreen.open(); await new Promise(r => setTimeout(r, 500));
    const c = game.vedmak.council.open(); await new Promise(r => setTimeout(r, 1000));
    const council = { newTown: !!c.element.querySelector("[data-action=newTown]"), check: !!c.element.querySelector("[data-action=worldCheck]"), weekAll: !!c.element.querySelector("[data-action=weekAll]") };
    await c.close();
    return { sheet, gmScreen: !!gmApp || !!foundry.applications.instances.get("vedmak-gm-screen")?.rendered, council,
      tool: !!ui.controls?.controls?.tokens?.tools?.vedmakGmScreen }; })()`);
  ok(!seen.sheet.stamp && !seen.sheet.undo, `у игрока на листе нет печати шаблона и отмены недели (${JSON.stringify(seen.sheet)})`);
  ok(!seen.gmScreen && !seen.tool, `экран ведущего игроку не открывается, кнопки на панели нет (${seen.gmScreen}, ${seen.tool})`);
  ok(!seen.council.newTown && !seen.council.check && !seen.council.weekAll, `в Совете у игрока нет кнопок ведущего (${JSON.stringify(seen.council)})`);

  // Лист во время чужой правки (PLAN 4.258): ведущий набирает в поле листа персонажа игрока, игрок в это время меняет
  // персонажа — набранное не пропадает, после выхода из поля уходит только это поле (правка игрока не откатывается)
  const hero = await gm.ev(`(async () => { const a = await Actor.create({ name: "Правитель: герой", type: "character", ownership: { default: 0, ${P}: 3 } });
    await a.createEmbeddedDocuments("Item", [{ name: "Меч", type: "weapon" }]);
    const s = a.sheet; await s.render({ force: true }); await new Promise(r => setTimeout(r, 1000)); s.element.querySelector('[data-tab="bio"]')?.click();
    await new Promise(r => setTimeout(r, 700)); const f = s.element.querySelector('input[name="name"]'); f.focus(); f.value = "Правитель: набранное имя"; return a.id; })()`);
  await pl.ev(`(async () => { await game.actors.get(${JSON.stringify(hero)}).update({ "system.hp.value": 17 }); return 1; })()`);
  await sleep(1500);
  const typing = await gm.ev(`(async () => { const a = game.actors.get(${JSON.stringify(hero)}); const f = a.sheet.element.querySelector('input[name="name"]');
    const kept = f?.value; f.dispatchEvent(new Event("change", { bubbles: true })); f.blur(); await new Promise(r => setTimeout(r, 1500));
    return { kept, name: a.name, hp: a.system.hp.value }; })()`);
  ok(typing.kept === "Правитель: набранное имя" && typing.name === "Правитель: набранное имя" && typing.hp === 17,
    `чужая правка во время набора: текст не пропал, сохранился, ПЗ игрока не откатились (${JSON.stringify(typing)})`);
  // Меню предмета по правой кнопке — у игрока на своём листе
  const menu = await pl.ev(`(async () => { const a = game.actors.get(${JSON.stringify(hero)}); const s = a.sheet; await s.render({ force: true });
    await new Promise(r => setTimeout(r, 1000)); s.element.querySelector('[data-tab="gear"]')?.click(); await new Promise(r => setTimeout(r, 800));
    const row = s.element.querySelector(".gear-item"); const r = row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 60, clientY: r.top + 20 }));
    const m = document.querySelector(".vd-item-menu"); const n = m?.querySelectorAll("a").length ?? 0;
    [...(m?.querySelectorAll("a") ?? [])].find(x => /не при себе/i.test(x.textContent))?.click(); await new Promise(z => setTimeout(z, 900));
    await s.close(); return { n, stored: a.items.find(i => i.type === "weapon")?.system.stored }; })()`);
  ok(menu.n >= 5 && menu.stored === true, `у игрока меню предмета по правой кнопке: пунктов ${menu.n}, «не при себе» сработало`);
  await gm.ev(`(async () => { const a = game.actors.get(${JSON.stringify(hero)}); await a?.sheet.close(); await a?.delete(); return 1; })()`);

  // Скрытая атака (PLAN 4.263): ведущий бьёт «вслепую» по жетону героя игрока — игрок не видит карточку атаки, но
  // получает приглашение защищаться без числа атаки; защита с него — итог без числа, кнопки гаснут на обеих карточках
  const hid = await gm.ev(`(async () => {
    const A = await import("/systems/vedmak/module/combat/attack.mjs"); const C = await import("/systems/vedmak/module/combat/common.mjs");
    const was = canvas.scene?.id;
    const scene = await Scene.create({ name: "Правитель: поле", width: 1600, height: 1000, padding: 0, grid: { type: 1, size: 100 } });
    await scene.view(); for (let i = 0; i < 80 && !(canvas.ready && canvas.scene?.id === scene.id); i++) await new Promise(r => setTimeout(r, 100));
    const hero = await Actor.create({ name: "Правитель: защитник", type: "character", ownership: { default: 0, ${P}: 3 }, system: { stats: { ref: { value: 6 } }, skills: { dodge: { value: 4 } } } });
    const foe = await Actor.create({ name: "Правитель: бандит", type: "monster" });
    const [ht] = await scene.createEmbeddedDocuments("Token", [{ ...(await hero.getTokenDocument()).toObject(), x: 300, y: 300, actorLink: true }]);
    const [ft] = await scene.createEmbeddedDocuments("Token", [{ ...(await foe.getTokenDocument()).toObject(), x: 400, y: 300 }]);
    await new Promise(r => setTimeout(r, 600));
    const card = await A.attack(ft.actor, { kind: "unarmed" }, { skipDialog: true, messageMode: "blind", targets: [C.targetInfo(canvas.tokens.get(ht.id))] });
    await new Promise(r => setTimeout(r, 800));
    const prompt = game.messages.contents.findLast(m => m.flags.vedmak?.defensePrompt?.attackMessageId === card?.id);
    window.__hid = { scene: scene.id, was, hero: hero.id, foe: foe.id, card: card?.id, prompt: prompt?.id, total: card?.flags.vedmak?.attack?.roll?.total };
    return { card: !!card, prompt: !!prompt, whisper: prompt?.whisper.length ?? 0 }; })()`);
  await sleep(1200);
  const seen2 = await pl.ev(`(async () => { const h = ${JSON.stringify(await gm.ev("window.__hid"))};
    const card = game.messages.get(h.card), prompt = game.messages.get(h.prompt);
    const visibleCard = !!card && card.isContentVisible; const html = prompt ? (await prompt.renderHTML()).outerHTML : "";
    const btn = prompt ? ui.chat.element?.querySelector('[data-message-id="' + h.prompt + '"] [data-vedmak="defend"][data-defense="dodge"]') : null;
    btn?.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true })); await new Promise(r => setTimeout(r, 2500));
    const def = game.messages.contents.findLast(m => m.flags.vedmak?.defense?.attackMessageId === h.card);
    return { visibleCard, prompt: !!prompt, promptHasTotal: html.includes(">" + h.total + "<"), btn: !!btn, def: !!def,
      defHidden: def?.flags.vedmak.defense.attack.hidden, defText: def ? def.content.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 160) : "" }; })()`);
  ok(seen2.prompt && !seen2.visibleCard && !seen2.promptHasTotal, `скрытая атака: игрок не видит содержимого карточки атаки, приглашение без числа (${JSON.stringify(seen2).slice(0, 160)})`);
  ok(seen2.btn && seen2.def && seen2.defHidden === true, `игрок защитился с приглашения: ${seen2.defText}`);
  const marks = await gm.ev(`(async () => { await new Promise(r => setTimeout(r, 800)); const h = window.__hid;
    const dk = Object.keys(game.messages.get(h.card)?.flags.vedmak?.defended ?? {}).length, dp = Object.keys(game.messages.get(h.prompt)?.flags.vedmak?.defended ?? {}).length;
    if (h.was) await game.scenes.get(h.was)?.view(); await game.scenes.get(h.scene)?.delete(); for (const id of [h.hero, h.foe]) await game.actors.get(id)?.delete();
    return { dk, dp }; })()`);
  ok(marks.dk === 1 && marks.dp === 1, `защита отмечена на скрытой карточке и на приглашении (${JSON.stringify(marks)})`);

  // Настройки ведущего (хоумрулы и пр.) игроку не видны и не меняются ни окном, ни напрямую, ни через сокет ведущего
  const gmBefore = await gm.ev(`({ ct: game.settings.get("vedmak", "combatTechniques"), notes: game.settings.get("vedmak", "gmNotes") })`);
  const seen3 = await pl.ev(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const canModify = game.user.can("SETTINGS_MODIFY");
    const sheet = game.settings.sheet; await sheet.render({ force: true }); sheet.changeTab?.("system", "categories");
    for (let i = 0; i < 40 && !sheet.element?.querySelector("section[data-category='system']"); i++) await wait(100);
    await wait(400);
    const root = sheet.element;
    const names = [...root.querySelectorAll("[name]")].map(e => e.name).filter(n => n.includes("."));
    const world = [...new Set(names)].filter(n => game.settings.settings.get(n)?.scope === "world");
    const menus = [...root.querySelectorAll("button[data-key]")].map(b => b.dataset.key)
      .filter(k => game.settings.menus.get(k)?.restricted);
    const vedmakOwn = [...new Set(names)].filter(n => n.startsWith("vedmak.")).length;
    const hbTab = !!root.querySelector(".vd-jump-btn[data-vd-jump='homebrew']:not([hidden]), .vd-hb-card");
    await sheet.close();
    let directErr = "";
    try { await game.settings.set("vedmak", "combatTechniques", !game.settings.get("vedmak", "combatTechniques")); } catch (e) { directErr = e.message; }
    const S = await import("/systems/vedmak/module/core/sockets.mjs");
    let proxied = null; try { proxied = await S.asGM("setWorldSetting", { key: "gmNotes", value: "взлом игроком" }); } catch (e) { proxied = "ошибка: " + e.message; }
    const Menu = game.settings.menus.get("vedmak.combatTechniquesMenu")?.type; if (Menu) await new Menu().render(true); await wait(800);
    // Окно хоумрула (4.310) — и через game.vedmak; вкладки «Хоумрулы» у игрока нет (в ней только настройки мира)
    for (const id of ["medicsLedger", "continentalBank", "huntersPath"]) await game.vedmak.homebrews.open(id);
    await wait(800);
    const opened = [...foundry.applications.instances.values()].some(a => (a.id === "vedmak-ct-config" || a.id.startsWith("vedmak-hb-")) && a.rendered);
    return { role: game.user.role, canModify, world, menus, vedmakOwn, directErr: directErr.slice(0, 120), proxied, opened, hbTab };
  })()`);
  await sleep(1500);
  const gmAfter = await gm.ev(`({ ct: game.settings.get("vedmak", "combatTechniques"), notes: game.settings.get("vedmak", "gmNotes") })`);
  ok(seen3.role === CONST_PLAYER && !seen3.canModify, `игрок без права «Изменять настройки» (роль ${seen3.role})`);
  ok(!seen3.world.length && !seen3.menus.length,
    `в окне настроек у игрока нет настроек мира и меню ведущего (своих личных — ${seen3.vedmakOwn}${seen3.world.length ? "; видны: " + seen3.world.join(", ") : ""}${seen3.menus.length ? "; меню: " + seen3.menus.join(", ") : ""})`);
  ok(gmAfter.ct === gmBefore.ct, `хоумрул напрямую не переключить (${seen3.directErr || "без ошибки"})`);
  ok(gmAfter.notes === gmBefore.notes, `через сокет ведущего настройку не сменить (ответ: ${JSON.stringify(seen3.proxied)})`);
  ok(!seen3.opened, "окно настройки хоумрула игроку не открывается (и «Боевых приёмов», и общее окно хоумрула)");
  ok(!seen3.hbTab, "вкладки «Хоумрулы» и карточек хоумрулов у игрока нет");

  // Карта отношений (PLAN 4.307): общая на мир. Актёра, к которому у игрока нет доступа, он видит жетоном и именем
  // с жетона; скрытое ведущим (связь, узел со всеми связями) игроку не показывается; свою связь игрок правит, чужую —
  // нет; «Закрыть правку игрокам» запрещает игроку любые правки, даже в обход окна
  const savedMap = await gm.ev(`JSON.stringify(game.settings.get("vedmak", "relationMaps"))`);
  const rel = await gm.ev(`(async () => {
    const O = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const mine = await Actor.create({ name: "Правитель: Свой", type: "character", ownership: { default: 0, ${P}: O.OWNER } });
    const stranger = await Actor.create({ name: "Правитель: Чужак", type: "monster", ownership: { default: 0 },
      prototypeToken: { name: "Незнакомец в капюшоне" } });
    const secret = await Actor.create({ name: "Правитель: Тайный", type: "character", ownership: { default: 0 } });
    await game.settings.set("vedmak", "relationMaps", { v: 2, maps: [{ id: "main", name: "Карта отношений", nodes: [], edges: [] }] });
    const { relationOp } = await import("/systems/vedmak/module/relations/relations.mjs");
    const a = await relationOp({ op: "addNode", uuid: mine.uuid, x: 0, y: 0 });
    const b = await relationOp({ op: "addNode", uuid: stranger.uuid, x: 220, y: 0 });
    const c = await relationOp({ op: "addNode", uuid: secret.uuid, x: 0, y: 220 });
    await relationOp({ op: "setNode", id: c.id, hidden: true });
    const open = await relationOp({ op: "addEdge", a: a.id, b: b.id, type: "enemy" });
    const hid = await relationOp({ op: "addEdge", a: a.id, b: b.id, type: "fear", hidden: true });
    await relationOp({ op: "addEdge", a: b.id, b: c.id, type: "love" });
    return { a: a.id, b: b.id, c: c.id, open: open.id, hid: hid.id, mine: mine.uuid, stranger: stranger.uuid };
  })()`);
  await sleep(1000);
  const RM = `(await import("/systems/vedmak/module/relations/relations.mjs"))`;
  const seenRel = await pl.ev(`(async () => {
    await game.vedmak.relations.open();
    await new Promise(r => setTimeout(r, 1500));
    const w = document.querySelector("#vedmak-relation-map");
    return {
      access: game.actors.find(a => a.name === "Правитель: Чужак")?.testUserPermission(game.user, "LIMITED") ?? false,
      names: [...w.querySelectorAll(".rm-node .rm-name")].map(t => t.textContent),
      imgs: [...w.querySelectorAll(".rm-node image:not(.rm-shade)")].filter(i => i.getAttribute("href")).length,
      labs: [...w.querySelectorAll(".rm-lab-t")].map(t => t.textContent),
      lockBtn: !w.querySelector('[data-rm="lock"]').hidden
    };
  })()`);
  ok(!seenRel.access && seenRel.names.includes("Незнакомец в капюшоне") && seenRel.imgs === 2,
    `игрок видит на карте актёра без доступа — жетоном и именем с жетона (${seenRel.names.join(", ")})`);
  ok(!seenRel.names.includes("Правитель: Тайный") && seenRel.labs.join() === "ВРАГ",
    `скрытые связь и узел (со связью к нему) игроку не видны: подписи ${JSON.stringify(seenRel.labs)}`);
  ok(!seenRel.lockBtn, "у игрока нет кнопки «Закрыть правку игрокам»");
  const R = JSON.stringify(rel);
  const plOps = await pl.ev(`(async () => { const ids = ${R}; const { relationOp } = ${RM};
    const own = await relationOp({ op: "addEdge", a: ids.a, b: ids.b, type: "envy", note: "игрок" });
    return {
      own: own?.id ?? null,
      editOwn: !!(await relationOp({ op: "setEdge", id: own?.id, note: "своя заметка", hidden: true })),
      editGm: !!(await relationOp({ op: "setEdge", id: ids.open, type: "love" })),
      delGm: !!(await relationOp({ op: "removeEdge", id: ids.open })),
      toHidden: !!(await relationOp({ op: "addEdge", a: ids.a, b: ids.c, type: "friend" })),
      editHidden: !!(await relationOp({ op: "setEdge", id: ids.hid, note: "подсмотрел" })),
      removeGmNode: !!(await relationOp({ op: "removeNode", id: ids.b })),
      move: !!(await relationOp({ op: "moveNode", id: ids.b, x: 300, y: 40 })),
      bendGm: !!(await relationOp({ op: "bendEdge", id: ids.open, bend: 60 })),
      colorGm: !!(await relationOp({ op: "setEdge", id: ids.open, color: "#86a3c0" })),
      ownLine: !!(await relationOp({ op: "addEdge", a: ids.a, b: ids.b, type: "other", label: "Игрок: своя", color: "#93b58f" })),
      setNode: !!(await relationOp({ op: "setNode", id: ids.c, hidden: false }))
    }; })()`);
  await sleep(600);
  const after = await gm.ev(`(() => { const m = game.settings.get("vedmak", "relationMaps").maps[0]; const ids = ${R};
    const own = m.edges.find(e => e.type === "envy"); const open = m.edges.find(e => e.id === ids.open);
    const line = m.edges.find(e => e.label === "Игрок: своя");
    return { own: own && { note: own.note, hidden: own.hidden }, open: open?.type, openBend: open?.bend, openColor: open?.color,
      line: line && { by: line.by === ${P}, color: line.color }, hid: m.edges.find(e => e.id === ids.hid)?.note,
      b: m.nodes.find(n => n.id === ids.b), cHidden: m.nodes.find(n => n.id === ids.c)?.hidden, edges: m.edges.length }; })()`);
  ok(plOps.own && plOps.editOwn && after.own?.note === "своя заметка" && after.own.hidden === false,
    `игрок провёл и поправил свою связь, но скрыть её не может (${JSON.stringify(after.own)})`);
  ok(!plOps.editGm && !plOps.delGm && after.open === "enemy", "чужую связь игрок не меняет и не убирает");
  ok(plOps.bendGm && after.openBend === 60 && !plOps.colorGm && after.openColor === "",
    `чужую линию игрок изгибает (расстановка общая), но не перекрашивает (изгиб ${after.openBend})`);
  ok(plOps.ownLine && after.line?.by && after.line.color === "#93b58f", "игрок провёл свою линию со своим названием и цветом");
  ok(!plOps.toHidden && !plOps.editHidden && after.hid === "", "к скрытому узлу и скрытой связи игроку не дотянуться");
  ok(!plOps.removeGmNode && plOps.move && after.b?.x === 300 && !plOps.setNode && after.cHidden === true,
    `чужой узел игрок двигает, но не убирает и не раскрывает (${JSON.stringify(after.b)})`);
  // Несколько карт и картинки (4.311): карты заводит и прячет ведущий; игрок ставит свою картинку и правит её, чужую —
  // нет; группой двигает видимое, убирает только своё; скрытая карта ему не видна и копировать туда нельзя
  const maps2 = await gm.ev(`(async () => { const { relationOp } = ${RM};
    const sec = await relationOp({ op: "createMap", name: "Тайный совет", hidden: true });
    const pub = await relationOp({ op: "createMap", name: "Банда Ворона" });
    const gmPic = await relationOp({ op: "addNode", img: "icons/svg/castle.svg", name: "Замок", x: -200, y: 0 });
    return { sec: sec.id, pub: pub.id, gmPic: gmPic.id }; })()`);
  await sleep(800);
  const M = JSON.stringify(maps2);
  const plMaps = await pl.ev(`(async () => { const ids = ${R}, mp = ${M}; const RMm = ${RM}; const { relationOp } = RMm;
    const w = document.querySelector("#vedmak-relation-map");
    const opts = [...w.querySelectorAll(".rm-map-sel option")].map(o => o.textContent);
    const pic = await relationOp({ op: "addNode", img: "icons/svg/tower.svg", name: "Моя башня", x: 100, y: 200 });
    return {
      opts, mapsBtn: !w.querySelector('[data-rm="maps"]').hidden,
      create: !!(await relationOp({ op: "createMap", name: "Игрок" })),
      hideMap: !!(await relationOp({ op: "setMap", id: mp.pub, hidden: true })),
      delMap: !!(await relationOp({ op: "deleteMap", id: mp.pub })),
      onSecret: !!(await relationOp({ op: "addNode", map: mp.sec, img: "icons/svg/skull.svg" })),
      pic: pic?.id ?? null,
      editOwnPic: !!(await relationOp({ op: "setNode", id: pic?.id, name: "Башня мага", img: "icons/svg/temple.svg" })),
      hideOwnPic: !!(await relationOp({ op: "setNode", id: pic?.id, hidden: true })),
      ownSnap: await new Promise(r => setTimeout(r, 500)).then(() => RMm.readMap().nodes.find(n => n.id === pic?.id) ?? null),
      editGmPic: !!(await relationOp({ op: "setNode", id: mp.gmPic, name: "Подменил" })),
      group: !!(await relationOp({ op: "moveNodes", moves: [{ id: ids.a, x: 11, y: 12 }, { id: mp.gmPic, x: -210, y: 5 }, { id: ids.c, x: 9, y: 9 }] })),
      groupHide: !!(await relationOp({ op: "setNodes", ids: [ids.a], hidden: true })),
      removeMix: await relationOp({ op: "removeNodes", ids: [pic?.id, mp.gmPic, ids.b] }),
      copySecret: !!(await relationOp({ op: "copyNodes", to: mp.sec, ids: [ids.a] })),
      copyPub: await relationOp({ op: "copyNodes", to: mp.pub, ids: [ids.a, ids.b] }),
      visible: RMm.visibleMaps().map(m => m.name)
    }; })()`);
  await sleep(600);
  const after2 = await gm.ev(`(() => { const st = game.settings.get("vedmak", "relationMaps"); const mp = ${M}, ids = ${R};
    const m = st.maps[0]; const pub = st.maps.find(x => x.id === mp.pub);
    return { maps: st.maps.length, pubHidden: pub?.hidden, gmPic: m.nodes.find(n => n.id === mp.gmPic),
      a: m.nodes.find(n => n.id === ids.a), c: m.nodes.find(n => n.id === ids.c), own: m.nodes.find(n => n.name === "Башня мага"),
      pubNodes: pub?.nodes.length ?? 0, sec: st.maps.find(x => x.id === mp.sec)?.nodes.length }; })()`);
  ok(!plMaps.opts.some(o => o.includes("Тайный")) && plMaps.opts.includes("Банда Ворона") && !plMaps.mapsBtn,
    `игрок видит в списке только открытые карты и без кнопки «Карты…» (${plMaps.opts.join(", ")})`);
  ok(!plMaps.create && !plMaps.hideMap && !plMaps.delMap && after2.maps === 3 && !after2.pubHidden,
    "заводить, прятать и удалять карты игрок не может");
  ok(!plMaps.onSecret && after2.sec === 0 && !plMaps.copySecret && !plMaps.visible.includes("Тайный совет"),
    "к скрытой карте игроку не дотянуться: ни узлом, ни копированием");
  ok(plMaps.pic && plMaps.editOwnPic && !plMaps.hideOwnPic && plMaps.ownSnap?.img === "icons/svg/temple.svg"
    && plMaps.ownSnap.name === "Башня мага" && !plMaps.ownSnap.hidden,
    `свою картинку игрок поставил и поправил (подпись, файл), но скрыть не может (${JSON.stringify(plMaps.ownSnap)})`);
  ok(!plMaps.editGmPic && after2.gmPic?.name === "Замок", "чужую картинку игрок не правит");
  ok(plMaps.group && after2.a?.x === 11 && after2.gmPic?.x === -210 && after2.c?.x !== 9 && !plMaps.groupHide && !after2.a?.hidden,
    `группу игрок двигает (скрытый узел — нет), прятать группой не может (${JSON.stringify([after2.a?.x, after2.c?.x])})`);
  ok(plMaps.removeMix?.removed === 1 && plMaps.removeMix?.kept === 2 && !after2.own && !!after2.gmPic,
    `убрать выделенное: игрок убрал только свою картинку (${JSON.stringify(plMaps.removeMix)})`);
  ok(plMaps.copyPub?.added === 2 && after2.pubNodes === 2, `выделенное игрок скопировал на открытую карту (${after2.pubNodes})`);
  await gm.ev(`(async () => { const { relationOp } = ${RM}; await relationOp({ op: "setLocked", locked: true }); return 1; })()`);
  await sleep(600);
  const locked = await pl.ev(`(async () => { const ids = ${R}; const { relationOp } = ${RM};
    const w = document.querySelector("#vedmak-relation-map");
    return {
      note: !w.querySelector(".rm-lock-note").hidden, add: !w.querySelector('[data-rm="add"]').hidden,
      edge: !!(await relationOp({ op: "addEdge", a: ids.a, b: ids.b, type: "rival" })),
      move: !!(await relationOp({ op: "moveNode", id: ids.a, x: 50, y: 50 })),
      unlock: !!(await relationOp({ op: "setLocked", locked: false }))
    }; })()`);
  ok(locked.note && !locked.add && !locked.edge && !locked.move && !locked.unlock,
    `закрытая карта: у игрока пометка вместо кнопок, правки и открытие в обход окна отклонены (${JSON.stringify(locked)})`);
  // Вкладка «Связи» на листе своего персонажа: он выделен на общей карте
  const tab = await pl.ev(`(async () => { const a = fromUuidSync(${JSON.stringify(rel.mine)}); await a.sheet.render(true);
    await new Promise(r => setTimeout(r, 900)); a.sheet.changeTab("ties", "primary"); await new Promise(r => setTimeout(r, 1500));
    const f = a.sheet.element.querySelector(".ties-tab .rm-node.is-focus .rm-name")?.textContent ?? null;
    await a.sheet.close(); foundry.applications.instances.get("vedmak-relation-map")?.close(); return f; })()`);
  ok(tab === "Правитель: Свой", `на вкладке «Связи» своего листа игрок выделен на общей карте (${tab})`);
  await gm.ev(`game.settings.set("vedmak", "relationMaps", JSON.parse(${JSON.stringify(savedMap)})).then(() => 1)`);

  // Ведьмачьи фолианты и свитки (PLAN 4.367): 2-клиентский антиспойлер, OBSERVER-кнопки, ломка сургуча, пометки и права
  const savedVault = await gm.ev(`JSON.stringify(game.settings.get("vedmak", "loreVault") ?? { v: 1, entries: {} })`);
  const tomeSetup = await gm.ev(`(async () => {
    const TCFG = await import("/systems/vedmak/module/config/tomes.mjs");
    const TMOD = await import("/systems/vedmak/module/campaign/tomes.mjs");
    const scr = await game.vedmak.tomes.create({
      name: "Правитель: Тайный свиток",
      preset: "ancientScroll",
      folderName: "",
      open: false,
      initialPageTitle: "Зашифрованный указ",
      initialContent: "<p>Открытый заголовок указа.</p>"
    });
    const pg = scr.pages.contents[0];
    const vKey = TMOD.vaultKeyFor(scr.id, pg.id);
    await TMOD.writeVaultEntry(vKey, { html: "<p>СЕКРЕТНЫЙ_ПАРОЛЬ_2CLIENT</p>", attachments: [] });
    await pg.setFlag("vedmak", TCFG.TOME_PAGE_FLAG, TCFG.normalizePageConfig({
      ...TCFG.getPageConfig(pg),
      gate: { enabled: true, kind: "language", skill: "langElder", dc: 18, autoSkillMin: 4, vaultKey: vKey, publicHint: "Старшая Речь", unlockedForAll: false, unlockedBy: [] }
    }));
    await scr.update({ ownership: { default: 0, ${P}: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER } });
    return { journalId: scr.id, pageId: pg.id };
  })()`);
  await sleep(1000);
  const plTome = await pl.ev(`(async () => {
    const TMOD = await import("/systems/vedmak/module/campaign/tomes.mjs");
    const j = game.journal.get(${JSON.stringify(tomeSetup.journalId)});
    const pg = j?.pages?.get(${JSON.stringify(tomeSetup.pageId)});
    if (!j || !pg) return { missing: true };
    const leakedInDoc = JSON.stringify(j.toObject()).includes("СЕКРЕТНЫЙ_ПАРОЛЬ_2CLIENT");
    await j.sheet.render({ force: true });
    await new Promise(r => setTimeout(r, 900));
    const sealBtn = j.sheet.element?.querySelector(".vd-seal-btn");
    const sealBtnClickable = Boolean(sealBtn && !sealBtn.disabled);
    const hasEditDrawerBtn = Boolean(j.sheet.element?.querySelector('[data-action="toggleEditMode"]'));
    const brk = await TMOD.tomeOp({ op: "breakSeal", journalId: j.id });
    await new Promise(r => setTimeout(r, 700));
    await j.sheet.render();
    await new Promise(r => setTimeout(r, 500));
    const leakedInDom = (j.sheet.element?.textContent || "").includes("СЕКРЕТНЫЙ_ПАРОЛЬ_2CLIENT");
    const directRead = await TMOD.tomeOp({ op: "readVault", journalId: j.id, pageId: pg.id, actorUuid: game.actors.get(${JSON.stringify(hero)})?.uuid ?? "" });
    const tryReseal = await TMOD.tomeOp({ op: "setSeal", journalId: j.id, broken: false });
    const tryGmUnlock = await TMOD.tomeOp({ op: "gmToggleGateUnlock", journalId: j.id, pageId: pg.id, openForAll: true });
    const addNote = await TMOD.tomeOp({ op: "addMarginNote", journalId: j.id, pageId: pg.id, text: "Заметка игрока на полях" });
    await j.sheet.close();
    return {
      leakedInDoc, sealBtnClickable, hasEditDrawerBtn,
      brokeSeal: Boolean(brk?.ok), leakedInDom,
      directReadBlocked: !directRead?.ok,
      resealBlocked: !tryReseal?.ok,
      gmUnlockBlocked: !tryGmUnlock?.ok,
      noteAdded: Boolean(addNote?.ok)
    };
  })()`);
  ok(!plTome.missing && !plTome.leakedInDoc && !plTome.leakedInDom && plTome.directReadBlocked,
    `фолиант: секрет из loreVault не утёк игроку в документ/DOM и заблокирован в readVault (${JSON.stringify(plTome)})`);
  ok(plTome.sealBtnClickable && !plTome.hasEditDrawerBtn && plTome.brokeSeal && plTome.noteAdded,
    "фолиант: игрок-Наблюдатель может сломать печать и оставить пометку на полях, но не видит кнопки редактора ГМ");
  ok(plTome.resealBlocked && plTome.gmUnlockBlocked,
    "фолиант: ГМ-операции (повторная печать и принудительное открытие замка) отклонены игроку");
  // Ведущий кладёт свиток на стол → окно открывается у игрока по сокету vedmakTomeShow
  await gm.ev(`(async () => { const j = game.journal.get(${JSON.stringify(tomeSetup.journalId)}); await game.vedmak.tomes.show(j, { skipDialog: true }); return 1; })()`);
  await sleep(1200);
  const shownAtPlayer = await pl.ev(`(async () => { const j = game.journal.get(${JSON.stringify(tomeSetup.journalId)}); const r = !!j?.sheet?.rendered; if (r) await j.sheet.close(); return r; })()`);
  ok(shownAtPlayer, "фолиант: «На стол» (vedmakTomeShow) автоматически открывает свиток у игрока");
  await gm.ev(`(async () => { await game.journal.get(${JSON.stringify(tomeSetup.journalId)})?.delete(); return 1; })()`);

  // 12b. Фолиант v2: замок обложки по паролю в loreVault, вклейка клочка игроком и режим дневника игроков (allowPlayerWrite)
  const v2Setup = await gm.ev(`(async () => {
    const TCFG = await import("/systems/vedmak/module/config/tomes.mjs");
    const TMOD = await import("/systems/vedmak/module/campaign/tomes.mjs");
    const book = await game.vedmak.tomes.create({
      name: "Правитель: Запертый дневник",
      preset: "witcherDiary",
      folderName: "",
      open: false,
      initialPageTitle: "Запись 1",
      initialContent: "<p>Начало пути.</p>"
    });
    const pg1 = book.pages.contents[0];
    await pg1.setFlag("vedmak", TCFG.TOME_PAGE_FLAG, TCFG.normalizePageConfig({ ...TCFG.getPageConfig(pg1), torn: true }));
    await book.setFlag("vedmak", TCFG.TOME_FLAG, TCFG.normalizeTomeConfig({
      ...TCFG.getTomeConfig(book),
      allowPlayerWrite: true,
      coverLock: { enabled: true, mode: "passphrase", skill: "pickLock", dc: 18, hint: "Школа Волка", unlockedForAll: false, unlockedBy: [] }
    }));
    await TMOD.writeVaultEntry(TMOD.coverLockVaultKey(book.id), { html: "Каэр Морхен" });
    await book.update({ ownership: { default: 0, ${P}: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER } });
    const hActor = await Actor.create({ name: "Правитель: читатель", type: "character", ownership: { default: 0, ${P}: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER } });
    const scrap = await TMOD.giveTornPageAsItem(book, pg1, hActor);
    return { bookId: book.id, pageId: pg1.id, heroId: hActor.id, scrapId: scrap?.id ?? "" };
  })()`);
  await sleep(900);
  const plV2 = await pl.ev(`(async () => {
    const TMOD = await import("/systems/vedmak/module/campaign/tomes.mjs");
    const TCFG = await import("/systems/vedmak/module/config/tomes.mjs");
    const j = game.journal.get(${JSON.stringify(v2Setup.bookId)});
    const hActor = game.actors.get(${JSON.stringify(v2Setup.heroId)});
    const scrap = hActor?.items?.get(${JSON.stringify(v2Setup.scrapId)});
    if (!j || !scrap) return { missing: true };
    const passLeaked = JSON.stringify(j.toObject()).includes("Каэр Морхен");
    const blockedWhileLocked = !(await TMOD.tomeOp({ op: "playerAddPage", journalId: j.id, title: "Рано", html: "<p>x</p>" }))?.ok;
    const wrongPassRejected = !(await TMOD.tomeOp({ op: "unlockCover", journalId: j.id, passphrase: "не то" }))?.ok;
    const rightPassOk = Boolean((await TMOD.tomeOp({ op: "unlockCover", journalId: j.id, passphrase: "каэр морхен" }))?.ok);
    await new Promise(r => setTimeout(r, 400));
    const restoreOk = Boolean(await TMOD.restoreTornPageFromItem(scrap));
    await new Promise(r => setTimeout(r, 400));
    const pageRestored = !TCFG.getPageConfig(j.pages.get(${JSON.stringify(v2Setup.pageId)})).torn;
    const scrapConsumed = !hActor.items.get(${JSON.stringify(v2Setup.scrapId)});
    const addPg = await TMOD.tomeOp({ op: "playerAddPage", journalId: j.id, title: "Запись игрока", html: "<p>Полевой отчёт.</p>" });
    const editPg = addPg?.pageId ? await TMOD.tomeOp({ op: "playerWritePage", journalId: j.id, pageId: addPg.pageId, title: "Запись игрока (обновл.)", html: "<p>Дописано у костра.</p>" }) : null;
    await j.sheet?.close?.();
    return { passLeaked, blockedWhileLocked, wrongPassRejected, rightPassOk, restoreOk, pageRestored, scrapConsumed, playerAdded: Boolean(addPg?.ok), playerEdited: Boolean(editPg?.ok) };
  })()`);
  ok(!plV2.missing && !plV2.passLeaked && plV2.blockedWhileLocked && plV2.wrongPassRejected && plV2.rightPassOk,
    `фолиант v2: пароль замка обложки скрыт в loreVault, операции заблокированы до вскрытия, верное слово открывает книгу (${JSON.stringify(plV2)})`);
  ok(plV2.restoreOk && plV2.pageRestored && plV2.scrapConsumed && plV2.playerAdded && plV2.playerEdited,
    "фолиант v2: игрок вклеил вырванный клочок (предмет потрачен) и дописал/исправил запись в дневнике отряда");
  await gm.ev(`(async () => { await game.journal.get(${JSON.stringify(v2Setup.bookId)})?.delete(); await game.actors.get(${JSON.stringify(v2Setup.heroId)})?.delete(); await game.settings.set("vedmak", "loreVault", JSON.parse(${JSON.stringify(savedVault)})); return 1; })()`);

  // 12c. Книга-предмет, выданная из Мира / сундука (без ручной выдачи прав на Журнал):
  // кнопка «Читать» видна на плитке снаряжения, а нажатие в инвентаре и на листе предмета выдаёт OBSERVER и открывает TomeJournalSheet!
  const itemBookSetup = await gm.ev(`(async () => {
    const TMOD = await import("/systems/vedmak/module/campaign/tomes.mjs");
    const book = await game.vedmak.tomes.create({
      name: "Правитель: Полевой трактат",
      preset: "kaerMorhen",
      folderName: "",
      open: false,
      initialPageTitle: "Глава I",
      initialContent: "<p>Тайное знание ведьмака в физическом переплёте.</p>"
    });
    await book.update({ ownership: { default: 0 } });
    // Создаём мировой предмет без прав, и кладём копию в Лут-сундук (доступ Наблюдатель), откуда игрок сам может открыть
    const worldItem = await TMOD.giveTomeAsItem(book, null);
    const chest = await Actor.create({
      name: "Правитель: Сундук с книгой",
      type: "loot",
      ownership: { default: 0, ${P}: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER }
    });
    const [chestItem] = await chest.createEmbeddedDocuments("Item", [worldItem.toObject()]);
    const reader = await Actor.create({
      name: "Правитель: Владелец книги",
      type: "character",
      ownership: { default: 0, ${P}: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER }
    });
    const [heroItem] = await reader.createEmbeddedDocuments("Item", [worldItem.toObject()]);
    await worldItem?.delete();
    return { bookId: book.id, chestId: chest.id, chestItemId: chestItem?.id ?? "", heroId: reader.id, heroItemId: heroItem?.id ?? "" };
  })()`);
  await sleep(700);
  const plBook = await pl.ev(`(async () => {
    const j = game.journal.get(${JSON.stringify(itemBookSetup.bookId)});
    const reader = game.actors.get(${JSON.stringify(itemBookSetup.heroId)});
    const heroItem = reader?.items?.get(${JSON.stringify(itemBookSetup.heroItemId)});
    const chest = game.actors.get(${JSON.stringify(itemBookSetup.chestId)});
    const chestItem = chest?.items?.get(${JSON.stringify(itemBookSetup.chestItemId)});
    if (!j || !reader || !heroItem || !chestItem) return { missing: true };

    // Проверяем видимость кнопки [data-action="readTome"] на вкладке «Снаряжение» листа героя
    const aSheet = await reader.sheet.render({ force: true });
    await new Promise(r => setTimeout(r, 250));
    aSheet.element?.querySelector('[data-action="tab"][data-tab="gear"], a[data-tab="gear"]')?.click();
    await new Promise(r => setTimeout(r, 250));
    const readBtn = aSheet.element?.querySelector('[data-item-id="' + heroItem.id + '"] a[data-action="readTome"]');
    const readBtnVisible = Boolean(readBtn && getComputedStyle(readBtn).display !== "none");

    // Сбрасываем/проверяем открытие через openFromItem (с авто-выдачей прав даже при открытии из сундука или инвентаря)
    await game.vedmak.tomes.openFromItem(chestItem);
    await new Promise(r => setTimeout(r, 450));
    const openedFromItem = Boolean(j.sheet?.rendered && j.sheet?.constructor?.name === "TomeJournalSheet");
    const sheetDomText = j.sheet?.element?.textContent || "";
    const hasTomeBacking = Boolean(j.sheet?.element?.querySelector(".vd-tome-root"));
    await j.sheet?.close?.();
    await aSheet.close?.();

    // Проверяем кнопку «Открыть фолиант» на самом листе предмета (ItemSheet)
    const iSheet = await heroItem.sheet.render({ force: true });
    await new Promise(r => setTimeout(r, 250));
    const itemBtn = iSheet.element?.querySelector('button[data-action="openLinkedTome"]');
    const itemBtnOk = Boolean(itemBtn && !itemBtn.disabled);
    if (itemBtnOk) {
      itemBtn.click();
      await new Promise(r => setTimeout(r, 450));
    }
    const openedFromItemSheet = Boolean(j.sheet?.rendered && j.sheet?.constructor?.name === "TomeJournalSheet");
    await j.sheet?.close?.();
    await iSheet.close?.();

    return {
      readBtnVisible,
      openedFromItem,
      hasTomeBacking,
      hasContent: sheetDomText.includes("Тайное знание") || j.pages.contents.length > 0,
      itemBtnOk,
      openedFromItemSheet
    };
  })()`);
  ok(!plBook.missing && plBook.readBtnVisible && plBook.openedFromItem && plBook.hasTomeBacking && plBook.itemBtnOk && plBook.openedFromItemSheet,
    `фолиант-предмет: книга открывается игроком из инвентаря/сундука и листа предмета в TomeJournalSheet (${JSON.stringify(plBook)})`);
  await gm.ev(`(async () => {
    await game.journal.get(${JSON.stringify(itemBookSetup.bookId)})?.delete();
    await game.actors.get(${JSON.stringify(itemBookSetup.chestId)})?.delete();
    await game.actors.get(${JSON.stringify(itemBookSetup.heroId)})?.delete();
    return 1;
  })()`);

  const errs = await pl.ev("window.__errs ?? []");
  ok(!errs.length, `у игрока без ошибок${errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""}`);
} catch (e) {
  ok(false, `исключение: ${e.message}`);
} finally {
  await gm.ev(`(async () => { for (const a of game.actors.filter(a => a.name.startsWith("Правитель:") || a.type !== "character"
    && fromUuidSync(a.system?.settlement ?? "")?.name?.startsWith("Правитель:"))) await a.delete(); return 1; })()`).catch(() => {});
  console.log(out.join("\n"));
  const failed = out.filter(l => l.startsWith("✗")).length;
  console.log(`\nИтог: ${out.length - failed} из ${out.length} проверок${failed ? `, упало ${failed}` : ""}.`);
  await Promise.allSettled([gm.close(), pl.close()]);
  if (server) { server.kill(); await sleep(1500); }
  process.exit(failed ? 1 : 0);
}
