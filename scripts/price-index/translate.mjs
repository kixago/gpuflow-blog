// Prose translation with TranslateGemma on Ollama. Each segment goes alone,
// with its values as {0}, {1}, ... and its links as <a0>...</a0>; a reply
// that loses, adds or repeats one is thrown away and asked again.
//
// A translation memory per locale (data/price-index/tm/<locale>.json) keeps
// every segment that went out in a published post, so sentences that only
// change their numbers are never translated twice, and a correction made in
// the memory sticks.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Converter } from "opencc-js";
import { LANG, value } from "./format.mjs";

const OLLAMA = (process.env.PRICE_INDEX_OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
const MODEL = process.env.PRICE_INDEX_MODEL || "translategemma:12b";
// The same thread count as the support chat's calls: Ollama reloads the
// model when it changes.
const THREADS = Number(process.env.PRICE_INDEX_THREADS) || 16;
const TEMPERATURES = [0, 0.3, 0.6];
// A sentence and its prompt need a few hundred tokens. Ollama's default
// context sizes the model's working memory for far more than that, which
// the 27B model can't fit under the container's memory limit.
const CONTEXT = Number(process.env.PRICE_INDEX_CONTEXT) || 4096;
// Ollama restarts on its own after a crash; wait for it rather than lose the run.
const RETRY_WAITS = [30, 60, 120, 240];

// TranslateGemma slips simplified characters into Traditional Chinese.
// OpenCC turns them into Taiwan forms and leaves traditional text as it is.
const toTaiwan = Converter({ from: "cn", to: "twp" });
const script = (loc, s) => (loc === "zh_tw" ? toTaiwan(s) : s);

// The model sometimes names the currency next to a price that already shows
// its symbol ("0,35 € Euro", "¥1.41元"). Dropped from the template, so the
// memory keeps the clean form.
const WORDS =
  "US-Dollars?|Dollars?|dollars?|dólares|dólar|USD|Euros?|euros?|EUR|reais|долл\\.|доллар(?:ов|а)?|евро|دولار(?:ًا|ا|ات)?|ש\"ח|שקלים|שקל|रुपये|रुपए|रुपया|डॉलर";
// Chinese, Japanese and Korean put no space between words; symbols need none either.
const CJK_WORDS = "美元|人民币|人民幣|新台币|新台幣|元|円|ドル|원|달러|US\\$|NT\\$|R\\$|[€$₹₪¥￥₩]";
const AFTER = new RegExp(`(\\{\\d+\\})(?:\\s?(?:${WORDS})(?![\\p{L}\\p{M}])|\\s?(?:${CJK_WORDS}))`, "gu");
const BEFORE = new RegExp(`(?:(?<![\\p{L}\\p{M}])(?:${WORDS})\\s?|(?:${CJK_WORDS})\\s?)(\\{\\d+\\})`, "gu");
function plainValues(s, seg) {
  const kind = (tok) => seg?.vals?.[Number(tok.slice(1, -1))]?.t;
  const money = (m, tok) => (kind(tok) === "usd" || kind(tok) === "usd0" ? tok : m);
  return s
    .replace(AFTER, money)
    .replace(BEFORE, money)
    .replace(/(\{\d+\})\.(?=\s+\p{Ll})/gu, (m, tok) => (kind(tok) === "date" ? tok : m));
}

const list = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

// Names only the markers this text has: a general mention of tags made the
// model add link tags to sentences that had none.
function keep(text) {
  const out = [];
  const vals = text.match(/\{\d+\}/g) ?? [];
  if (vals.length) out.push(`The text contains the placeholder${vals.length > 1 ? "s" : ""} ${list(vals)}: copy each one exactly once into the translation, unchanged.`);
  const tags = [...text.matchAll(/<a(\d+)>/g)].map(([, i]) => `<a${i}> and </a${i}>`);
  if (tags.length) out.push(`Keep the tag pair${tags.length > 1 ? "s" : ""} ${list(tags)} around the words they enclose.`);
  if (text.includes("**")) out.push("Keep the ** markers.");
  return out.length ? ` ${out.join(" ")}` : "";
}

export function prompt(text, loc) {
  const [t, code] = LANG[loc];
  return `You are a professional English (en) to ${t} (${code}) translator. Your goal is to accurately convey the meaning and nuances of the original English text while adhering to ${t} grammar, vocabulary, and cultural sensitivities.${keep(text)} Produce only the ${t} translation, without any additional explanations or commentary. Please translate the following English text into ${t}:\n\n\n${text}`;
}

async function ask(text, loc, temperature) {
  const res = await fetch(`${OLLAMA}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: "user", content: prompt(text, loc) }],
      stream: false,
      keep_alive: "30m",
      options: { temperature, num_thread: THREADS, num_ctx: CONTEXT },
    }),
    signal: AbortSignal.timeout(600_000),
  });
  if (res.status >= 500) throw Object.assign(new Error(`Ollama answered ${res.status}`), { retry: true });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  const out = (await res.json()).message?.content?.trim();
  if (!out) throw new Error("Ollama's answer was empty");
  return out;
}

async function ollama(text, loc, temperature) {
  for (let i = 0; ; i++) {
    try {
      return await ask(text, loc, temperature);
    } catch (e) {
      // fetch throws a TypeError when the connection fails or drops.
      const retry = e.retry || e instanceof TypeError || e.name === "TimeoutError";
      if (!retry || i >= RETRY_WAITS.length) throw e;
      console.error(`  ${loc}: Ollama unreachable (${e.message}), retrying in ${RETRY_WAITS[i]}s`);
      await new Promise((r) => setTimeout(r, RETRY_WAITS[i] * 1000));
    }
  }
}

const tokens = (s) => (s.match(/\{\d+\}|<\/?a\d+>/g) ?? []).sort();

// Why a translated segment can't be used, or null.
export function problem(src, out) {
  if (/\n/.test(out)) return "line break";
  if (JSON.stringify(tokens(src)) !== JSON.stringify(tokens(out))) return `placeholders ${tokens(out).join(" ")}`;
  for (const [, i] of src.matchAll(/<a(\d+)>/g)) if (out.indexOf(`<a${i}>`) > out.indexOf(`</a${i}>`)) return "tag order";
  if ((src.match(/\*\*/g) ?? []).length !== (out.match(/\*\*/g) ?? []).length) return "bold markers";
  const r = out.length / src.length;
  if (r < 0.2 || r > 3) return `length ${r.toFixed(2)}`;
  if (out === src && /[a-z]{4}/.test(src.replace(/\{\d+\}|<[^>]+>/g, ""))) return "unchanged";
  return null;
}

// Strips what the model sometimes wraps an answer in, and link tags the
// source never had.
function tidy(src, out) {
  let s = out.replace(/^```\w*\n?|\n?```$/g, "").trim();
  if (/^["“«]/.test(s) && /["”»]$/.test(s) && !/^["“«]/.test(src)) s = s.slice(1, -1).trim();
  s = s.replace(/<\/?a(\d+)>/g, (m, i) => (src.includes(`<a${i}>`) ? m : ""));
  return s.replace(/\s*\n+\s*/g, " ").replace(/ {2,}/g, " ");
}

// Sentences of a segment, for a second try in smaller pieces. Splits only
// outside link tags.
function sentences(text) {
  const out = [];
  let cur = "";
  let depth = 0;
  for (const part of text.split(/(<\/?a\d+>)/)) {
    if (/^<a\d+>$/.test(part)) depth++;
    if (/^<\/a\d+>$/.test(part)) depth--;
    if (depth || part.startsWith("<")) {
      cur += part;
      continue;
    }
    const bits = part.split(/(?<=[.:;?!])\s+(?=[A-Z*{])/);
    cur += bits[0];
    for (const b of bits.slice(1)) {
      out.push(cur);
      cur = b;
    }
  }
  out.push(cur);
  return out.filter((s) => s.trim());
}

const JOIN = { ja: "", zh_cn: "", zh_tw: "" };

// GPU names and memory sizes go to the model as themselves: it keeps
// "RTX 3090" and "24 GB" far more reliably than "{1}". Each comes back as
// its placeholder, written either the English way or the target language's
// way ("24 Go"). Prices and percentages stay placeholders: languages write
// them too many ways ("0,63 US-Dollar", "40 Prozent") to map back. A value
// that is not unique in the text stays a placeholder too.
const AS_IS = new Set(["name", "gb"]);
const NONE = new Set();
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function literalValues(text, seg, loc, kinds) {
  const found = [];
  for (const [tok, i] of text.matchAll(/\{(\d+)\}/g)) {
    const v = seg?.vals[Number(i)];
    if (!v || !kinds.has(v.t)) continue;
    const forms = [...new Set([value(v, "en"), value(v, loc)])];
    found.push({ tok, en: forms[0], forms });
  }
  const plain = text.replace(/\{\d+\}/g, " ");
  const safe = found.filter(
    (f) =>
      found.filter((g) => g.forms.some((x) => f.forms.some((y) => x.includes(y) || y.includes(x)))).length === 1 &&
      !f.forms.some((x) => plain.includes(x)),
  );
  let send = text;
  for (const f of safe) send = send.replace(f.tok, () => f.en);
  const back = (out) => {
    let s = out;
    for (const f of safe) {
      const re = new RegExp(`(?<![\\w.,])(?:${f.forms.map(esc).join("|")})(?![\\w]|[.,]\\d)`, "g");
      if ((s.match(re) ?? []).length !== 1) return null;
      s = s.replace(re, f.tok);
    }
    return s;
  };
  return { send, back };
}

async function tryTranslate(src, loc, temperatures, log, seg, kinds = AS_IS) {
  let why = "";
  const { send, back } = literalValues(src, seg, loc, kinds);
  for (const temperature of temperatures) {
    const raw = script(loc, tidy(send, await ollama(send, loc, temperature)));
    const back_ = back(raw);
    const got = back_ === null ? null : plainValues(back_, seg);
    why = got === null ? "a name or number changed" : problem(src, got);
    if (!why) return { out: got };
    log(`  ${loc}: retry (${why}): ${src.slice(0, 60)}`);
  }
  return { why };
}

export const tmPath = (dir, loc) => `${dir}/tm/${loc}.json`;

export function loadTm(dir, loc) {
  const p = tmPath(dir, loc);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {};
}

export function saveTm(dir, loc, tm) {
  const p = tmPath(dir, loc);
  mkdirSync(dirname(p), { recursive: true });
  const sorted = Object.fromEntries(Object.entries(tm).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(p, `${JSON.stringify(sorted, null, 2)}\n`);
}

// Every segment of a post, with a path to put its translation back.
export function segments(doc) {
  const out = [
    [doc.title, (t, s) => (t.title = s)],
    ...doc.descriptions.map((d, i) => [d, (t, s) => (t.descriptions[i] = s)]),
    [doc.excerpt, (t, s) => (t.excerpt = s)],
  ];
  doc.faq.forEach((f, i) => {
    out.push([f.q, (t, s) => (t.faq[i].q = s)], [f.a, (t, s) => (t.faq[i].a = s)]);
  });
  doc.body.forEach((b, i) => {
    if (b.h2) out.push([b.h2, (t, s) => (t.body[i].h2 = s)]);
    if (b.p) out.push([b.p, (t, s) => (t.body[i].p = s)]);
    if (b.ul) b.ul.forEach((u, j) => out.push([u, (t, s) => (t.body[i].ul[j] = s)]));
  });
  return out;
}

const skeleton = (doc) => ({
  descriptions: [],
  faq: doc.faq.map(() => ({})),
  body: doc.body.map((b) => (b.ul ? { ul: [] } : {})),
});

// Translates a post into one locale. The description comes in three
// lengths; a language needs only one of them. `fresh` lists English texts the memory
// must not answer (they failed a gate last time); `mode` "none" uses the
// memory only. Returns { tr, used, missing, machine }: `used` maps every
// English text to the translation taken, `machine` the ones Ollama wrote.
export async function translateDoc(doc, loc, { tm, fresh = new Set(), mode = "ollama", attempt = 0, log = () => {} }) {
  const tr = skeleton(doc);
  const used = {};
  const machine = new Set();
  const missing = [];
  const descriptions = new Set(doc.descriptions.map((d) => d.text));
  const descMissing = [];
  for (const [seg, put] of segments(doc)) {
    const src = seg.text;
    let out = !fresh.has(src) && tm[src] !== undefined ? plainValues(script(loc, tm[src]), seg) : undefined;
    let why = out === undefined ? "not in memory" : "";
    if (out === undefined && mode === "ollama") {
      let r = await tryTranslate(src, loc, TEMPERATURES.slice(Math.min(attempt, 1)), log, seg);
      // Names as names didn't take: once more with every value a placeholder.
      if (r.out === undefined) r = await tryTranslate(src, loc, [0.3], log, seg, NONE);
      // Whole segment kept losing markers: try it a sentence at a time.
      const parts = r.out === undefined ? sentences(src) : [];
      if (parts.length > 1) {
        log(`  ${loc}: sentence by sentence: ${src.slice(0, 60)}`);
        const done = [];
        for (const p of parts) {
          let s = await tryTranslate(p, loc, TEMPERATURES.slice(0, 2), log, seg);
          if (s.out === undefined) s = await tryTranslate(p, loc, [0.3], log, seg, NONE);
          if (s.out === undefined) break;
          done.push(s.out);
        }
        const joined = done.join(JOIN[loc] ?? " ");
        if (done.length === parts.length && !problem(src, joined)) r = { out: joined };
      }
      if (r.out !== undefined) {
        out = r.out;
        machine.add(src);
      } else why = r.why;
    }
    if (out === undefined) {
      (descriptions.has(src) ? descMissing : missing).push(`${why}: ${src.slice(0, 80)}`);
    }
    if (out !== undefined) {
      put(tr, { text: out });
      used[src] = out;
    }
  }
  if (descMissing.length === descriptions.size) missing.push(...descMissing);
  return { tr, used, missing, machine };
}
