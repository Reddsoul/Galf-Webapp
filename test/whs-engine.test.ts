/**
 * The pure Handicap engine: arrays in, numbers out. The fixture sweep reads the
 * synthetic DB once and then never touches a backend or its prefs cache.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GolfBackend } from "../server/backend.js";
import { openDatabase } from "../server/db.js";
import type { CourseDict, RoundDict } from "../server/types.js";
import { countsTowardHandicap, handicap } from "../server/whs.js";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("handicap engine: synthetic fixture sweep", () => {
  it("matches the frozen values for every prefix, with and without sim rounds", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "galf-whs-"));
    fs.copyFileSync(path.join(ROOT, "test/fixtures/synthetic.db"), path.join(dir, "galf.db"));
    const db = openDatabase(dir);
    let rounds: RoundDict[];
    let courses: CourseDict[];
    try {
      const be = new GolfBackend(db);
      rounds = be.getRounds();
      courses = be.getCourses();
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const want = JSON.parse(
      fs.readFileSync(path.join(ROOT, "test/fixtures/handicap-synthetic.json"), "utf8"),
    ) as Record<string, unknown>[];
    let i = 0;
    for (const simInHandicap of [false, true]) {
      for (let k = 0; k <= rounds.length; k++) {
        const r = handicap(rounds.slice(0, k), courses, { simInHandicap });
        const got = { index: r.index, progress: r.progress, diffs: r.differentials };
        const w = want[i++] as Record<string, unknown>;
        expect(JSON.parse(JSON.stringify(got))).toEqual({ index: w.index, progress: w.progress, diffs: w.diffs });
      }
    }
    expect(i).toBe(want.length);
  });
});

const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 5, 3, 4, 4]; // par 72
const course = (name = "C"): CourseDict => ({
  name,
  club: "",
  pars: PARS,
  hole_hcp: null,
  tee_boxes: [],
  yardages: {},
});

let nextId = 1;
const round = (over: Partial<RoundDict> = {}): RoundDict => ({
  id: nextId++,
  course_name: "C",
  tee_color: "White",
  date: "2026-01-01 09:00",
  total_score: 90,
  par: 72,
  tee_rating: 72,
  tee_slope: 113,
  target_score: null,
  holes_played: 18,
  holes_choice: "full_18",
  round_type: "solo",
  is_serious: true,
  is_sim: false,
  notes: "",
  scores: [],
  detailed_stats: [],
  pars: PARS,
  hole_hcp: null,
  course_handicap: null,
  ...over,
});

const day = (n: number) => `2026-01-${String(n).padStart(2, "0")} 09:00`;
const run = (rounds: RoundDict[], simInHandicap = false) => handicap(rounds, [course()], { simInHandicap });

describe("handicap engine: rules", () => {
  it("no index under 3 rounds; provisional is lowest differential minus 2", () => {
    const r = run([round({ total_score: 90, date: day(1) }), round({ total_score: 84, date: day(2) })]);
    expect(r.index).toBeNull();
    expect(r.progress).toMatchObject({ eligible: 2, needed: 1, provisional: 10 });
  });

  it("pairs front_9 and back_9 of the same course and tee into one 18", () => {
    const f = round({ holes_choice: "front_9", holes_played: 9, tee_rating: 36, total_score: 45, date: day(1) });
    const b = round({ holes_choice: "back_9", holes_played: 9, tee_rating: 36, total_score: 45, date: day(2) });
    const r = run([f, b]);
    expect(r.progress).toMatchObject({ eligible: 1, unpaired_9: 0 });
    expect(r.differentials).toHaveLength(1);
    expect(r.differentials[0]?.score).toBe(90);
    expect(r.differentials[0]?.course).toBe("C (F9 45 + B9 45)");
  });

  it("a lone 9-hole round counts as unpaired", () => {
    const f = round({ holes_choice: "front_9", holes_played: 9, tee_rating: 36, total_score: 45 });
    expect(run([f]).progress).toMatchObject({ eligible: 0, unpaired_9: 1 });
  });

  it("sim rounds are excluded unless opted in", () => {
    const sim = round({ is_sim: true, date: day(1) });
    expect(run([sim]).progress).toMatchObject({ eligible: 0, sims_excluded: true });
    expect(run([sim], true).progress).toMatchObject({ eligible: 1, sims_excluded: false });
    expect(countsTowardHandicap(sim, false)).toBe(false);
    expect(countsTowardHandicap(sim, true)).toBe(true);
  });

  it("non-serious and scramble rounds never count", () => {
    expect(countsTowardHandicap(round({ is_serious: false }), true)).toBe(false);
    expect(countsTowardHandicap(round({ round_type: "scramble" }), true)).toBe(false);
  });

  it("uses only the last 20 differentials", () => {
    // 1 bad early round (score 130), then 20 equal rounds: the bad one falls out of the window.
    const rounds = [round({ total_score: 130, date: day(1) })];
    for (let d = 2; d <= 21; d++) rounds.push(round({ total_score: 90, date: day(d) }));
    const r = run(rounds);
    expect(r.differentials).toHaveLength(21);
    expect(r.index).toBe(18); // lowest 8 of the last 20, all (90 - 72)
  });
});
