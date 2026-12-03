import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { roundTo } from "../server/num.js";
import { courseHandicap, strokesPerHole } from "../server/whs.js";

// client/app.ts is a classic script (no exports), so the pure handicap block is
// sliced out by its @pure markers and evaluated here. This keeps the client's
// copy of the WHS math provably equal to server/whs.ts until the client is
// split into ES modules and can import the real thing.
const src = fs.readFileSync(path.join(import.meta.dirname, "../client/app.ts"), "utf8");
const js = stripTypeScriptTypes(src, { mode: "strip" });
const block = (name: string): string => {
  const b = js.split(`// @pure-begin ${name}`)[1]?.split(`// @pure-end ${name}`)[0];
  if (!b) throw new Error(`pure ${name} block not found in client/app.ts`);
  return b;
};
const client = new Function(
  `${block("handicap")}\n${block("partials")}\nreturn { roundTo, courseHandicapJs, strokesPerHoleJs, autoFillPartials };`,
)() as {
  roundTo: (x: number, digits?: number) => number;
  courseHandicapJs: (
    index: number | null,
    tee: { rating: number | null; slope: number | null } | null,
    par: number,
    nine: boolean,
    fullPar: number,
  ) => number | null;
  strokesPerHoleJs: (ch: number | null, hcps: number[]) => number[];
  autoFillPartials: (clubName: string, fullDist: number) => Record<string, number>;
};

const cases = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/rounding-cases.json"), "utf8"));

describe("client roundTo", () => {
  it("matches server roundTo on the shared rounding cases", () => {
    for (const [x, want] of cases.round0) expect([x, client.roundTo(x)]).toEqual([x, want + 0]);
    for (const [x, want] of cases.round1) expect([x, client.roundTo(x, 1)]).toEqual([x, want + 0]);
    for (const [x, want] of cases.round2) expect([x, client.roundTo(x, 2)]).toEqual([x, want + 0]);
  });
});

describe("client courseHandicapJs", () => {
  it("rounds exact .5 ties to even like the server (Math.round would not)", () => {
    // 10.5 -> 10 (Math.round: 11); -3.5 -> -4 (Math.round: -3)
    expect(client.courseHandicapJs(10, { rating: 72.5, slope: 113 }, 72, false, 144)).toBe(10);
    expect(client.courseHandicapJs(-4, { rating: 72.5, slope: 113 }, 72, false, 144)).toBe(-4);
    expect(client.courseHandicapJs(-3, { rating: 72.5, slope: 113 }, 72, false, 144)).toBe(-2);
  });

  it("matches server courseHandicap across a tie-heavy grid", () => {
    let checked = 0;
    for (let index = -6; index <= 54; index += 0.5) {
      for (const slope of [55, 100, 113, 126, 155]) {
        for (const rating of [69.5, 70.5, 72, 72.5, 74.5, 35.5, 36, 36.5]) {
          for (const par of [34, 35, 36, 70, 71, 72]) {
            for (const nine of [false, true]) {
              const fullPar = par * 2;
              const want = courseHandicap(index, slope, rating, par, nine, fullPar);
              const got = client.courseHandicapJs(index, { rating, slope }, par, nine, fullPar);
              if (got !== want) throw new Error(JSON.stringify({ index, slope, rating, par, nine, got, want }));
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);
  });

  it("returns null for missing inputs like the server", () => {
    expect(client.courseHandicapJs(null, { rating: 72, slope: 113 }, 72, false, 144)).toBeNull();
    expect(client.courseHandicapJs(10, { rating: null, slope: 113 }, 72, false, 144)).toBeNull();
    expect(client.courseHandicapJs(10, { rating: 72, slope: null }, 72, false, 144)).toBeNull();
    expect(client.courseHandicapJs(10, null, 72, false, 144)).toBeNull();
  });
});

describe("client strokesPerHoleJs", () => {
  it("matches server strokesPerHole for 9 and 18 holes, plus and scratch handicaps", () => {
    const eighteen = [7, 15, 1, 11, 5, 17, 3, 13, 9, 8, 16, 2, 12, 6, 18, 4, 14, 10];
    for (const hcps of [eighteen, eighteen.slice(0, 9), eighteen.slice(9)]) {
      for (let ch = -12; ch <= 40; ch++) {
        expect([ch, client.strokesPerHoleJs(ch, hcps)]).toEqual([ch, strokesPerHole(ch, hcps)]);
      }
    }
    expect(client.strokesPerHoleJs(null, eighteen)).toEqual(strokesPerHole(null, eighteen));
    expect(roundTo(0)).toBe(0);
  });
});

describe("client autoFillPartials", () => {
  it("rounds stored partial distances half to even", () => {
    // 150 * 0.95 = 142.5 -> 142 (Math.round: 143); 150 * 0.75 = 112.5 -> 112 (Math.round: 113)
    expect(client.autoFillPartials("7 Iron", 150)).toEqual({ "3/4": 142, "1/2": 112, "1/4": 75 });
    // wedges: 150 * 0.9 = 135, 150 * 0.7 = 105, 150 * 0.45 = 67.5 -> 68 (even)
    expect(client.autoFillPartials("PW", 150)).toEqual({ "3/4": 135, "1/2": 105, "1/4": 68 });
  });

  it("matches server roundTo for every full distance", () => {
    for (let d = 1; d <= 400; d++) {
      expect(client.autoFillPartials("7 Iron", d)).toEqual({
        "3/4": roundTo(d * 0.95),
        "1/2": roundTo(d * 0.75),
        "1/4": roundTo(d * 0.5),
      });
    }
  });
});
