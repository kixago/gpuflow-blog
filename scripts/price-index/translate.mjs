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
import { LANG } from "./format.mjs";

const OLLAMA = (process.env.PRICE_INDEX_OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
const MODEL = process.env.PRICE_INDEX_MODEL || "translategemma:12b";
// The same thread count as the support chat's calls: Ollama reloads the
// model when it changes.
const THREADS = Number(process.env.PRICE_INDEX_THREADS) || 16;
const TEMPERATURES = [0, 0.3, 0.6];

export function prompt(text, loc) {
  const [t, code] = LANG[loc];
  return `You are a professional English (en) to ${t} (${code}) translator. Your goal is to accurately convey the meaning and nuances of the original English text while adhering to ${t} grammar, vocabulary, and cultural sensitivities. Keep every placeholder such as {0}, every tag such as <a0> and </a0>, and every ** exactly as written. Produce only the ${t} translation, without any additional explanations or commentary. Please translate the following English text into ${t}:\n\n\n${text}`;
}

async function ollama(text, loc, temperature) {
  const res = await fetch(`${OLLAMA}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: "user", content: prompt(text, loc) }],
      stream: false,
      keep_alive: "30m",
      options: { temperature, num_thread: THREADS },
    }),
    signal: AbortSignal.timeout(600_000),
  });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  const out = (await res.json()).message?.content?.trim();
  if (!out) throw new Error("Ollama's answer was empty");
  return out;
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

// Strips what the model sometimes wraps an answer in.
function tidy(src, out) {
  let s = out.replace(/^```\w*\n?|\n?```$/g, "").trim();
  if (/^["“«]/.test(s) && /["”»]$/.test(s) && !/^["“«]/.test(src)) s = s.slice(1, -1).trim();
  // Lists: some answers repeat the bullet or join lines.
  return s.replace(/\s*\n+\s*/g, " ");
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

// Translates a post into one locale. `fresh` lists English texts the memory
// must not answer (they failed a gate last time); `mode` "none" uses the
// memory only. Returns { tr, used, missing, machine }: `used` maps every
// English text to the translation taken, `machine` the ones Ollama wrote.
export async function translateDoc(doc, loc, { tm, fresh = new Set(), mode = "ollama", attempt = 0, log = () => {} }) {
  const tr = skeleton(doc);
  const used = {};
  const machine = new Set();
  const missing = [];
  for (const [seg, put] of segments(doc)) {
    const src = seg.text;
    let out = !fresh.has(src) ? tm[src] : undefined;
    if (out === undefined && mode === "ollama") {
      let why = "";
      for (const temperature of TEMPERATURES.slice(Math.min(attempt, 1))) {
        const got = tidy(src, await ollama(src, loc, temperature));
        why = problem(src, got);
        if (!why) {
          out = got;
          machine.add(src);
          break;
        }
        log(`  ${loc}: retry (${why}): ${src.slice(0, 60)}`);
      }
      if (out === undefined) missing.push(`${why}: ${src.slice(0, 80)}`);
    } else if (out === undefined) {
      missing.push(`not in memory: ${src.slice(0, 80)}`);
    }
    if (out !== undefined) {
      put(tr, { text: out });
      used[src] = out;
    }
  }
  return { tr, used, missing, machine };
}
