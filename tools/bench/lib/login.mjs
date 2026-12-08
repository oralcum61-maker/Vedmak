// Вход ведущего в тестовый мир для отдельных замеров стенда (scroll-perf.mjs, look-same.mjs).
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Открыть /join, выбрать пользователя и дождаться готового мира и холста. Повторяет вход, если страница не успела. */
export async function joinWorld(b, { port = 30014, user = "iRVlIbuaU0okU3Ky" } = {}) {
  for (let attempt = 0; ; attempt++) {
    await b.navigate(`http://localhost:${port}/join`);
    await sleep(2500 + attempt * 2000);
    const state = await b.evalJs(`(async () => {
      for (let i = 0; i < 120 && !document.querySelector('select[name=userid]') && !window.game?.ready; i++) await new Promise(r => setTimeout(r, 250));
      if (window.game?.ready) return "in";
      const s = document.querySelector('select[name=userid]');
      if (!s) return "no-form:" + location.pathname + ":" + document.title;
      s.value = ${JSON.stringify(user)}; document.querySelector('button[name=join]').click(); return "clicked"; })()`, 60000);
    if (state === "clicked" || state === "in") break;
    if (attempt >= 3) throw new Error(`Вход не удался: ${state}`);
  }
  await sleep(3000);
  const ready = await b.evalJs(`(async () => { for (let i = 0; i < 480 && !(window.game?.ready && window.canvas?.ready); i++) await new Promise(r => setTimeout(r, 250)); return !!window.game?.ready; })()`, 180000);
  if (!ready) throw new Error("Мир не загрузился");
  await sleep(1500);
}
