// Monthly GPU price index: market data from GPUFlow's MCP server, the
// English post written from it, translations by TranslateGemma, hard gates
// on every locale. A locale that fails its gates after two retries is left
// out and reported; bad data publishes nothing.
//
//   node scripts/price-index/run.mjs [options]       (from the repo root)
//
//   --data FILE        use a saved list_gpu_models result instead of the MCP
//   --fx FILE          use saved exchange rates instead of Frankfurter
//   --today YYYY-MM-DD the run date (pubDate, data age check); default today, UTC
//   --translator X     ollama (default) or none (translation memory only)
//   --locales a,b      only these locales besides en (or PRICE_INDEX_LOCALES)
//   --out DIR          dry run: write the posts under DIR, touch nothing else
//   --report FILE      write the run's report as JSON
//   --force            run even if this month's post exists
//
// Without --out it writes the posts into src/content/blog, the data snapshot
// to data/price-index/YYYY-MM.json, the translation memory, and sets last
// month's post to featured: false. The report's `files` lists every path it
// wrote, for an explicit git add.
//
// Every language that passes its gates, in a dry run too, is kept in a
// cache outside the checkout ($STATE_DIRECTORY/tm-cache under systemd, or
// PRICE_INDEX_CACHE), so a later run only sends the model what is new or
// what failed. The repo's memory wins over the cache where both have a
// sentence. Exit codes: 0 done (or already
// published), 2 data failed its sanity checks, 3 English failed its gates.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { fetchModels, fetchRates, rows as toRows, sanity } from "./data.mjs";
import { english } from "./english.mjs";
import { CURRENCY, LOCALES, currencyOf, money, pct, setRates, slugMonth } from "./format.mjs";
import { render } from "./render.mjs";
import { loadTm, saveTm, tmPath, translateDoc } from "./translate.mjs";
import { check, line } from "./validate.mjs";

const { values: opt } = parseArgs({
  options: {
    data: { type: "string" },
    fx: { type: "string" },
    today: { type: "string" },
    translator: { type: "string", default: "ollama" },
    locales: { type: "string" },
    out: { type: "string" },
    report: { type: "string" },
    force: { type: "boolean", default: false },
  },
});

const CONTENT = "src/content/blog";
const DATA = "data/price-index";
const SITE = "https://blog.gpuflow.app";
const today = opt.today ?? new Date().toISOString().slice(0, 10);
const log = (...a) => console.error(...a);
const report = { today, status: "started", files: [], published: [], skipped: {}, validator: [] };

function finish(status, code) {
  report.status = status;
  if (opt.report) writeFileSync(opt.report, `${JSON.stringify(report, null, 2)}\n`);
  for (const l of report.validator) console.log(l);
  console.log(`status: ${status}`);
  process.exit(code);
}

const slugFor = (ym) => `gpu-price-index-${slugMonth(ym)}`;
const postPath = (loc, slug) => `${CONTENT}/${loc}/${slug}.md`;

// ---- data
const raw = opt.data ? JSON.parse(readFileSync(opt.data, "utf8")) : await fetchModels();
const { errs, asOf } = sanity(raw, today);
if (errs.length) {
  report.errors = errs;
  finish("data failed sanity checks", 2);
}
const ym = asOf.slice(0, 7);
const slug = slugFor(ym);
Object.assign(report, {
  ym,
  asOf,
  slug,
  monthYear: new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${asOf}T00:00:00Z`)),
  url: `${SITE}/en/${slug}/`,
});
if (!opt.out && !opt.force && existsSync(postPath("en", slug))) finish("already published", 0);

const { rows, excluded } = toRows(raw, asOf);
const prevYm = (existsSync(DATA) ? readdirSync(DATA) : [])
  .map((f) => f.match(/^(\d{4}-\d{2})\.json$/)?.[1])
  .filter((m) => m && m < ym)
  .sort()
  .at(-1);
let prev = null;
if (prevYm && existsSync(postPath("en", slugFor(prevYm)))) {
  const p = JSON.parse(readFileSync(`${DATA}/${prevYm}.json`, "utf8"));
  const pAsOf = sanity(p, `${prevYm}-28`).asOf;
  prev = { ym: prevYm, slug: slugFor(prevYm), asOf: pAsOf, rows: toRows(p, pAsOf).rows };
}
log(`${asOf}: ${rows.length} GPUs, excluded ${excluded.join(", ") || "none"}, previous ${prev?.slug ?? "none"}`);

// ---- exchange rates (a failure leaves every post in dollars)
const codes = [...new Set(Object.values(CURRENCY))].filter((c) => c !== "USD");
let fx = { rates: {}, date: null };
try {
  fx = opt.fx ? JSON.parse(readFileSync(opt.fx, "utf8")) : await fetchRates(codes);
} catch (e) {
  log(`exchange rates unavailable, all posts in US dollars: ${e.message}`);
  report.notes = [...(report.notes ?? []), `No exchange rates (${e.message}): every language priced in US dollars.`];
}
setRates(fx.rates);
report.fx = fx;
const missingFx = codes.filter((c) => !(fx.rates?.[c] > 0));
if (missingFx.length && Object.keys(fx.rates ?? {}).length)
  report.notes = [...(report.notes ?? []), `No rate for ${missingFx.join(", ")}: those languages priced in US dollars.`];
log(`currencies: ${LOCALES.map((l) => `${l} ${currencyOf(l)}`).join(", ")} (rates of ${fx.date ?? "none"})`);

// ---- English
const doc = english({ ym, asOf, today, rows, excluded, prev, fxDate: fx.date });
const ctx = { rows, pubDate: today };
const enMd = render(doc, null, "en", ctx);
const enCheck = check(enMd, enMd, "en");
report.validator.push(line("en", enCheck));
if (enCheck.errs.length) finish("English failed its gates", 3);
const posts = { en: enMd };

// ---- translations
const only = opt.locales ?? process.env.PRICE_INDEX_LOCALES;
const wanted = only ? only.split(",") : LOCALES;
const CACHE =
  process.env.PRICE_INDEX_CACHE ||
  (process.env.STATE_DIRECTORY ? `${process.env.STATE_DIRECTORY}/tm-cache` : null);
const used = {};
for (const loc of LOCALES.filter((l) => l !== "en" && wanted.includes(l))) {
  // Segments this run already got right are kept between attempts.
  const tm = { ...(CACHE ? loadTm(CACHE, loc) : {}), ...loadTm(DATA, loc) };
  const fresh = new Set();
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    log(`${loc}: attempt ${attempt + 1}`);
    const t = await translateDoc(doc, loc, { tm, fresh, mode: opt.translator, attempt, log });
    for (const [src, out] of Object.entries(t.used)) tm[src] = out;
    if (t.missing.length) {
      last = { errs: [`untranslated ${t.missing.length}: ${t.missing[0]}`] };
      log(`${loc}: attempt ${attempt + 1} failed: ${last.errs[0]}`);
      if (opt.translator === "none") break;
      continue;
    }
    let md;
    try {
      md = render(doc, t.tr, loc, ctx);
      last = check(enMd, md, loc);
    } catch (e) {
      last = { errs: [e.message] };
    }
    if (!last.errs.length) {
      posts[loc] = md;
      used[loc] = t.used;
      if (CACHE) saveTm(CACHE, loc, { ...loadTm(CACHE, loc), ...t.used });
      break;
    }
    log(`${loc}: attempt ${attempt + 1} failed: ${last.errs.join("; ")}`);
    if (last.errs.some((e) => e.startsWith("title"))) fresh.add(doc.title.text);
    if (last.errs.some((e) => e.startsWith("description"))) for (const d of doc.descriptions) fresh.add(d.text);
    const general = last.errs.filter((e) => !/^(title|description) /.test(e));
    if (general.length) for (const s of attempt ? Object.keys(t.used) : t.machine) fresh.add(s);
    if (opt.out) posts[`_failed/${loc}`] = md;
  }
  report.validator.push(line(loc, last));
  if (last.errs.length) report.skipped[loc] = last.errs;
}
report.published = Object.keys(posts).filter((k) => !k.startsWith("_"));
report.urls = report.published.map((loc) => `${SITE}/${loc}/${slug}/`);
report.reddit = reddit({ asOf, rows, prev, url: `${SITE}/en/${slug}/?utm_source=reddit&utm_medium=social` });

// ---- write
const write = (path, s) => {
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  writeFileSync(path, s);
  report.files.push(path);
};
if (opt.out) {
  for (const [loc, md] of Object.entries(posts)) if (md) write(`${opt.out}/${loc}/${slug}.md`, md);
  write(`${opt.out}/reddit.md`, report.reddit);
  write(`${opt.out}/data.json`, `${JSON.stringify(raw, null, 2)}\n`);
  write(`${opt.out}/fx.json`, `${JSON.stringify(fx, null, 2)}\n`);
  finish("dry run", 0);
}
for (const loc of report.published) write(postPath(loc, slug), posts[loc]);
write(`${DATA}/${ym}.json`, `${JSON.stringify(raw, null, 2)}\n`);
write(`${DATA}/${ym}.fx.json`, `${JSON.stringify(fx, null, 2)}\n`);
for (const [loc, entries] of Object.entries(used)) {
  saveTm(DATA, loc, { ...loadTm(DATA, loc), ...entries });
  report.files.push(tmPath(DATA, loc));
}
if (prev)
  for (const loc of LOCALES) {
    const p = postPath(loc, prev.slug);
    if (!existsSync(p)) continue;
    const s = readFileSync(p, "utf8");
    const t = s.replace(/^featured: true$/m, "featured: false");
    if (t !== s) write(p, t);
  }
finish("written", 0);

// The ready-to-paste Reddit post, English numbers only.
function reddit({ asOf, rows, prev, url }) {
  const by = new Map(rows.map((r) => [r.name, r]));
  const $ = (x) => money(x, "en");
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${asOf}T00:00:00Z`));
  const monthYear = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${asOf}T00:00:00Z`));
  const r4090 = by.get("RTX 4090");
  const pts = [];
  const c48 = rows.filter((r) => r.vram === 48).sort((a, b) => a.me - b.me)[0];
  if (c48 && r4090) pts.push(`**48 GB against 24 GB:** median ${c48.name} offer was ${$(c48.me)}/hr vs ${$(r4090.me)} for a 4090.`);
  const c24 = rows.filter((r) => r.vram === 24).sort((a, b) => a.me - b.me)[0];
  if (c24 && r4090 && c24 !== r4090) pts.push(`**${c24.name} is the cheapest 24 GB card:** ${$(c24.lo)}–${$(c24.me).slice(1)}/hr, ${pct((c24.me / r4090.me) * 100, "en")} of a 4090.`);
  const r5090 = by.get("RTX 5090");
  if (r5090 && r4090) pts.push(`**5090 costs ${pct((r5090.me / r4090.me - 1) * 100, "en")} more than a 4090** (${$(r5090.me)} vs ${$(r4090.me)} median) for ${pct((r5090.vram / r4090.vram - 1) * 100, "en")} more VRAM.`);
  const be = ["GTX 1080 Ti", "RTX 3090", "RTX 4090"].map((n) => by.get(n)).filter((r) => r?.watts);
  if (be.length === 3) pts.push(`**Old cards can lose money:** a GTX 1080 Ti rented at the cheap end only pays below ~${$(be[0].breakEven)}/kWh. A 3090 breaks even around ${$(be[1].breakEven)}/kWh, a 4090 around ${$(be[2].breakEven)}.`);
  if (prev) {
    const before = new Map(prev.rows.map((r) => [r.name, r.me]));
    const moves = rows.filter((r) => before.has(r.name)).map((r) => [r, (r.me / before.get(r.name) - 1) * 100]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    const top = moves.filter(([, c]) => Math.abs(c) >= 5).slice(0, 3);
    if (top.length) pts.push(`**Biggest moves since last month:** ${top.map(([r, c]) => `${r.name} ${c > 0 ? "+" : "−"}${pct(Math.abs(c), "en")}`).join(", ")}.`);
  }
  const pick = ["H100 PCIe", "RTX A6000", "RTX 5090", "RTX 4090", "RTX 3090", "RTX 4080", "RTX 4060 Ti 16GB", "RTX 3060"].map((n) => by.get(n)).filter(Boolean);
  return [
    `**What GPUs rent for per hour, ${monthYear}, and when renting yours out stops paying**`,
    "",
    `I pulled on-demand rental prices for ${rows.length} GPUs from a major GPU rental marketplace on ${day}, plus what each one nets its owner after a 12% platform fee and electricity.`,
    "",
    ...pts.map((p) => `- ${p}`),
    "",
    "| GPU | VRAM | Cheap end | Median |",
    "|---|---|---|---|",
    ...pick.map((r) => `| ${r.name} | ${r.vram} GB | ${$(r.lo)} | ${$(r.me)} |`),
    "",
    "Cheap end = 10th percentile of offers. Break-even uses full rated board power, so real cards do a bit better.",
    "",
    `Full table for all ${rows.length} cards and the method: ${url}`,
    "",
    "Disclosure: I run GPUFlow, a small GPU rental marketplace. I post this monthly so we can see where prices go.",
    "",
  ].join("\n");
}
