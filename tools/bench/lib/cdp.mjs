// Клиент тестового мира для проверок несколькими клиентами (tools/bench/players.mjs): вход нужным пользователем,
// ev(js) в странице, снимок. Ведущий и игрок — два браузера с разными профилями. Браузер — lib/browser.mjs:
// безголовый Edge (протокол отладки) или Firefox (WebDriver BiDi, `kind: "firefox"`, PLAN 4.335).
import { writeFileSync } from "node:fs";
import { launchBrowser } from "./browser.mjs";

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * @param {object} o
 * @param {string} o.url — адрес тестового Foundry (http://localhost:30014)
 * @param {string} o.user — id пользователя мира (пароль пустой)
 * @param {number} [o.port] — порт отладки этого браузера
 * @param {"edge"|"firefox"} [o.kind] — браузер
 */
export async function openClient({ url, user, port = 9640, width = 1400, height = 900, kind = "edge" }) {
  const b = await launchBrowser({ kind, port, width, height, tag: `client-${kind}`, hideScrollbars: true });
  const ev = expression => b.evalJs(expression);
  try {
    await b.navigate(`${url}/join`);
    await sleep(2000);
    await ev(`(async () => { for (let i = 0; i < 120 && !document.querySelector("select[name=userid]"); i++) await new Promise(r => setTimeout(r, 250));
      document.querySelector("select[name=userid]").value = ${JSON.stringify(user)}; document.querySelector("button[name=join]").click(); return 1; })()`);
    await sleep(2500);
    await ev(`(async () => { for (let i = 0; i < 480 && !(window.game?.ready && window.canvas?.ready); i++) await new Promise(r => setTimeout(r, 250));
      window.__errs = []; window.addEventListener("error", e => window.__errs.push(String(e.message)));
      window.addEventListener("unhandledrejection", e => window.__errs.push(String(e.reason?.message ?? e.reason))); return 1; })()`);
    await sleep(1500);
  } catch (err) {
    await b.close();
    throw err;
  }
  return {
    kind,
    send: b.send,
    ev,
    shot: file => b.shot(file),
    close: () => b.close()
  };
}

export { writeFileSync };
