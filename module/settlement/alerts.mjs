// Тревоги поселения (вынесено в лёгкий лист, чтобы realm-map.mjs и continent-bridge.mjs не тянули RulerCouncil).

/** Тревоги одного поселения (Совет и карта, PLAN 4.249): решение, осада, нехватка, бунт, бездомные. */
export function townAlerts(a) {
  const sys = a.system, sum = sys.summary, fc = sys.forecast;
  const out = [];
  if (sys.decisions.length) out.push("ждёт решения правителя");
  if (sys.siege.units.length) out.push(`в осаде ${sys.siege.weeks} нед.`);
  const short = [...new Set((fc.shortages ?? []).map(s => String(s.resource).toLowerCase()))];
  if (short.length) out.push(`не хватит — ${short.join(", ")}`);
  if (sum.revolt) out.push(`шанс бунта ${sum.revolt}%`);
  if (sum.homeless) out.push(`бездомных ${sum.homeless}`);
  return out;
}
