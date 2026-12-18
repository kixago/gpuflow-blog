// The English post, written from the data. Every number, date and GPU name
// is a typed value ({0}, {1}, ...) and every link a tag (<a0>text</a0>), so
// the translator only ever sees prose. A block is { h2 }, { p }, { ul } or
// { table }; each piece of prose is a segment { text, vals, links }.
import { FEE, KWH } from "./data.mjs";

const v = (t, x, extra = {}) => ({ __v: true, t, v: x, ...extra });
const usd = (x) => v("usd", x);
const usd0 = (x) => v("usd0", x);
const pct = (x) => v("pct", x);
const num = (x, dp = 1) => v("num", x, { dp });
const int = (x) => v("int", x);
const gbv = (x) => v("gb", x);
const day = (iso) => v("date", iso);
const month = (iso) => v("month", iso);
const gpu = (r) => v("name", typeof r === "string" ? r : r.name);
const link = (href, text) => ({ __l: true, href, text });

function seg(strings, ...parts) {
  let text = strings[0];
  const vals = [];
  const links = [];
  parts.forEach((p, i) => {
    if (p?.__l) {
      text += `<a${links.length}>${p.text}</a${links.length}>`;
      links.push(p.href);
    } else if (p?.__v) {
      text += `{${vals.length}}`;
      vals.push(p);
    } else {
      text += String(p);
    }
    text += strings[i + 1];
  });
  return { text, vals, links };
}

// "an RTX 4090", "a GTX 1080 Ti": letters said with a leading vowel sound.
const article = (name) => (/^(?:[AEFHILMNORSX][A-Z0-9]|[AEIOU][a-z])/.test(name) ? "an" : "a");
const An = (name) => (article(name) === "an" ? "An" : "A");

const VRAM_GUIDE = "/en/which-ai-models-fit-your-gpu-vram/";
const EARN_GUIDE = "/en/how-much-can-you-earn-renting-out-your-gpu/";
const SAFE_GUIDE = "/en/is-it-safe-to-rent-out-your-gpu/";
const BILLING_GUIDE = "/en/per-second-vs-hourly-gpu-billing/";
const CALCULATOR = "https://gpuflow.app/en/rent-out-your-gpu";

// Cards named in the owner list, when they have prices and rated power.
const OWNER_CARDS = ["RTX 5090", "RTX 4090", "RTX 4080", "RTX 3090", "RTX 3060", "GTX 1080 Ti"];
const ANCHORS = ["RTX 4090", "RTX 3090", "H100 PCIe"];
const MOVE = 5; // percent; smaller changes month to month are noise

const nextMonth = (ym) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

const joinAnd = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

// d: { ym, asOf, today, rows, excluded, prev: { ym, slug, rows } | null }
export function english(d) {
  const by = new Map(d.rows.map((r) => [r.name, r]));
  const has = (n) => by.has(n);
  const get = (n) => by.get(n);
  const r4090 = get("RTX 4090");
  const N = d.rows.length;
  const owner = OWNER_CARDS.filter((n) => get(n)?.watts).map(get).sort((a, b) => b.netLo - a.netLo);
  const loser = owner.find((r) => r.netLo < 0);
  const c48 = d.rows.filter((r) => r.vram === 48).sort((a, b) => a.me - b.me)[0];
  const c24 = d.rows.filter((r) => r.vram === 24).sort((a, b) => a.me - b.me || a.lo - b.lo)[0];
  const sameAs4090 = r4090 && c48 && Math.abs(c48.me / r4090.me - 1) <= 0.1;
  const byMe = [...d.rows].sort((a, b) => a.me - b.me);
  const lowBreakEven = d.rows.filter((r) => r.breakEven != null && r.breakEven < 0.2).sort((a, b) => a.breakEven - b.breakEven);

  // ---- front matter
  const title = seg`GPU Rental Prices, ${month(d.asOf)}: What ${int(N)} GPUs Rent For Per Hour`;
  // Three lengths: translations run longer (German, Spanish) or much shorter
  // (CJK) than English, and the description has a length gate. The renderer
  // takes the first that fits, in this order.
  const descriptions = [
    seg`Hourly rental prices for ${int(N)} GPUs on ${day(d.asOf)}, from the ${gpu(byMe[0])} to the ${gpu(byMe.at(-1))}, and what each one earns its owner after fees and electricity.`,
    seg`Hourly rental prices for ${int(N)} GPUs on ${day(d.asOf)}, and what each one earns its owner after fees and electricity.`,
    seg`Hourly rental prices for ${int(N)} GPUs on ${day(d.asOf)}, from the ${gpu(byMe[0])} to the ${gpu(byMe.at(-1))}, and what each one earns its owner after fees and electricity. Each card gets its cheap-end and median price, and the electricity price at which renting it out stops paying.`,
  ];

  const exSegs = [];
  if (sameAs4090) exSegs.push(seg`A 48 GB ${gpu(c48)} rents for about the same as a 24 GB ${gpu(r4090)}.`);
  else if (r4090 && has("RTX 5090"))
    exSegs.push(seg`An ${gpu("RTX 5090")} rents for ${pct((get("RTX 5090").me / r4090.me - 1) * 100)} more than an ${gpu(r4090)}.`);
  if (loser) exSegs.push(seg`${An(loser.name)} ${gpu(loser)} can cost its owner money.`);
  else if (r4090?.watts) exSegs.push(seg`An ${gpu(r4090)} keeps paying its owner up to about ${usd(r4090.breakEven)} per kWh.`);
  exSegs.push(seg`Here are this month's hourly prices for ${int(N)} GPUs, and the electricity price at which each one stops paying.`);
  const excerpt = sentences(exSegs);

  const faq = [];
  if (r4090)
    faq.push({
      q: seg`How much does it cost to rent an RTX 4090 per hour in ${month(d.asOf)}?`,
      a: seg`On ${day(d.asOf)} the cheap end of ${gpu(r4090)} offers was ${usd(r4090.lo)} per hour and the median offer was ${usd(r4090.me)}, for on-demand rental of one GPU.`,
    });
  if (c24)
    faq.push({
      q: seg`What is the cheapest GPU with 24 GB of VRAM to rent?`,
      a:
        r4090 && c24 !== r4090
          ? seg`As of ${day(d.asOf)}, the cheapest 24 GB card was the ${gpu(c24)}: ${usd(c24.lo)} per hour at the cheap end and ${usd(c24.me)} at the median. An ${gpu(r4090)} cost about ${num(r4090.me / c24.me)} times as much.`
          : seg`As of ${day(d.asOf)}, the cheapest 24 GB card was the ${gpu(c24)}: ${usd(c24.lo)} per hour at the cheap end and ${usd(c24.me)} at the median.`,
    });
  const old = get("GTX 1080 Ti")?.watts ? get("GTX 1080 Ti") : lowBreakEven[0];
  const r3090 = get("RTX 3090");
  if (old && r3090?.watts && r4090?.watts)
    faq.push({
      q: seg`Is it worth renting out an old GPU?`,
      a: seg`It depends on your electricity price. Renting ${article(old.name)} ${gpu(old)} at the cheap end of the market only pays while electricity costs less than about ${usd(old.breakEven)} per kWh. An ${gpu(r3090)} pays up to about ${usd(r3090.breakEven)} per kWh and an ${gpu(r4090)} up to about ${usd(r4090.breakEven)}, measured at full rated board power.`,
    });
  faq.push({
    q: seg`How were these prices measured?`,
    a: seg`They are on-demand asking prices per GPU-hour seen on a major GPU rental marketplace on ${day(d.asOf)}. The cheap end is the 10th percentile of offers for each model and the median is the middle offer.`,
  });

  // ---- body
  const body = [];
  const P = (s) => body.push({ p: s });
  const H = (s) => body.push({ h2: s });
  const UL = (items) => body.push({ ul: items });

  const anchors = ANCHORS.filter(has).map(get);
  if (anchors.length) {
    const parts = anchors.map((r, i) => seg`${article(r.name)} ${gpu(r)} ${i ? "for" : "rented for"} ${usd(r.lo)} to ${usd(r.me)}${i ? "" : " an hour"}`);
    const lead = seg`On ${day(d.asOf)}, `;
    const tail = [];
    if (sameAs4090) tail.push(seg` A 48 GB ${gpu(c48)} cost about the same as a 24 GB ${gpu(r4090)}.`);
    tail.push(
      loser
        ? seg` For owners, the hourly price is only half the story: at ${usd(KWH)} per kWh, ${article(loser.name)} ${gpu(loser)} rented at the cheap end of the market costs more in electricity than it earns.`
        : seg` For owners, the hourly price is only half the story: electricity decides how much of it they keep.`,
    );
    P(concat([lead, joinSegs(parts, ", ", " and "), seg`.`, ...tail]));
  }
  P(
    d.prev
      ? concat([
          seg`GPUFlow publishes this index every month: what GPUs rent for, and what renting one out earns its owner. Changes below are against the `,
          seg`${link(`/en/${d.prev.slug}/`, "previous index")}`,
          seg`, from ${month(d.prev.asOf)}.`,
        ])
      : seg`This is the first monthly GPU price index from GPUFlow. Each month we publish what GPUs rent for and what renting one out earns its owner, so you can see where prices are heading.`,
  );

  H(seg`How we measured`);
  const tableNote = [seg`The table covers the ${int(N)} GPUs that had market prices that day.`];
  if (d.excluded.length === 1)
    tableNote.push(seg` We left out the ${gpu(d.excluded[0])}, whose offers spread too widely to give a useful median.`);
  else if (d.excluded.length > 1)
    tableNote.push(seg` We left out ${int(d.excluded.length)} models whose offers spread too widely to give a useful median: ${gpu(d.excluded.join(", "))}.`);
  if (d.rows.some((r) => !r.watts)) tableNote.push(seg` A dash means we don't have the card's rated power on file.`);
  UL([
    seg`**Prices** are on-demand asking prices for one GPU per hour, seen on a major GPU rental marketplace on ${day(d.asOf)}. They are what renters were offered, not what they paid.`,
    seg`**Cheap end** is the 10th percentile: one offer in ten was cheaper. **Median** is the middle offer.`,
    seg`**Owner keeps per month** is what a GPU listed at the cheap-end price earns on GPUFlow when it is rented 8 hours a day for 30 days: the rent, less GPUFlow's ${pct(FEE * 100)} fee, less electricity at ${usd(KWH)} per kWh at the card's full rated board power. It is a calculation, not a forecast; real earnings depend on demand.`,
    seg`**Break-even electricity** is the electricity price at which that rent and the power bill cancel out. Most cards draw less than their rated power under real workloads, so the true break-even is usually higher.`,
    concat(tableNote),
  ]);
  // Shown only in languages priced in another currency (render.mjs).
  body.push({
    fx: true,
    p: seg`Prices on this page are converted from US dollars using exchange rates from ${day(d.fxDate ?? d.asOf)}.`,
  });

  H(seg`${month(d.asOf)} prices`);
  body.push({ table: true });

  if (d.prev) {
    const before = new Map(d.prev.rows.map((r) => [r.name, r]));
    const both = d.rows.filter((r) => before.has(r.name));
    const moves = both
      .map((r) => ({ r, was: before.get(r.name).me, ch: (r.me / before.get(r.name).me - 1) * 100 }))
      .filter((m) => Math.abs(m.ch) >= MOVE);
    const up = moves.filter((m) => m.ch > 0).sort((a, b) => b.ch - a.ch).slice(0, 3);
    const down = moves.filter((m) => m.ch < 0).sort((a, b) => a.ch - b.ch).slice(0, 3);
    H(seg`What changed since ${month(d.prev.asOf)}`);
    if (up.length || down.length) {
      P(seg`Median prices against the previous index, for the ${int(both.length)} GPUs priced both times. ${int(moves.length)} moved by ${pct(MOVE)} or more; the largest moves:`);
      UL(
        [...up, ...down].map((m) =>
          m.ch > 0
            ? seg`**${gpu(m.r)}:** up ${pct(m.ch)}, from ${usd(m.was)} to ${usd(m.r.me)}`
            : seg`**${gpu(m.r)}:** down ${pct(-m.ch)}, from ${usd(m.was)} to ${usd(m.r.me)}`,
        ),
      );
    } else {
      P(seg`No median price moved by ${pct(MOVE)} or more against the previous index, across the ${int(both.length)} GPUs priced both times.`);
    }
  }

  H(seg`What stands out`);
  const vramLink = link(VRAM_GUIDE, "which AI models fit your GPU's VRAM");
  if (sameAs4090)
    P(seg`**48 GB for the price of 24 GB.** The median ${gpu(c48)} offer was ${usd(c48.me)} an hour against ${usd(r4090.me)} for an ${gpu(r4090)}. The 4090 is much faster, but if your model needs more than 24 GB of VRAM, the ${gpu(c48)} runs it without splitting it across two cards. Our guide to ${vramLink} shows where that line falls.`);
  else if (c48 && r4090)
    P(seg`**The cheapest 48 GB card is the ${gpu(c48)}.** Its median offer was ${usd(c48.me)} an hour against ${usd(r4090.me)} for an ${gpu(r4090)}. If your model needs more than 24 GB of VRAM, it runs it without splitting it across two cards. Our guide to ${vramLink} shows where that line falls.`);
  if (c24 && r4090 && c24 !== r4090)
    P(seg`**The ${gpu(c24)} is the cheapest 24 GB card.** Its median price of ${usd(c24.me)} is ${pct((c24.me / r4090.me) * 100)} of what an ${gpu(r4090)} costs. For inference on models that fit in 24 GB, that is often the better buy per hour.`);
  const r5090 = get("RTX 5090");
  if (r5090 && r4090 && r5090.me > r4090.me)
    P(seg`**The ${gpu(r5090)} costs ${pct((r5090.me / r4090.me - 1) * 100)} more than an ${gpu(r4090)} for ${pct((r5090.vram / r4090.vram - 1) * 100)} more VRAM.** Its median was ${usd(r5090.me)} against ${usd(r4090.me)}. You pay for the speed and the ${gbv(r5090.vram)}, so it makes sense when one of them is what limits you.`);
  const h100 = get("H100 PCIe");
  if (h100 && r4090)
    P(seg`**An ${gpu(h100)} costs about ${num(h100.me / r4090.me)} times as much as an ${gpu(r4090)}.** Their median prices were ${usd(h100.me)} and ${usd(r4090.me)}. For jobs that fit on a consumer card, the consumer card is far cheaper per hour; the data-center card earns its price on work that needs its ${gbv(h100.vram)} of memory or its bandwidth.`);

  H(seg`Is your GPU worth renting out?`);
  if (owner.length) {
    P(seg`At ${usd(KWH)} per kWh and 8 rented hours a day, a GPU listed at the cheap end of the market leaves its owner, each month:`);
    UL(
      owner.map((r) =>
        r.netLo >= 0.5
          ? seg`**${gpu(r)}:** about ${usd0(r.netLo)}`
          : r.netLo > -1
            ? seg`**${gpu(r)}:** about ${usd(r.netLo)}, a small loss`
            : seg`**${gpu(r)}:** about ${usd0(r.netLo)}, a loss`,
      ),
    );
  }
  const room = [seg`The break-even column shows how much room each card has.`];
  for (const r of [r4090, r3090].filter((r) => r?.watts)) {
    if (r.breakEven >= 0.5) room.push(seg` An ${gpu(r)} keeps paying up to about ${usd(r.breakEven)} per kWh, so it earns in almost any country.`);
    else if (r.breakEven >= 0.3) room.push(seg` An ${gpu(r)} stops paying around ${usd(r.breakEven)} per kWh, which is close to household prices in parts of Europe.`);
    else room.push(seg` An ${gpu(r)} stops paying around ${usd(r.breakEven)} per kWh, so it needs fairly cheap power.`);
  }
  if (lowBreakEven.length >= 2) {
    const [a, b] = lowBreakEven;
    room.push(seg` Cards such as the ${gpu(a)} and ${gpu(b)} break even near ${usd(a.breakEven)} to ${usd(b.breakEven)}, so they only make sense with cheap power or a higher price than the cheap end.`);
  }
  if (room.length > 1) P(concat(room));
  const median = [seg`Pricing above the cheap end changes this a lot.`];
  if (r4090?.watts && r3090?.watts)
    median.push(seg` At the median price, an ${gpu(r4090)} leaves about ${usd0(r4090.netMe)} a month and an ${gpu(r3090)} about ${usd0(r3090.netMe)}.`);
  median.push(
    seg` For the full breakdown of fees, payouts and electricity by country, see ${link(EARN_GUIDE, "how much you can earn renting out your GPU")}, and if you're weighing the risks first, ${link(SAFE_GUIDE, "is it safe to rent out your GPU")}.`,
  );
  P(concat(median));
  P(seg`GPUFlow's ${link(CALCULATOR, "earnings calculator")} runs the same numbers with your own electricity price, hours and card.`);

  H(seg`Next month`);
  P(seg`The ${month(nextMonth(d.ym))} index will compare against these numbers, so you can see which cards got cheaper and which held their price. For how per-second billing changes what a short job costs, see ${link(BILLING_GUIDE, "per-second vs hourly GPU billing")}.`);

  return { title, descriptions, excerpt, faq, body };
}

const sentences = (segs) => concat(segs.flatMap((s, i) => (i ? [{ text: " ", vals: [], links: [] }, s] : [s])));

// Segments glued into one, renumbering values and links.
export function concat(segs) {
  const out = { text: "", vals: [], links: [] };
  for (const s of segs) {
    out.text += s.text
      .replace(/\{(\d+)\}/g, (_, i) => `{${Number(i) + out.vals.length}}`)
      .replace(/<(\/?)a(\d+)>/g, (_, sl, i) => `<${sl}a${Number(i) + out.links.length}>`);
    out.vals.push(...s.vals);
    out.links.push(...s.links);
  }
  return out;
}

function joinSegs(segs, sep, last) {
  const out = [];
  segs.forEach((s, i) => {
    if (i) out.push({ text: i === segs.length - 1 ? last : sep, vals: [], links: [] });
    out.push(s);
  });
  return concat(out);
}
