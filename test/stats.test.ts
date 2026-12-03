/** The pure Statistics module: arrays in, numbers out. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GolfBackend } from "../server/backend.js";
import { openDatabase } from "../server/db.js";
import { advancedStats, clubAnalytics, strokeLeaks, summaryStats } from "../server/stats.js";
import type { CourseDict, JsonObj, RoundDict } from "../server/types.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const PARS = [4, 3, 5, 4, 4, 3, 5, 4, 4];

const course: CourseDict = { name: "C", club: "", pars: PARS, hole_hcp: null, tee_boxes: [], yardages: {} };
let nextId = 1;
const round = (detailed: JsonObj[], over: Partial<RoundDict> = {}): RoundDict => ({
  id: nextId++,
  course_name: "C",
  tee_color: "White",
  date: "2026-01-01 09:00",
  total_score: 40,
  par: 36,
  tee_rating: 36,
  tee_slope: 113,
  target_score: null,
  holes_played: 9,
  holes_choice: "front_9",
  round_type: "solo",
  is_serious: true,
  is_sim: false,
  notes: "",
  scores: [],
  detailed_stats: detailed,
  pars: PARS,
  hole_hcp: null,
  course_handicap: null,
  ...over,
});

describe("advancedStats", () => {
  it("GIR is strokes_to_green <= par - 2, bucketed by par", () => {
    const r = round([
      { strokes_to_green: 2 }, // par 4: GIR
      { strokes_to_green: 2 }, // par 3: miss
      { strokes_to_green: 4 }, // par 5: miss (4 > 3)
    ]);
    const a = advancedStats([r], [course]);
    expect(a.gir_overall).toBe(33.3);
    expect(a.gir_par4).toBe(100);
    expect(a.gir_par3).toBe(0);
    expect(a.gir_par5).toBe(0);
    expect(a.total_holes_tracked).toBe(3);
  });

  it("a par outside 3-5 counts only in the overall bucket", () => {
    const c: CourseDict = { ...course, pars: [6] };
    const a = advancedStats([round([{ strokes_to_green: 3 }], { pars: [6] })], [c]);
    expect(a.gir_overall).toBe(100); // 3 <= 6 - 2
    expect(a.gir_par3).toBeNull();
    expect(a.gir_par4).toBeNull();
    expect(a.gir_par5).toBeNull();
  });

  it("sim rounds count for GIR/STG but not putts or scramble", () => {
    const hole = { strokes_to_green: 4, putts: 2, score: 4 };
    const a = advancedStats([round([hole], { is_sim: true })], [course]);
    expect(a.total_holes_tracked).toBe(1);
    expect(a.total_holes_with_putts).toBe(0);
    expect(a.scramble_opportunities).toBe(0);
    const real = advancedStats([round([hole])], [course]);
    expect(real.total_holes_with_putts).toBe(1);
    expect(real.scramble_opportunities).toBe(1);
    expect(real.scramble_successes).toBe(1); // score 4 <= par 4
  });

  it("scramble needs a missed GIR and a score; success when score <= par", () => {
    const a = advancedStats(
      [
        round([
          { strokes_to_green: 3, score: 5 }, // miss, fail
          { strokes_to_green: 3, score: 3 }, // miss on par 3 (3 > 1), success
          { strokes_to_green: 2 }, // GIR: no opportunity
          { strokes_to_green: 5 }, // miss, no score: no opportunity
        ]),
      ],
      [course],
    );
    expect(a.scramble_opportunities).toBe(2);
    expect(a.scramble_successes).toBe(1);
    expect(a.scramble_rate).toBe(50);
  });

  it("putting buckets and penalties", () => {
    const a = advancedStats(
      [round([{ putts: 3, penalties: { water: 1, ob: 0, unplayable: 0, total: 1 } }, { putts: 2 }, { putts: 1 }])],
      [course],
    );
    expect(a.three_putt_rate).toBe(33.3);
    expect(a.two_putt_rate).toBe(33.3);
    expect(a.one_putt_rate).toBe(33.3);
    expect(a.avg_putts_overall).toBe(2);
    expect(a.penalties_water).toBe(1);
    expect(a.penalties_per_round).toBe(1);
  });

  it("club usage ignores X", () => {
    const a = advancedStats([round([{ clubs_used: ["Driver", "7 Iron", "X"] }, { clubs_used: ["Driver"] }])], [course]);
    expect(a.club_usage).toEqual({ Driver: 2, "7 Iron": 1 });
  });

  it("skips rounds without detailed stats", () => {
    expect(advancedStats([round([])], [course]).total_holes_with_putts).toBe(0);
  });

  it("takes pars from the round's snapshot, not the current course row", () => {
    // Snapshot par 4; the course was later edited to par 3. stg 2 is a GIR on par 4 only.
    const edited: CourseDict = { ...course, pars: [3] };
    const a = advancedStats([round([{ strokes_to_green: 2 }], { pars: [4] })], [edited]);
    expect(a.gir_par4).toBe(100);
    expect(a.gir_par3).toBeNull();
  });

  it("counts a round whose course was deleted when it has a pars snapshot", () => {
    const a = advancedStats([round([{ putts: 2 }], { course_name: "Gone" })], []);
    expect(a.total_holes_with_putts).toBe(1);
  });

  it("falls back to the course pars for rounds saved before the snapshot", () => {
    const a = advancedStats([round([{ strokes_to_green: 2 }], { pars: null })], [course]);
    expect(a.gir_par4).toBe(100);
  });

  it("skips a round with neither a snapshot nor a course", () => {
    const a = advancedStats([round([{ putts: 2 }], { pars: null, course_name: "Gone" })], []);
    expect(a.total_holes_with_putts).toBe(0);
  });

  it("matches the stats_cache row stored in the synthetic fixture", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "galf-stats-"));
    fs.copyFileSync(path.join(ROOT, "test/fixtures/synthetic.db"), path.join(dir, "galf.db"));
    const db = openDatabase(dir);
    try {
      const be = new GolfBackend(db);
      const row = db.prepare("SELECT data FROM stats_cache").get() as { data: string };
      const stored = JSON.parse(row.data);
      expect(Object.keys(stored).length).toBeGreaterThan(5);
      expect(JSON.parse(JSON.stringify(advancedStats(be.getRounds(), be.getCourses())))).toEqual(stored);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("clubAnalytics", () => {
  it("ranks, flags rarely used and never used, groups by category", () => {
    const usage = { Driver: 50, "7 Iron": 47, Putter: 2, "Mystery Stick": 1 };
    const r = clubAnalytics({ club_usage: usage }, ["Driver", "7 Iron", "PW"]);
    expect(r.total_shots).toBe(100);
    expect((r.ranked_clubs as JsonObj[])[0]).toEqual({ name: "Driver", count: 50, percentage: 50 });
    expect((r.rarely_used as JsonObj[]).map((c) => c.name)).toEqual(["Putter", "Mystery Stick"]);
    expect(r.never_used).toEqual(["PW"]);
    expect(r.category_breakdown).toEqual({ driver: 50, iron: 47, putter: 2, other: 1 });
  });

  it("empty usage gives the empty shape", () => {
    expect(clubAnalytics({ club_usage: {} }, ["Driver"])).toEqual({
      ranked_clubs: [],
      rarely_used: [],
      never_used: [],
      category_breakdown: {},
      total_shots: 0,
    });
  });
});

describe("strokeLeaks", () => {
  const leaks = (adv: JsonObj) => strokeLeaks(adv).map((x) => `${x.area}:${x.severity}`);

  it("fires only past each threshold", () => {
    expect(leaks({ avg_strokes_to_green_par4: 3 })).toEqual([]);
    expect(leaks({ avg_strokes_to_green_par4: 3.1 })).toEqual(["approach:medium"]);
    expect(leaks({ avg_strokes_to_green_par4: 4.1 })).toEqual(["approach:high"]);
    expect(leaks({ avg_strokes_to_green_par3: 1.5 })).toEqual([]);
    expect(leaks({ avg_strokes_to_green_par3: 1.6 })).toEqual(["tee_shots_par3:medium"]);
    expect(leaks({ avg_strokes_to_green_par3: 2.1 })).toEqual(["tee_shots_par3:high"]);
    expect(leaks({ three_putt_rate: 10 })).toEqual([]);
    expect(leaks({ three_putt_rate: 10.1 })).toEqual(["putting:medium"]);
    expect(leaks({ three_putt_rate: 20.1 })).toEqual(["putting:high"]);
    expect(leaks({ avg_putts_overall: 2.1 })).toEqual([]);
    expect(leaks({ avg_putts_overall: 2.2 })).toEqual(["putting_avg:medium"]);
    expect(leaks({ gir_overall: 30 })).toEqual([]);
    expect(leaks({ gir_overall: 29.9 })).toEqual(["gir:medium"]);
    expect(leaks({ gir_overall: 19.9 })).toEqual(["gir:high"]);
  });

  it("sorts high before medium and formats messages with toFixed", () => {
    const out = strokeLeaks({ gir_overall: 25, three_putt_rate: 30, total_holes_with_putts: 90 });
    expect(out.map((x) => x.severity)).toEqual(["high", "medium"]);
    expect(out[0]?.message).toBe("3-putt rate is 30.0% (90 holes tracked)");
    expect(out[1]?.message).toBe("GIR is 25.0% (amateur target: 30-40%)");
  });
});

describe("summaryStats", () => {
  it("derives 9-hole datapoints from 18s and counts handicap-eligible rounds", () => {
    const r18 = round([], { holes_played: 18, holes_choice: "full_18", total_score: 90 });
    const r9 = round([], { total_score: 44 });
    const s = summaryStats([r18, r9], false);
    expect(s.avg_score_18).toBe(90);
    expect(s.avg_score_9).toBe(44.5); // mean(90/2, 44)
    expect(s).toMatchObject({ handicap_eligible_18: 1, handicap_eligible_9: 1, total_holes_played: 27 });
  });

  it("sim rounds count toward handicap holes only when opted in", () => {
    const sim = round([], { is_sim: true, holes_played: 18, holes_choice: "full_18" });
    expect(summaryStats([sim], false)).toMatchObject({ total_sim: 1, handicap_eligible_18: 0 });
    expect(summaryStats([sim], true)).toMatchObject({ handicap_eligible_18: 1 });
  });
});
