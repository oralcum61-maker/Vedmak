// Браузер стенда (PLAN 4.310): один и тот же интерфейс для безголового Edge (протокол отладки Chromium, CDP) и
// безголового Firefox (WebDriver BiDi — встроенный в Firefox протокол, без Playwright и без скачивания браузеров).
// Firefox — браузер автора: в нём свои ошибки (нет ::-webkit-scrollbar, нет appearance: base-select), и прогон
// сценариев в нём ловит то, чего Edge не видит.
//
//   const b = await launchBrowser({ kind: "firefox", port: 9670, width: 1600, height: 950 });
//   await b.navigate(url); const v = await b.evalJs("(async () => …)()"); b.onError(text => …); await b.close();
//
// Пути — переменные среды: VD_EDGE (msedge.exe), VD_FIREFOX (firefox.exe).
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const sleep = ms => new Promise(r => setTimeout(r, ms));
export const BROWSERS = {
  edge: process.env.VD_EDGE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  firefox: process.env.VD_FIREFOX || "C:/Program Files/Mozilla Firefox/firefox.exe"
};
export const BROWSER_LABEL = { edge: "Edge", firefox: "Firefox" };

/** Какой браузер выбран в аргументах: `--browser=firefox` или `--firefox`; по умолчанию Edge. */
export function browserFromArgs(args) {
  const a = args.find(x => x.startsWith("--browser="));
  const kind = a ? a.split("=")[1] : args.includes("--firefox") ? "firefox" : "edge";
  if (!BROWSERS[kind]) throw new Error(`Неизвестный браузер «${kind}»: есть edge, firefox`);
  return kind;
}

/** Завершить процесс со всеми потомками и добить процессы с этим профилем (оба браузера перезапускают себя). */
function killBrowser(child, exe, profile) {
  if (child?.pid && process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child?.kill?.();
  if (process.platform === "win32") {
    const name = exe.split(/[\\/]/).pop();
    const filter = profile.replace(/'/g, "''");
    spawnSync("powershell", ["-NoProfile", "-Command",
      `Get-CimInstance Win32_Process -Filter "name='${name}'" | Where-Object { $_.CommandLine -like '*${filter}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
      { stdio: "ignore" });
  }
}

async function dropProfile(profile) {
  await sleep(600);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 400 }); }
  catch (e) { console.warn(`\n  (профиль браузера не удалён: ${e.code}; ${profile})`); }
}

/**
 * Поднять безголовый браузер.
 * @param {object} o
 * @param {"edge"|"firefox"} [o.kind]
 * @param {number} o.port — порт отладки
 * @param {number} [o.width] @param {number} [o.height]
 * @param {string} [o.tag] — метка профиля (по ней добиваются процессы)
 * @param {boolean} [o.hideScrollbars] — Edge: без полос прокрутки (клиенты проверок прав)
 */
export async function launchBrowser({ kind = "edge", port, width = 1600, height = 950, tag = "", hideScrollbars = false, attach = null }) {
  // electron — подключиться к уже запущенному приложению Foundry (`--remote-debugging-port=…`), не запуская браузер
  if (kind === "electron") return launchEdge({ port, width, height, tag, hideScrollbars, attach: attach ?? port });
  return kind === "firefox" ? launchFirefox({ port, width, height, tag }) : launchEdge({ port, width, height, tag, hideScrollbars });
}

/* ------------------------------------------------------------------ Edge (CDP) */

async function launchEdge({ port, width, height, tag, hideScrollbars, attach = null }) {
  const exe = BROWSERS.edge;
  const profile = join(tmpdir(), `vedmak-bench-${tag || "edge"}-${port}`);
  if (!attach) { rmSync(profile, { recursive: true, force: true }); mkdirSync(profile, { recursive: true }); }
  const child = attach ? null : spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--headless=new",
    `--window-size=${width},${height}`, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--disable-extensions",
    "--autoplay-policy=no-user-gesture-required", ...(hideScrollbars ? ["--hide-scrollbars"] : []), "about:blank"], { stdio: "ignore" });
  let page = null;
  for (let i = 0; i < 60 && !page; i++) {
    await sleep(250);
    try { page = (await (await fetch(`http://127.0.0.1:${attach ?? port}/json`)).json()).find(t => t.type === "page"); } catch { /* ещё стартует */ }
  }
  if (!page) { if (child) killBrowser(child, exe, profile); throw new Error(`Edge на порту ${port} не поднялся`); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const pending = new Map();
  const errorFns = [];
  const rawFns = new Set();
  ws.addEventListener("message", e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    for (const fn of rawFns) fn(m);
    if (m.method === "Runtime.exceptionThrown") {
      const d = m.params.exceptionDetails;
      const text = (d.exception?.description ?? d.text ?? "").slice(0, 600);
      for (const fn of errorFns) fn(text);
    }
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
      const text = m.params.args.map(a => a.value ?? a.description ?? "").join(" ").slice(0, 600);
      for (const fn of errorFns) fn(text);
    }
  });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Page.enable");
  await send("Runtime.enable");
  if (!attach) await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  // Приложение Foundry: окно — вперёд и с фокусом, иначе Chromium притормаживает кадры заслонённого окна (секундные «провалы»)
  if (attach) { await send("Page.bringToFront"); await send("Emulation.setFocusEmulationEnabled", { enabled: true }); }
  return {
    kind: attach ? "electron" : "edge", send,
    onError: fn => errorFns.push(fn),
    /** Все сообщения протокола (трассировка и т. п.); возвращает отписку. */
    onRaw: fn => { rawFns.add(fn); return () => rawFns.delete(fn); },
    async evalJs(expression, ms = 30 * 60000) {
      const r = await Promise.race([send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
        sleep(ms).then(() => ({ result: { exceptionDetails: { text: "TIMEOUT" } } }))]);
      if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 1200));
      return r.result?.result?.value;
    },
    async navigate(url) { await send("Page.navigate", { url }); },
    async reload() { await send("Page.reload", { ignoreCache: false }); },
    async shot(file) {
      const r = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(file, Buffer.from(r.result.data, "base64"));
    },
    async close() {
      if (attach) { try { ws.close(); } catch { /* уже закрыт */ } return; }
      try {
        const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
        const bws = new WebSocket(v.webSocketDebuggerUrl);
        await new Promise(done => {
          bws.onopen = () => { bws.send(JSON.stringify({ id: 1, method: "Browser.close" })); setTimeout(done, 1500); };
          bws.onerror = done;
          setTimeout(done, 3000);
        });
        // Сокет не закрыть — Node так и ждёт его и не завершается после прогона
        try { bws.close(); } catch { /* уже закрыт */ }
      } catch { /* уже закрыт */ }
      try { ws.close(); } catch { /* уже закрыт */ }
      killBrowser(child, exe, profile);
      await dropProfile(profile);
    }
  };
}

/* ------------------------------------------------------------ Firefox (BiDi) */

async function launchFirefox({ port, width, height, tag }) {
  const exe = BROWSERS.firefox;
  const profile = join(tmpdir(), `vedmak-bench-${tag || "firefox"}-${port}`);
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  // Чистый профиль без первого запуска, телеметрии и запросов; звук без жеста пользователя — как у Edge стенда
  writeFileSync(join(profile, "user.js"), [
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("browser.aboutwelcome.enabled", false);',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
    'user_pref("media.autoplay.default", 0);',
    'user_pref("media.autoplay.blocking_policy", 0);',
    'user_pref("app.update.disabledForTesting", true);'
  ].join("\n"));
  const child = spawn(exe, ["--headless", "--no-remote", "--profile", profile, `--remote-debugging-port=${port}`,
    `--width=${width}`, `--height=${height}`, "about:blank"], { stdio: "ignore" });
  let ws = null;
  for (let i = 0; i < 80 && !ws; i++) {
    await sleep(250);
    try {
      const sock = new WebSocket(`ws://127.0.0.1:${port}/session`);
      await new Promise((res, rej) => { sock.onopen = res; sock.onerror = rej; });
      ws = sock;
    } catch { /* ещё стартует */ }
  }
  if (!ws) { killBrowser(child, exe, profile); throw new Error(`Firefox на порту ${port} не поднялся`); }
  let id = 0;
  const pending = new Map();
  const errorFns = [];
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
    if (d.method === "log.entryAdded" && d.params?.level === "error") {
      const p = d.params;
      // Место ошибки — первые кадры стека (у Edge оно уже в тексте исключения): файл без адреса сервера и строка
      const frames = (p.stackTrace?.callFrames ?? []).slice(0, 3)
        .map(f => `${(f.functionName || "?")} ${String(f.url ?? "").replace(/^https?:\/\/[^/]+\//, "")}:${(f.lineNumber ?? 0) + 1}`);
      const text = (String(p.text ?? (p.args ?? []).map(a => a.value ?? "").join(" ")) + (frames.length ? `\n    at ${frames.join("\n    at ")}` : "")).slice(0, 900);
      for (const fn of errorFns) fn(text);
    }
  };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const s = await send("session.new", { capabilities: {} });
  if (s.type !== "success") { killBrowser(child, exe, profile); throw new Error(`Firefox: сессия BiDi не открылась (${s.message ?? s.error})`); }
  await send("session.subscribe", { events: ["log.entryAdded"] });
  const ctx = (await send("browsingContext.getTree", {})).result.contexts[0].context;
  await send("browsingContext.setViewport", { context: ctx, viewport: { width, height } });
  return {
    kind: "firefox", send,
    onError: fn => errorFns.push(fn),
    /** Значение возвращается через JSON, как returnByValue у Edge: BiDi отдаёт свою разметку типов. */
    async evalJs(expression, ms = 30 * 60000) {
      const wrapped = `(async () => { const __v = await (${expression}); return __v === undefined ? "__undef__" : JSON.stringify(__v); })()`;
      const r = await Promise.race([
        send("script.evaluate", { expression: wrapped, target: { context: ctx }, awaitPromise: true, resultOwnership: "none" }),
        sleep(ms).then(() => ({ type: "success", result: { type: "exception", exceptionDetails: { text: "TIMEOUT" } } }))]);
      if (r.type !== "success") throw new Error(`BiDi: ${r.error ?? ""} ${r.message ?? ""}`.slice(0, 1200));
      const res = r.result;
      if (res.type === "exception") throw new Error(JSON.stringify({ text: res.exceptionDetails?.text, stack: res.exceptionDetails?.stackTrace?.callFrames?.slice(0, 3) }).slice(0, 1200));
      const v = res.result?.value;
      if (v === "__undef__" || v === undefined) return undefined;
      return JSON.parse(v);
    },
    async navigate(url) { await send("browsingContext.navigate", { context: ctx, url, wait: "complete" }); },
    async reload() { await send("browsingContext.reload", { context: ctx, wait: "complete" }); },
    async shot(file) {
      const r = await send("browsingContext.captureScreenshot", { context: ctx });
      writeFileSync(file, Buffer.from(r.result.data, "base64"));
    },
    async close() {
      try { await Promise.race([send("browser.close", {}), sleep(2500)]); } catch { /* уже закрыт */ }
      try { ws.close(); } catch { /* уже закрыт */ }
      await sleep(500);
      killBrowser(child, exe, profile);
      await dropProfile(profile);
    }
  };
}
