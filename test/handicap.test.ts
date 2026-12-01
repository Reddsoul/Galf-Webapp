/**
 * Handicap index, progress, differentials and summary stats for every prefix
 * of a fixture's rounds, against Python output (golden/py-handicap-oracle.py).
 * Values are compared as Flask would serialize them, so int-vs-float and
 * rounding differences fail the test.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GolfBackend } from "../server/backend.js";
import { openDatabase } from "../server/db.js";
import { parseJsonPreservingFloats, pyJsonResponse } from "../server/pycompat.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const cases: [string, string, string][] = [
  ["synthetic", path.join(ROOT, "test/fixtures/synthetic.db"), path.join(ROOT, "test/fixtures/handicap-synthetic.json")],
  [
    "dev (local only)",
    process.env.GALF_DEV_DB ?? "/Volumes/General/Coding/Python/Galf-dev/data/galf.db",
    path.join(ROOT, "golden/out/handicap-dev.json"),
  ],
];

for (const [name, dbFile, oracleFile] of cases) {
  const available = fs.existsSync(dbFile) && fs.existsSync(oracleFile);
  describe.skipIf(!available)(`handicap oracle: ${name}`, () => {
    it("matches Python for every prefix of rounds", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "galf-hc-"));
      fs.copyFileSync(dbFile, path.join(dir, "galf.db"));
      const db = openDatabase(dir);
      try {
        const be = new GolfBackend(db);
        const rounds = be.getRounds();
        const want = parseJsonPreservingFloats(fs.readFileSync(oracleFile, "utf8")) as Record<string, unknown>[];
        let i = 0;
        for (const sim of [false, true]) {
          be.userPrefs.sim_in_handicap = sim;
          for (let k = 0; k <= rounds.length; k++) {
            const pre = rounds.slice(0, k);
            const got = {
              sim,
              k,
              index: be.calculateHandicapIndex(pre),
              progress: be.handicapProgress(pre),
              diffs: be.getScoreDifferentials(pre),
              stats: be.getStatistics(pre),
            };
            expect(pyJsonResponse(got)).toBe(pyJsonResponse(want[i++]));
          }
        }
        expect(i).toBe(want.length);
      } finally {
        db.close();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });
}
