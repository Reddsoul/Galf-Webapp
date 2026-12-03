/**
 * Handicap index, progress, differentials and summary stats for every prefix
 * of the synthetic fixture's rounds, against frozen expected values
 * (test/fixtures/handicap-synthetic.json). Any change in a computed number
 * (rounding included) fails the test.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GolfBackend } from "../server/backend.js";
import { openDatabase } from "../server/db.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const cases: [string, string, string][] = [
  [
    "synthetic",
    path.join(ROOT, "test/fixtures/synthetic.db"),
    path.join(ROOT, "test/fixtures/handicap-synthetic.json"),
  ],
];

for (const [name, dbFile, expectedFile] of cases) {
  describe(`handicap: ${name}`, () => {
    it("matches the expected values for every prefix of rounds", () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "galf-hc-"));
      fs.copyFileSync(dbFile, path.join(dir, "galf.db"));
      const db = openDatabase(dir);
      try {
        const be = new GolfBackend(db);
        const rounds = be.getRounds();
        const want = JSON.parse(fs.readFileSync(expectedFile, "utf8")) as Record<string, unknown>[];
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
            expect(JSON.parse(JSON.stringify(got))).toEqual(want[i++]);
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
