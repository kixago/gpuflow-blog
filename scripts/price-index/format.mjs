// Locale formats for the price index. Numbers never go through the
// translator: each one is a typed value, written here in the reader's format.

export const LOCALES = ["en", "de", "es", "fr", "he", "hi", "ja", "ko", "pt_br", "ru", "zh_cn", "zh_tw", "ar"];
export const CJK = new Set(["ja", "ko", "zh_cn", "zh_tw"]);

// Blog folder -> app locale, for links into gpuflow.app.
export const APP_LOCALE = { pt_br: "pt-BR", zh_cn: "zh-CN", zh_tw: "zh-TW" };
export const appLocale = (loc) => APP_LOCALE[loc] ?? loc;

// Names and codes as TranslateGemma's prompt takes them (same as the app's
// support chat translator; plain zh is Simplified).
export const LANG = {
  de: ["German", "de"],
  es: ["Spanish", "es"],
  fr: ["French", "fr"],
  he: ["Hebrew", "he"],
  hi: ["Hindi", "hi"],
  ja: ["Japanese", "ja"],
  ko: ["Korean", "ko"],
  pt_br: ["Brazilian Portuguese", "pt-BR"],
  ru: ["Russian", "ru"],
  zh_cn: ["Simplified Chinese", "zh"],
  zh_tw: ["Traditional Chinese", "zh-TW"],
  ar: ["Arabic", "ar"],
};

// Column headings, as published in December.
export const TABLE_HEAD = {
  en: ["GPU", "VRAM", "Cheap end", "Median", "Owner keeps per month", "Break-even electricity"],
  de: ["GPU", "VRAM", "Günstiges Ende", "Median", "Besitzer behält pro Monat", "Strompreis zum Break-even"],
  es: ["GPU", "VRAM", "Extremo barato", "Mediana", "Lo que gana el dueño al mes", "Electricidad de equilibrio"],
  fr: ["GPU", "VRAM", "Bas de fourchette", "Médiane", "Gain du propriétaire par mois", "Électricité au seuil de rentabilité"],
  he: ["GPU", "VRAM", "קצה זול", "חציון", "לבעלים בחודש", "מחיר חשמל לאיזון"],
  hi: ["GPU", "VRAM", "सस्ता सिरा", "मध्य", "मालिक को हर महीने", "बराबरी वाली बिजली की कीमत"],
  ja: ["GPU", "VRAM", "安い側", "中央値", "持ち主に残る額（月）", "損益分岐の電気料金"],
  ko: ["GPU", "VRAM", "저가 구간", "중앙값", "소유자에게 월 남는 금액", "손익분기 전기 요금"],
  pt_br: ["GPU", "VRAM", "Faixa mais barata", "Mediana", "Dono recebe por mês", "Energia no ponto de equilíbrio"],
  ru: ["GPU", "VRAM", "Нижняя граница", "Медиана", "Владельцу в месяц", "Цена электричества для окупаемости"],
  zh_cn: ["GPU", "显存", "低价端", "中位数", "拥有者每月所得", "盈亏平衡电价"],
  zh_tw: ["GPU", "顯示記憶體", "低價端", "中位數", "擁有者每月所得", "損益平衡電價"],
  ar: ["GPU", "VRAM", "الطرف الأرخص", "الوسيط", "ما يبقى للمالك شهريًا", "سعر الكهرباء عند التعادل"],
};

const INTL = {
  en: "en-US", de: "de-DE", es: "es-ES", fr: "fr-FR", ja: "ja-JP", ko: "ko-KR",
  zh_cn: "zh-CN", zh_tw: "zh-TW", pt_br: "pt-BR", ru: "ru-RU", he: "he-IL",
  ar: "ar-SA-u-ca-gregory-nu-latn", hi: "hi-IN",
};

// The currency each language's post is priced in. Market prices are in US
// dollars; other currencies are converted at the day's rate (run.mjs fetches
// them from Frankfurter, as the app does). A language whose currency has no
// rate that day, or whose readers span many currencies, stays in dollars.
// RUB stays out, as in the app.
export const CURRENCY = {
  en: "USD", de: "EUR", es: "EUR", fr: "EUR", he: "ILS", hi: "INR",
  ja: "JPY", ko: "KRW", pt_br: "BRL", ru: "USD", zh_cn: "CNY", zh_tw: "TWD",
  ar: "USD",
};

let RATES = {};
export const setRates = (r) => (RATES = r ?? {});
export const currencyOf = (loc) => {
  const c = CURRENCY[loc] ?? "USD";
  return c !== "USD" && RATES[c] > 0 ? c : "USD";
};

const COMMA = new Set(["de", "es", "fr", "pt_br", "ru"]);
const SPACED_PCT = new Set(["de", "es", "fr", "ru"]);

const dec = (x, dp, loc) => {
  const s = x.toFixed(dp);
  return COMMA.has(loc) ? s.replace(".", ",") : s;
};

// Hourly prices keep two decimals (one for yen-like currencies, whose
// amounts are larger); monthly amounts are whole units.
function local(x, loc, dp, code) {
  const v = x * RATES[code];
  const whole = new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits === 0;
  const d = dp === 0 ? 0 : whole ? (Math.abs(v) < 10 ? 1 : 0) : Math.abs(v) >= 100 ? 0 : 2;
  const s = new Intl.NumberFormat(INTL[loc], {
    style: "currency",
    currency: code,
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  })
    .format(v)
    .replace(/[\u200e\u200f]/g, "")
    .replace(/^-/, "−");
  return code === "TWD" ? s.replace("$", "NT$") : s;
}

export function money(x, loc, dp = 2) {
  const code = currencyOf(loc);
  if (code !== "USD") return local(x, loc, dp, code);
  const neg = x < 0 && Number(Math.abs(x).toFixed(dp)) !== 0;
  const s = dec(Math.abs(x), dp, loc);
  const out = ["de", "es", "fr"].includes(loc)
    ? `${s} $`
    : loc === "pt_br"
      ? `US$ ${s}`
      : `$${s}`;
  return (neg ? "−" : "") + out;
}

export const pct = (n, loc) => `${Math.round(n)}${SPACED_PCT.has(loc) ? " %" : "%"}`;
export const num = (x, loc, dp = 1) => dec(x, dp, loc);
export const gbUnit = (loc) => ({ fr: "Go", ru: "ГБ" })[loc] ?? "GB";
export const kwhUnit = (loc) => ({ ru: "кВт·ч" })[loc] ?? "kWh";
export const gb = (v, loc) => `${v} ${gbUnit(loc)}`;

const utc = (iso) => new Date(`${iso}T00:00:00Z`);

export function date(iso, loc) {
  const s = new Intl.DateTimeFormat(INTL[loc], { dateStyle: "long", timeZone: "UTC" }).format(utc(iso));
  return loc === "ru" ? s.replace(/ г\.$/, " года") : s;
}

export function monthYear(iso, loc) {
  const s = new Intl.DateTimeFormat(INTL[loc], { year: "numeric", month: "long", timeZone: "UTC" }).format(utc(iso));
  return loc === "ru" ? s.replace(/ г\.$/, "") : s;
}

// English month name for slugs: "january-2027".
export const slugMonth = (ym) =>
  new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", timeZone: "UTC" })
    .format(utc(`${ym}-01`))
    .toLowerCase()
    .replace(" ", "-");

// One typed value in a locale.
export function value(v, loc) {
  switch (v.t) {
    case "usd": return money(v.v, loc, 2);
    case "usd0": return money(v.v, loc, 0);
    case "pct": return pct(v.v, loc);
    case "num": return num(v.v, loc, v.dp ?? 1);
    case "int": return String(v.v);
    case "gb": return gb(v.v, loc);
    case "date": return date(v.v, loc);
    case "month": return monthYear(v.v, loc);
    case "name": return v.v;
    default: throw new Error(`unknown value type ${v.t}`);
  }
}
