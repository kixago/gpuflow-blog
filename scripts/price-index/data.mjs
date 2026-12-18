// Market data for the price index: GPUFlow's public MCP tool list_gpu_models.
// Only other_sites_usd_per_hour is used (low = 10th percentile of offers,
// high = median). gpuflow_typical_usd_per_hour is never read: it is the
// market low, not a GPUFlow price.

export const MCP_URL = process.env.PRICE_INDEX_MCP_URL || "https://gpuflow.app/mcp";

// Earnings, as estimate_gpu_earnings works them out.
export const FEE = 0.12;
export const KWH = 0.15;
export const HOURS = 8 * 30;

// A model whose median is more than this many times its low is left out:
// its offers spread too widely for a useful median (GTX 1650 in December).
const MAX_SPREAD = 5;
const MIN_MODELS = 40;
const MAX_AGE_DAYS = 7;
const PRICE_BOUNDS = [0.01, 50];

// The day's exchange rates for the posts' currencies, per US dollar, from
// Frankfurter (as the app uses). Rows that look wrong are dropped; a
// currency without a rate stays in dollars (format.mjs).
const FX_URL = process.env.PRICE_INDEX_FX_URL || "https://api.frankfurter.dev/v2/rates";

export async function fetchRates(codes) {
  const url = new URL(FX_URL);
  url.searchParams.set("base", "usd");
  url.searchParams.set("quotes", codes.join(",").toLowerCase());
  const res = await fetch(url, {
    headers: { "User-Agent": "gpuflow-price-index/1.0 (+https://gpuflow.app)" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Frankfurter answered ${res.status}`);
  const rows = await res.json();
  const rates = {};
  let date = null;
  for (const r of Array.isArray(rows) ? rows : []) {
    if (r?.base !== "USD" || !codes.includes(r.quote)) continue;
    if (!(Number.isFinite(r.rate) && r.rate > 0 && r.rate < 1_000_000)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) continue;
    rates[r.quote] = r.rate;
    if (!date || r.date > date) date = r.date;
  }
  return { rates, date };
}

export async function fetchModels() {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "User-Agent": "gpuflow-price-index/1.0",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "list_gpu_models", arguments: {} },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`MCP answered ${res.status}`);
  const msg = await res.json();
  if (msg.error) throw new Error(`MCP error: ${msg.error.message}`);
  const data = msg.result?.structuredContent;
  if (!data?.models?.length) throw new Error("MCP returned no models");
  return data;
}

// Problems that stop the whole run: nothing is published.
export function sanity(data, today) {
  const errs = [];
  const priced = data.models.filter((m) => m.other_sites_usd_per_hour);
  const asOf = [...new Set(priced.map((m) => m.other_sites_usd_per_hour.as_of))].sort();
  const newest = asOf.at(-1);
  if (!newest) errs.push("no model has market prices");
  else {
    const age = (Date.parse(today) - Date.parse(newest)) / 86_400_000;
    if (age > MAX_AGE_DAYS) errs.push(`newest market data is ${newest}, ${Math.round(age)} days old`);
  }
  const fresh = priced.filter((m) => m.other_sites_usd_per_hour.as_of === newest);
  if (fresh.length < MIN_MODELS) errs.push(`only ${fresh.length} models priced on ${newest} (need ${MIN_MODELS})`);
  for (const m of fresh) {
    const { low, high } = m.other_sites_usd_per_hour;
    const [lo, hi] = PRICE_BOUNDS;
    if (!(low >= lo && high <= hi && low <= high)) errs.push(`${m.name}: low ${low}, median ${high} out of bounds`);
    if (!(m.vram_gb > 0)) errs.push(`${m.name}: no VRAM`);
  }
  return { errs, asOf: newest };
}

const earn = (rate, watts) => rate * HOURS * (1 - FEE) - (watts * HOURS * KWH) / 1000;

// Table rows: the models priced on the newest day, largest VRAM first, then
// dearest first.
export function rows(data, asOf) {
  const out = [];
  const excluded = [];
  for (const m of data.models) {
    const o = m.other_sites_usd_per_hour;
    if (!o || o.as_of !== asOf) continue;
    if (o.high / o.low > MAX_SPREAD) {
      excluded.push(m.name);
      continue;
    }
    const w = m.rated_watts || null;
    out.push({
      name: m.name,
      vram: m.vram_gb,
      watts: w,
      lo: o.low,
      me: o.high,
      netLo: w ? earn(o.low, w) : null,
      netMe: w ? earn(o.high, w) : null,
      breakEven: w ? (o.low * (1 - FEE)) / (w / 1000) : null,
    });
  }
  out.sort((a, b) => b.vram - a.vram || b.me - a.me || a.name.localeCompare(b.name));
  return { rows: out, excluded: excluded.sort() };
}
