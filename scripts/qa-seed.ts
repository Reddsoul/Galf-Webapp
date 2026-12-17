/**
 * Fill a QA data dir with synthetic rounds, including rounds shaped like the
 * prod bug (written straight to the DB, as old rows were; the API now rejects
 * them). Used by `npm run qa -- --seed`. Refuses a non-empty DB.
 */
import path from "node:path";
import { GolfBackend } from "../server/backend.js";
import { openDatabase } from "../server/db.js";

const dir = process.argv[2];
if (!dir || /\/Volumes\/docker|\/Galf\/data/.test(path.resolve(dir))) {
  console.error("usage: qa-seed.ts <qa data dir> (never a prod path)");
  process.exit(1);
}
const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const HCP = [1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18];
const db = openDatabase(dir);
const be = new GolfBackend(db);
if (be.getRounds().length) {
  console.error("QA DB already has rounds; use --fresh/--seed on an empty dir");
  process.exit(1);
}
be.addCourse({
  name: "QA Links",
  club: "QA GC",
  pars: PARS,
  hole_hcp: HCP,
  tee_boxes: [
    { color: "White", rating: 71.2, slope: 125 },
    { color: "Nine", rating: 35.6, slope: 125 },
  ],
  yardages: {},
});
const holes = (idx: number[], f: (i: number) => number) => PARS.map((p, i) => (idx.includes(i) ? f(p) : null));
const ALL = [...PARS.keys()];

// Good: five 18-hole rounds, 85-90
[1, 2, 0, 1, 2].forEach((over, k) => {
  const scores = holes(ALL, (p) => p + (over === 0 ? 1 : 1));
  scores[k] = (scores[k] as number) + (k % 3) - 1;
  be.addRound({
    course_name: "QA Links",
    tee_color: "White",
    date: `2026-05-0${k + 1} 10:00`,
    is_serious: true,
    round_type: "solo",
    holes_played: 18,
    holes_choice: "full_18",
    scores,
    total_score: scores.reduce<number>((a, b) => a + (b ?? 0), 0),
  });
});

const insert = (o: {
  date: string;
  tee: string;
  rating: number;
  choice: string;
  played: number;
  total: number;
  scores: unknown[];
  note: string;
}) =>
  db
    .prepare(
      `INSERT INTO rounds (user_id, course_name, tee_color, date, total_score, par, tee_rating, tee_slope, target_score,
        holes_played, holes_choice, round_type, is_serious, is_sim, notes, scores, detailed_stats, pars, hole_hcp, course_handicap)
       VALUES (1, 'QA Links', ?, ?, ?, 72, ?, 125, 80, ?, ?, 'solo', 1, 0, ?, ?, '[]', ?, ?, NULL)`,
    )
    .run(
      o.tee,
      o.date,
      o.total,
      o.rating,
      o.played,
      o.choice,
      o.note,
      JSON.stringify(o.scores),
      JSON.stringify(PARS),
      JSON.stringify(HCP),
    );

// Bad 1: total 85 typed, hole scores sum to 128 (one hole 60) -> adjusted gross 32 on the old code
insert({
  date: "2026-06-01 10:00",
  tee: "White",
  rating: 71.2,
  choice: "full_18",
  played: 18,
  total: 85,
  note: "BAD: total below hole scores",
  scores: holes(ALL, (p) => p).map((v, i) => (i === 0 ? 60 : v)),
});
// Bad 2: nine holes of scores saved as an 18-hole round
insert({
  date: "2026-06-02 10:00",
  tee: "White",
  rating: 71.2,
  choice: "full_18",
  played: 18,
  total: 44,
  note: "BAD: 9-hole total filed as 18",
  scores: holes(ALL.slice(0, 9), () => 5),
});
// Bad 3: 9-hole rating front paired with 18-hole rating back
insert({
  date: "2026-06-03 10:00",
  tee: "Nine",
  rating: 35.6,
  choice: "front_9",
  played: 9,
  total: 45,
  note: "BAD: mixed rating (front)",
  scores: holes(ALL.slice(0, 9), () => 5),
});
insert({
  date: "2026-06-04 10:00",
  tee: "Nine",
  rating: 71.2,
  choice: "back_9",
  played: 9,
  total: 45,
  note: "BAD: mixed rating (back)",
  scores: holes(ALL.slice(9), () => 5),
});
db.close();
console.log("seeded QA Links: 5 good rounds + 4 bad rows (notes start with BAD:)");
