import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { asText, mean, normalizeTeeColor, roundTo } from "../server/num.js";

// test/fixtures/rounding-cases.json: [input, expected] pairs for rounding to
// 0/1/2 decimals (ties to even on the exact binary value), and mean() cases.
// These are the values every stored handicap and stat was computed with
// (expected -0 counts as 0: roundTo never returns -0).
const cases = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/rounding-cases.json"), "utf8"));

describe("roundTo", () => {
  it("0 decimals", () => {
    for (const [x, want] of cases.round0) expect([x, roundTo(x)]).toEqual([x, want + 0]);
  });
  it("1 decimal", () => {
    for (const [x, want] of cases.round1) expect([x, roundTo(x, 1)]).toEqual([x, want + 0]);
  });
  it("2 decimals", () => {
    for (const [x, want] of cases.round2) expect([x, roundTo(x, 2)]).toEqual([x, want + 0]);
  });
  it("ties go to even", () => {
    expect(roundTo(2.5)).toBe(2);
    expect(roundTo(3.5)).toBe(4);
    expect(roundTo(0.25, 1)).toBe(0.2);
    expect(roundTo(0.75, 1)).toBe(0.8);
    expect(roundTo(-1.5)).toBe(-2);
  });
  it("never returns -0", () => {
    expect(Object.is(roundTo(-0.04, 1), 0)).toBe(true);
  });
});

describe("mean", () => {
  it("matches the recorded means", () => {
    for (const [xs, , want] of cases.mean) {
      const got = mean(xs.map(([, v]: [string, number]) => v));
      expect(got).toBeCloseTo(Number(want), 9);
    }
  });
});

describe("text helpers", () => {
  it("normalizeTeeColor title-cases words", () => {
    expect(normalizeTeeColor("  dark  BLUE ")).toBe("Dark Blue");
    expect(normalizeTeeColor("red")).toBe("Red");
    expect(normalizeTeeColor("")).toBe("");
    expect(normalizeTeeColor(null)).toBe("");
  });
  it("asText", () => {
    expect(asText("x")).toBe("x");
    expect(asText(5)).toBe("5");
    expect(asText(["a", 1])).toBe('["a",1]');
  });
});
