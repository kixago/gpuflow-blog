// A post (English or translated segments) written out as Markdown for one
// locale: values in the locale's formats, links into the locale's pages.
import { CJK, TABLE_HEAD, appLocale, currencyOf, kwhUnit, money, gb, value } from "./format.mjs";

// The description's length gate (validate.mjs checks the same).
export const descriptionFits = (s, loc) => {
  const n = [...s].length;
  return n >= (CJK.has(loc) ? 92 : 120) && n <= 175;
};

const HEBREW = /[א-ת]$/;

export function localizeUrl(url, loc) {
  if (url.startsWith("/en/")) return `/${loc}/${url.slice(4)}`;
  return url.replace(/^https:\/\/gpuflow\.app\/en(\/|$)/, `https://gpuflow.app/${appLocale(loc)}$1`);
}

// One segment's text, tokens replaced. Throws on a token it can't fill.
export function fill(seg, text, loc) {
  let out = text.replace(/\{(\d+)\}/g, (m, i, at, all) => {
    const val = seg.vals[Number(i)];
    if (!val) throw new Error(`no value for ${m}`);
    const s = value(val, loc);
    // Hebrew joins a prefix letter to a Latin word or number with a hyphen.
    return loc === "he" && HEBREW.test(all.slice(0, at)) ? `-${s}` : s;
  });
  out = out.replace(/<a(\d+)>(.*?)<\/a\1>/g, (m, i, inner) => {
    const url = seg.links[Number(i)];
    if (!url) throw new Error(`no link for ${m}`);
    return `[${inner}](${localizeUrl(url, loc)})`;
  });
  return out;
}

function table(rows, loc) {
  const kwh = kwhUnit(loc);
  const head = TABLE_HEAD[loc];
  const out = [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`];
  for (const r of rows) {
    const net = r.watts ? money(r.netLo, loc) : "–";
    const be = r.watts ? `${money(r.breakEven, loc)}/${kwh}` : "–";
    out.push(`| ${r.name} | ${gb(r.vram, loc)} | ${money(r.lo, loc)} | ${money(r.me, loc)} | ${net} | ${be} |`);
  }
  return out.join("\n");
}

const q = (s) => JSON.stringify(s);

function pickDescription(doc, tr, loc) {
  const all = doc.descriptions
    .map((d, i) => (tr ? tr.descriptions[i] && fill(d, tr.descriptions[i].text, loc) : fill(d, d.text, loc)))
    .filter(Boolean);
  const fits = all.find((s) => descriptionFits(s, loc));
  if (fits) return fits;
  // All too long: cut the shortest that is still long enough, at a word or
  // clause break, the way the app cuts its meta descriptions.
  const long = all.filter((s) => [...s].length > 175).sort((a, b) => a.length - b.length)[0];
  return long ? clip(long, 174) : all[0];
}

function clip(s, max) {
  const chars = [...s].slice(0, max - 1);
  let cut = chars.length;
  for (let i = chars.length - 1; i > max * 0.7; i--) {
    if (/[\s,，、;；]/.test(chars[i])) {
      cut = i;
      break;
    }
  }
  return `${chars.slice(0, cut).join("").replace(/[\s,，、;；:：.。-]+$/, "")}…`;
}

// doc: english() output; tr: same shape with translated texts (or null for
// English); rows: table rows.
export function render(doc, tr, loc, { rows, pubDate }) {
  const t = (seg, path) => fill(seg, tr ? path(tr).text : seg.text, loc);
  const fm = [
    "---",
    `title: ${q(t(doc.title, (x) => x.title))}`,
    `description: ${q(pickDescription(doc, tr, loc))}`,
    `excerpt: ${q(t(doc.excerpt, (x) => x.excerpt))}`,
    `pubDate: ${pubDate}`,
    `locale: ${q(loc)}`,
    `category: "pricing"`,
    `featured: true`,
    `draft: false`,
    `author: "GPUFlow Team"`,
    "faq:",
    ...doc.faq.flatMap((f, i) => [
      `  - question: ${q(t(f.q, (x) => x.faq[i].q))}`,
      `    answer: ${q(t(f.a, (x) => x.faq[i].a))}`,
    ]),
    "---",
  ];
  const blocks = doc.body.flatMap((b, i) => {
    if (b.fx && currencyOf(loc) === "USD") return [];
    if (b.table) return table(rows, loc);
    if (b.h2) return `## ${t(b.h2, (x) => x.body[i].h2)}`;
    if (b.p) return t(b.p, (x) => x.body[i].p);
    return b.ul.map((s, j) => `- ${t(s, (x) => x.body[i].ul[j])}`).join("\n");
  });
  return `${fm.join("\n")}\n\n${blocks.join("\n\n")}\n`;
}
