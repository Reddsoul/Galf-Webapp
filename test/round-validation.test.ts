/**
 * Bad rounds must not reach the handicap. A round whose total_score disagrees
 * with its hole scores (or whose hole count disagrees with holes_played) used
 * to save fine and produce an absurd negative differential, which then took a
 * best-8-of-20 slot in the index.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GolfBackend } from "../server/backend.js";
import { openDatabase } from "../server/db.js";

const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const ALL = [...Array(18).keys()];
const FRONT = ALL.slice(0, 9);
const BACK = ALL.slice(9);

let dir: string;
let db: ReturnType<typeof openDatabase>;
let be: GolfBackend;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "galf-rv-"));
  db = openDatabase(dir);
  be = new GolfBackend(db);
  be.addCourse({
    name: "C",
    club: "K",
    pars: PARS,
    hole_hcp: [1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18],
    tee_boxes: [
      { color: "White", rating: 71.2, slope: 125 },
      { color: "Nine", rating: 35.6, slope: 125 },
    ],
    yardages: {},
  });
});
afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function scoresFor(holes: number[], per: number | ((i: number) => number)): (number | null)[] {
  const a: (number | null)[] = new Array(18).fill(null);
  for (const i of holes) a[i] = typeof per === "function" ? per(i) : per;
  return a;
}
const sum = (a: (number | null)[]) => a.reduce<number>((s, v) => s + (v ?? 0), 0);

function round(over: Record<string, unknown> = {}): Record<string, unknown> {
  const scores = (over.scores as (number | null)[] | undefined) ?? scoresFor(ALL, (i) => (PARS[i] ?? 4) + 1);
  return {
    course_name: "C",
    tee_color: "White",
    date: "2026-01-01 10:00",
    is_serious: true,
    round_type: "solo",
    holes_played: 18,
    holes_choice: "full_18",
    scores,
    total_score: sum(scores),
    ...over,
  };
}

/** Seed rows straight into the DB, as a bad prod row would be (no validation). */
function seed(over: Record<string, unknown>) {
  const r = round(over) as any;
  db.prepare(
    `INSERT INTO rounds (user_id, course_name, tee_color, date, total_score, par, tee_rating, tee_slope, target_score,
      holes_played, holes_choice, round_type, is_serious, is_sim, notes, scores, detailed_stats, pars, hole_hcp, course_handicap)
     VALUES (1, 'C', ?, ?, ?, 72, ?, 125, 80, ?, ?, 'solo', 1, 0, '', ?, '[]', ?, ?, NULL)`,
  ).run(
    r.tee_color,
    r.date,
    r.total_score,
    r.tee_rating ?? 71.2,
    r.holes_played,
    r.holes_choice,
    JSON.stringify(r.scores),
    JSON.stringify(PARS),
    JSON.stringify([1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18]),
  );
}

function normalRounds() {
  for (let d = 1; d <= 4; d++) be.addRound(round({ date: `2026-01-0${d} 10:00` }));
}

describe("addRound rejects rounds that would poison the handicap", () => {
  it("total_score that does not equal the hole scores", () => {
    const scores = scoresFor(ALL, (i) => (PARS[i] ?? 4) + 1);
    scores[0] = 9; // hole scores now sum to 94; total typed as 85
    expect(() => be.addRound(round({ scores, total_score: 85 }))).toThrow(/total_score/i);
  });

  it("a 9-hole total saved as an 18-hole round", () => {
    const scores = scoresFor(FRONT, 5);
    expect(() => be.addRound(round({ scores, total_score: 45 }))).toThrow(/holes/i);
  });

  it("holes_played that disagrees with holes_choice", () => {
    const scores = scoresFor(FRONT, 5);
    expect(() => be.addRound(round({ scores, holes_played: 9, holes_choice: "full_18" }))).toThrow(/holes/i);
  });

  it("scores outside the chosen nine", () => {
    const scores = scoresFor(BACK, 5);
    expect(() => be.addRound(round({ scores, holes_played: 9, holes_choice: "front_9" }))).toThrow(/holes/i);
  });

  it("non-integer, zero or absurd hole scores", () => {
    for (const bad of [0, -3, 2.5, 99]) {
      const scores = scoresFor(ALL, 5);
      scores[3] = bad;
      expect(() => be.addRound(round({ scores, total_score: 85 }))).toThrow(/hole/i);
    }
  });

  it("more scores than the course has holes", () => {
    const scores = [...scoresFor(ALL, 5), 5];
    expect(() => be.addRound(round({ scores, total_score: sum(scores) }))).toThrow(/scores/i);
  });

  it("still accepts good 18, front 9 and back 9 rounds", () => {
    be.addRound(round());
    be.addRound(round({ scores: scoresFor(FRONT, 5), holes_played: 9, holes_choice: "front_9", tee_color: "Nine" }));
    be.addRound(round({ scores: scoresFor(BACK, 5), holes_played: 9, holes_choice: "back_9", tee_color: "Nine" }));
    expect(be.getRounds()).toHaveLength(3);
  });

  it("still accepts a total-only round (no hole scores)", () => {
    be.addRound(round({ scores: [], total_score: 88 }));
    expect(be.getRounds()).toHaveLength(1);
  });
});

describe("rows already in the DB cannot poison the index", () => {
  it("total_score below the hole scores' excess no longer gives a negative differential", () => {
    normalRounds();
    const scores = scoresFor(ALL, 4);
    scores[0] = 60;
    seed({ scores, total_score: 85, date: "2026-02-01 10:00" });
    const diffs = be.getScoreDifferentials();
    expect(diffs.every((d) => d.diff > 0)).toBe(true);
    expect(be.calculateHandicapIndex()).toBeGreaterThan(0);
  });

  it("a 9-hole total saved as an 18 is left out", () => {
    normalRounds();
    seed({ scores: scoresFor(FRONT, 5), total_score: 45, date: "2026-02-01 10:00" });
    expect(be.getScoreDifferentials()).toHaveLength(4);
  });

  it("a 9-hole-rated half paired with an 18-hole-rated half uses the 18-hole rating, not their sum", () => {
    normalRounds();
    seed({
      scores: scoresFor(FRONT, 5),
      holes_played: 9,
      holes_choice: "front_9",
      total_score: 45,
      tee_color: "Nine",
      tee_rating: 35.6,
      date: "2026-02-01 10:00",
    });
    seed({
      scores: scoresFor(BACK, 5),
      holes_played: 9,
      holes_choice: "back_9",
      total_score: 45,
      tee_color: "Nine",
      tee_rating: 71.2,
      date: "2026-02-02 10:00",
    });
    const diffs = be.getScoreDifferentials();
    expect(diffs).toHaveLength(5);
    // 90 vs a 71.2 rating is positive; vs the 106.8 sum it was about -15
    expect(diffs.every((d) => d.diff > 0)).toBe(true);
  });

  it("a valid front+back pair still counts as one 18", () => {
    normalRounds();
    seed({
      scores: scoresFor(FRONT, 5),
      holes_played: 9,
      holes_choice: "front_9",
      total_score: 45,
      tee_color: "Nine",
      tee_rating: 35.6,
      date: "2026-02-01 10:00",
    });
    seed({
      scores: scoresFor(BACK, 5),
      holes_played: 9,
      holes_choice: "back_9",
      total_score: 45,
      tee_color: "Nine",
      tee_rating: 35.6,
      date: "2026-02-02 10:00",
    });
    expect(be.getScoreDifferentials()).toHaveLength(5);
  });
});
