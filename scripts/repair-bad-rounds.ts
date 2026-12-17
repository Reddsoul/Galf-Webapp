/**
 * Take inconsistent rounds out of the handicap on a COPY of the DB.
 * Dry-run by default; --apply writes. Never run on the live prod volume.
 *
 *   npx tsx scripts/repair-bad-rounds.ts galf-copy.db             # list what would change
 *   npx tsx scripts/repair-bad-rounds.ts galf-copy.db --apply     # backup + set is_serious=0
 *   npx tsx scripts/repair-bad-rounds.ts galf-copy.db --revert repair-log.json
 *
 * It does not delete rows or edit scores. Flagged rounds get is_serious=0
 * (they stay in the logbook, leave the handicap). --apply writes
 * <db>.bak-repair-<ts> first and a repair-log.json beside the DB; --revert
 * restores is_serious for exactly the ids in that log. Fix the real numbers
 * (re-enter the round) afterwards and delete the bad one yourself.
 * Same rules as server/whs.ts roundIsConsistent.
 */
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { roundIsConsistent } from "../server/whs.js";

const args = process.argv.slice(2);
const revertIdx = args.indexOf("--revert");
const file = args.find((a, i) => !a.startsWith("--") && !(revertIdx >= 0 && i === revertIdx + 1));
const apply = args.includes("--apply");
if (!file) {
  console.error("usage: repair-bad-rounds.ts <db copy> [--apply | --revert <log.json>]");
  process.exit(2);
}
const real = fs.realpathSync(file);
if (real.startsWith("/Volumes/docker") || /\/Galf\/data\//.test(real)) {
  console.error(`refusing: ${real} looks like the prod DB. Work on a copy.`);
  process.exit(1);
}
const logFile = path.join(path.dirname(real), "repair-log.json");

if (revertIdx >= 0) {
  const logArg = args[revertIdx + 1];
  if (!logArg) {
    console.error("--revert needs the repair-log.json path");
    process.exit(2);
  }
  const ids: number[] = JSON.parse(fs.readFileSync(logArg, "utf8")).ids;
  const db = new Database(real);
  const n = db.transaction(() =>
    ids
      .map((id) => db.prepare("UPDATE rounds SET is_serious = 1 WHERE id = ?").run(id).changes)
      .reduce((a, b) => a + b, 0),
  )();
  console.log(`reverted ${n} round(s)`);
  process.exit(0);
}

const db = new Database(real, { readonly: !apply });
const rows = db.prepare("SELECT * FROM rounds WHERE is_serious = 1").all() as any[];
const bad = rows.filter(
  (r) =>
    !roundIsConsistent({
      scores: JSON.parse(r.scores || "[]"),
      holes_played: r.holes_played,
      total_score: r.total_score,
    }),
);
for (const r of bad)
  console.log(`id ${r.id} ${r.date} ${r.course_name} total=${r.total_score} holes=${r.holes_played}`);
console.log(`${bad.length} round(s) ${apply ? "flagged" : "would be flagged"} (is_serious -> 0)`);
if (apply && bad.length) {
  const bak = `${real}.bak-repair-${Date.now()}`;
  fs.copyFileSync(real, bak);
  db.transaction(() => bad.forEach((r) => db.prepare("UPDATE rounds SET is_serious = 0 WHERE id = ?").run(r.id)))();
  fs.writeFileSync(logFile, JSON.stringify({ ids: bad.map((r) => r.id), backup: bak }, null, 2));
  console.log(`backup ${bak}\nlog ${logFile}  (undo: --revert ${logFile})`);
}
