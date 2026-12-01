import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  F,
  PyFloat,
  floatRepr,
  fmtFixed,
  normalizeTeeColor,
  pyJsonColumn,
  pyJsonResponse,
  pyMean,
  pyRoundFloat,
  pyRoundInt,
  parseJsonPreservingFloats,
} from "../server/pycompat.js";

const oracle = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/py-oracle.json"), "utf8"));

// test/fixtures/py-oracle.json: values recorded from CPython (round, repr,
// format, statistics.mean); frozen when the Python app was removed.
describe("pycompat vs recorded Python output", () => {
  it("round(x, 1)", () => {
    for (const [x, want] of oracle.round1) expect([x, pyRoundFloat(x, 1)]).toEqual([x, want]);
  });
  it("round(x, 2)", () => {
    for (const [x, want] of oracle.round2) expect([x, pyRoundFloat(x, 2)]).toEqual([x, want]);
  });
  it("round(x)", () => {
    for (const [x, want] of oracle.round0) expect([x, pyRoundInt(x)]).toEqual([x, want]);
  });
  it("repr(float)", () => {
    for (const [x, want] of oracle.repr) expect([x, floatRepr(x)]).toEqual([x, want]);
  });
  it("f'{x:.1f}' / f'{x:.2f}'", () => {
    for (const [x, want] of oracle.fmt1) expect([x, fmtFixed(F(x), 1)]).toEqual([x, want]);
    for (const [x, want] of oracle.fmt2) expect([x, fmtFixed(F(x), 2)]).toEqual([x, want]);
  });
  it("statistics.mean (value and int/float type)", () => {
    for (const [xs, kind, want] of oracle.mean) {
      const m = pyMean(xs.map(([t, v]: [string, number]) => (t === "f" ? F(v) : v)));
      const got = m instanceof PyFloat ? ["f", floatRepr(m.v)] : ["i", String(m)];
      expect(got).toEqual([kind, want]);
    }
  });
});

describe("JSON output", () => {
  it("matches Flask jsonify", () => {
    expect(pyJsonResponse({ b: F(72), a: [1, F(0.5), null, true], "é": "→ \"x\"\n" })).toBe(
      '{"a":[1,0.5,null,true],"b":72.0,"\\u00e9":"\\u2192 \\"x\\"\\n"}\n',
    );
  });
  it("matches SQLAlchemy JSON column", () => {
    expect(pyJsonColumn({ z: 1, a: [F(1), "x"] })).toBe('{"z": 1, "a": [1.0, "x"]}');
    expect(pyJsonColumn(null)).toBe("null");
  });
  it("round-trips Python floats from stored text", () => {
    const v = parseJsonPreservingFloats('{"a": 72.0, "b": 3}') as Record<string, unknown>;
    expect(v.a).toBeInstanceOf(PyFloat);
    expect(pyJsonColumn(v)).toBe('{"a": 72.0, "b": 3}');
  });
});

describe("normalizeTeeColor", () => {
  it("title-cases words", () => {
    expect(normalizeTeeColor("  dark  BLUE ")).toBe("Dark Blue");
    expect(normalizeTeeColor("red")).toBe("Red");
    expect(normalizeTeeColor("")).toBe("");
  });
});
