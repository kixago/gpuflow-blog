// Hard gates for a price index post, ported from last session's
// validate_idx.py. A locale that fails any of them is not published.
//
//   node scripts/price-index/validate.mjs <content-root> <slug>
//
// checks <content-root>/<locale>/<slug>.md for every locale against the
// English one and exits 1 if any fails.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import matter from "gray-matter";
import { CJK, LOCALES, appLocale } from "./format.mjs";

const SCRIPT = {
  he: /\p{Script=Hebrew}/u,
  ar: /\p{Script=Arabic}/u,
  hi: /\p{Script=Devanagari}/u,
  ru: /\p{Script=Cyrillic}/u,
  ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,
  ko: /\p{Script=Hangul}/u,
  zh_cn: /\p{Script=Han}/u,
  zh_tw: /\p{Script=Han}/u,
};

// Common characters written differently in Simplified and Traditional.
const SIMPLIFIED = "这们个为说时价产发电费与从后对应会买卖显图议计设实际专业";
const TRADITIONAL = "這們個為說時價產發電費與從後對應會買賣顯圖議計設實際專業";
const count = (s, set) => [...s].filter((c) => set.includes(c)).length;

const ENGLISH = new Set("the and of to is for with that at it which what each one this are were from than you your its they when".split(" "));

const FM_KEYS = ["title", "description", "excerpt", "pubDate", "category", "faq"];

const links = (body) => [...body.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
const normLinks = (ls, loc) =>
  ls
    .map((l) => l.replace(`/${loc}/`, "/L/").replace(`gpuflow.app/${appLocale(loc)}/`, "gpuflow.app/L/").replace(`gpuflow.app/${appLocale(loc)}`, "gpuflow.app/L"))
    .sort();
const tableRows = (body) => body.split("\n").filter((l) => l.startsWith("| ") && !l.startsWith("| ---")).length;
const headings = (body) => (body.match(/^## /gm) ?? []).length;
const prose = (body) => body.replace(/^\|.*\|$/gm, "");

function parse(md) {
  if (!/^---\n[\s\S]*?\n---\n/.test(md)) throw new Error("no front matter");
  const { data, content } = matter(md);
  return { fm: data, body: content };
}

// Errors for one locale's Markdown, measured against the English Markdown.
export function check(enMd, md, loc) {
  const errs = [];
  let en, p;
  try {
    en = parse(enMd);
    p = parse(md);
  } catch (e) {
    return { errs: [`front matter: ${e.message}`] };
  }
  const { fm, body } = p;
  if (fm.locale !== loc) errs.push(`locale ${fm.locale}`);
  for (const k of FM_KEYS) if (!fm[k] || (Array.isArray(fm[k]) && !fm[k].length)) errs.push(`missing ${k}`);
  if (fm.category !== "pricing") errs.push(`category ${fm.category}`);
  if ((fm.faq ?? []).length !== en.fm.faq.length) errs.push("faq count");
  if ((fm.faq ?? []).some((f) => !f?.question || !f?.answer)) errs.push("empty faq entry");
  const dl = [...(fm.description ?? "")].length;
  const tl = [...(fm.title ?? "")].length;
  const lo = CJK.has(loc) ? 92 : 120;
  if (dl < lo || dl > 175) errs.push(`description ${dl}`);
  if (tl < 20 || tl > 66) errs.push(`title ${tl}`);

  const ls = links(body);
  if (JSON.stringify(normLinks(ls, loc)) !== JSON.stringify(normLinks(links(en.body), "en"))) errs.push("links differ");
  const other = LOCALES.filter((x) => x !== loc && x !== "en");
  if (ls.some((l) => other.some((x) => l.includes(`/${x}/`) || l.includes(`gpuflow.app/${appLocale(x)}/`))) || (loc !== "en" && ls.some((l) => l.includes("/en/") || l.includes("gpuflow.app/en"))))
    errs.push("foreign-locale link");
  if (tableRows(body) !== tableRows(en.body)) errs.push(`table rows ${tableRows(body)}`);
  if (headings(body) !== headings(en.body)) errs.push("heading count");
  const all = md;
  if (/\{\d+\}|<\/?a\d+>|\{\{|<!--/.test(all)) errs.push("leftover marker");
  if (/[‎‏]/.test(all)) errs.push("bidi marks");

  const text = prose(body) + " " + [fm.title, fm.description, fm.excerpt].join(" ");
  if (SCRIPT[loc]) {
    const letters = [...text].filter((c) => /\p{L}/u.test(c));
    const share = letters.filter((c) => SCRIPT[loc].test(c)).length / Math.max(1, letters.length);
    if (share < 0.5) errs.push(`script share ${share.toFixed(2)}`);
  }
  if (loc === "zh_tw" && count(text, SIMPLIFIED) > 2) errs.push(`simplified characters ${count(text, SIMPLIFIED)}`);
  if (loc === "zh_cn" && count(text, TRADITIONAL) > 2) errs.push(`traditional characters ${count(text, TRADITIONAL)}`);
  if (loc !== "en") {
    const plain = text.replace(/\]\([^)]*\)/g, "]");
    if (/\b(the|and|with|which|that|is|for)\b(?:\W+\w+){3,}\W+\b(the|and|with|which)\b/.test(plain)) errs.push("English run");
  }
  // Latin-script languages have no script to measure: count English words.
  if (!SCRIPT[loc] && loc !== "en") {
    const words = text.replace(/\]\([^)]*\)/g, "]").toLowerCase().match(/\p{L}+/gu) ?? [];
    const share = words.filter((w) => ENGLISH.has(w)).length / Math.max(1, words.length);
    if (share > 0.03) errs.push(`English words ${share.toFixed(3)}`);
  }
  const ratio = body.length / en.body.length;
  if (ratio < 0.45 || ratio > 1.9) errs.push(`length ratio ${ratio.toFixed(2)}`);
  return { errs, title: tl, description: dl };
}

export const line = (loc, r) =>
  `${loc.padEnd(6)} ${r.errs.length ? `FAIL ${r.errs.join("; ")}` : "OK"}${r.title != null ? `  title=${r.title} desc=${r.description}` : ""}`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, slug] = process.argv.slice(2);
  if (!root || !slug) {
    console.error("usage: validate.mjs <content-root> <slug>");
    process.exit(2);
  }
  const read = (loc) => readFileSync(`${root}/${loc}/${slug}.md`, "utf8");
  const en = read("en");
  let bad = 0;
  for (const loc of LOCALES) {
    let r;
    try {
      r = check(en, read(loc), loc);
    } catch (e) {
      r = { errs: [e.message] };
    }
    console.log(line(loc, r));
    bad += r.errs.length > 0;
  }
  process.exit(bad ? 1 : 0);
}
