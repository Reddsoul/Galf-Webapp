/**
 * Compare two golden runs step by step and table by table.
 *
 *   npx tsx golden/compare.ts golden/out/python/dev.json golden/out/ts/dev.json
 *
 * Exits 1 on any difference outside the documented allow-list:
 *   - "detail"/"error" text that embeds library-specific messages
 *     (Pillow decode errors, urllib connection errors)
 *   - ETag values (format differs; presence is compared)
 *   - galf.db.bak-pre-ts (only the TypeScript server writes it)
 *   - the current date/time written for rounds/sessions saved without a date
 */
import fs from "node:fs";

/* eslint-disable @typescript-eslint/no-explicit-any */

const [aFile, bFile] = process.argv.slice(2);
const a = JSON.parse(fs.readFileSync(aFile, "utf8"));
const b = JSON.parse(fs.readFileSync(bFile, "utf8"));

const now = new Date();
const p2 = (n: number) => String(n).padStart(2, "0");
const today = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const todayRe = new RegExp(`${today}( \\d{2}:\\d{2})?`, "g");

function normText(s: string): string {
  return s
    .replace(todayRe, "<TODAY>")
    .replace(/Could not decode image: [^"]*/g, "Could not decode image: <lib message>")
    .replace(/Unreachable: [^"]*/g, "Unreachable: <net message>")
    .replace(/LLM endpoint unreachable \(([^)]*)\): [^"]*/g, "LLM endpoint unreachable ($1): <net message>");
}

function norm(v: any): any {
  if (typeof v === "string") return normText(v);
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)]));
  return v;
}

let diffs = 0;
function report(where: string, x: unknown, y: unknown): void {
  diffs++;
  if (diffs > 40) return;
  const sx = typeof x === "string" ? x : String(JSON.stringify(x));
  const sy = typeof y === "string" ? y : String(JSON.stringify(y));
  // show the first differing region
  let i = 0;
  while (i < sx.length && sx[i] === sy[i]) i++;
  const from = Math.max(0, i - 120);
  console.log(`\n✗ ${where}\n  A: …${sx.slice(from, i + 200)}\n  B: …${sy.slice(from, i + 200)}`);
}

// --- steps ---
const n = Math.max(a.steps.length, b.steps.length);
for (let i = 0; i < n; i++) {
  const sa = a.steps[i];
  const sb = b.steps[i];
  if (!sa || !sb || sa.name !== sb.name) {
    report(`step #${i} name`, sa?.name, sb?.name);
    continue;
  }
  const label = `step #${i} "${sa.name}"`;
  if (sa.status !== sb.status) report(`${label} status`, sa.status, sb.status);
  for (const h of new Set([...Object.keys(sa.headers), ...Object.keys(sb.headers)])) {
    let ha = sa.headers[h];
    let hb = sb.headers[h];
    // Content-Length moves with normalized text; compare via the body instead.
    if (h === "content-length" && typeof sa.body === "string") continue;
    if (h === "content-type" && sa.status >= 400 && ha?.startsWith("text/html") && hb?.startsWith("text/html")) {
      ha = hb;
    }
    if (ha !== hb) report(`${label} header ${h}`, ha, hb);
  }
  const ba = norm(sa.body);
  const bb = norm(sb.body);
  if (JSON.stringify(ba) !== JSON.stringify(bb)) report(`${label} body`, ba, bb);
}

// --- db ---
const da = norm(a.db);
const db = norm(b.db);
const filesA = (da.files as string[]).filter((f) => f !== "galf.db.bak-pre-ts");
const filesB = (db.files as string[]).filter((f) => f !== "galf.db.bak-pre-ts");
if (JSON.stringify(filesA) !== JSON.stringify(filesB)) report("db files", filesA, filesB);
for (const f of Object.keys(da.backups ?? {})) {
  if (da.backups[f] !== db.backups?.[f]) report(`db backup ${f}`, da.backups[f], db.backups?.[f]);
}
if (da.userVersion !== db.userVersion) report("db user_version", da.userVersion, db.userVersion);
if (JSON.stringify(da.schema) !== JSON.stringify(db.schema)) report("db schema", da.schema, db.schema);
for (const t of new Set([...Object.keys(da.tables ?? {}), ...Object.keys(db.tables ?? {})])) {
  const ra = da.tables?.[t] ?? [];
  const rb = db.tables?.[t] ?? [];
  if (ra.length !== rb.length) report(`db table ${t} row count`, ra.length, rb.length);
  for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
    if (JSON.stringify(ra[i]) !== JSON.stringify(rb[i])) report(`db table ${t} row ${i}`, ra[i], rb[i]);
  }
}

console.log(diffs ? `\n${diffs} difference(s): ${aFile} vs ${bFile}` : `✓ identical: ${aFile} vs ${bFile}`);
process.exit(diffs ? 1 : 0);
