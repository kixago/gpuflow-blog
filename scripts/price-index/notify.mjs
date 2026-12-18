// Posts a price index run's outcome to the GPUFlow staff room on Matrix.
//
//   node scripts/price-index/notify.mjs <report.json> <outcome> [detail]
//
// outcome: published, dry-run, already, or failed (detail says where).
// Needs MATRIX_HOMESERVER, MATRIX_ROOM_ID and MATRIX_TOKEN (a file path in
// MATRIX_TOKEN_FILE also works). Joins the room first, so an invite is all
// the bot needs.
import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const [reportPath, outcome, detail = ""] = process.argv.slice(2);
const hs = process.env.MATRIX_HOMESERVER?.replace(/\/+$/, "");
const room = process.env.MATRIX_ROOM_ID;
const token = process.env.MATRIX_TOKEN_FILE ? readFileSync(process.env.MATRIX_TOKEN_FILE, "utf8").trim() : process.env.MATRIX_TOKEN;
if (!hs || !room || !token) {
  console.error("Matrix is not configured");
  process.exit(1);
}
const r = reportPath && existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, "utf8")) : {};

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plain = [];
const html = [];
const add = (text, markup = esc(text)) => {
  plain.push(text);
  html.push(markup);
};

const name = r.ym ? `Price index ${r.ym}` : "Price index";
const head = {
  published: `${name}: published in ${r.published?.length ?? 0} languages.`,
  "dry-run": `${name}: dry run, nothing pushed.`,
  already: `${name}: already published, nothing to do.`,
  failed: `${name}: FAILED${detail ? ` at ${detail}` : ""}. Nothing was published.`,
}[outcome] ?? `${name}: ${outcome} ${detail}`;
add(head, `<b>${esc(head)}</b>`);
if (detail && outcome !== "failed") add(`Note: ${detail}`);
if (r.status && outcome === "failed") add(`Run status: ${r.status}`);
for (const e of r.errors ?? []) add(`- ${e}`);
for (const n of r.notes ?? []) add(`Note: ${n}`);
if (r.url && outcome !== "failed") add(`English: ${r.url}`, `English: <a href="${esc(r.url)}">${esc(r.url)}</a>`);
const skipped = Object.entries(r.skipped ?? {});
if (skipped.length) {
  add("Skipped languages:");
  for (const [loc, errs] of skipped) add(`- ${loc}: ${errs.join("; ")}`);
}
if (r.validator?.length) add(r.validator.join("\n"), `<pre>${esc(r.validator.join("\n"))}</pre>`);
if (r.reddit && (outcome === "published" || outcome === "dry-run"))
  add(`Reddit text:\n${r.reddit}`, `Reddit text:<pre><code>${esc(r.reddit)}</code></pre>`);

async function call(method, path, body) {
  const res = await fetch(`${hs}/_matrix/client/v3${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${method} ${path.split("/")[1]}: ${res.status} ${await res.text()}`);
}

const id = encodeURIComponent(room);
await call("POST", `/join/${id}`, {});
await call("PUT", `/rooms/${id}/send/m.room.message/${randomUUID()}`, {
  msgtype: "m.notice",
  body: plain.join("\n"),
  format: "org.matrix.custom.html",
  formatted_body: html.join("<br>"),
});
console.log("reported to Matrix");
