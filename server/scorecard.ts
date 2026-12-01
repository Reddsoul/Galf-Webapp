/** Scorecard export (generate_scorecard_data in Backend.py). */
import type { GolfBackend } from "./backend.js";
import { nv, type PyNum } from "./pycompat.js";
import type { JsonObj, RoundDict } from "./types.js";
import { roundHoleLayout, strokesPerHole } from "./whs.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

const sum = (a: any[]) => a.reduce((s: number, v: PyNum | null) => s + (v === null ? 0 : nv(v)), 0);
const nonEmpty = (a: unknown) => Array.isArray(a) && a.length > 0;

export function generateScorecardData(backend: GolfBackend, r: RoundDict): JsonObj {
  const course = backend.getCourseByName(r.course_name);
  const scores: any[] = r.scores;
  const pars: number[] = nonEmpty(r.pars)
    ? r.pars!
    : course && nonEmpty(course.pars)
      ? course.pars
      : new Array(scores.length).fill(4);
  // Stroke index + strokes received, aligned with pars (null = unknown/unplayed)
  const [holes, , holeHcp] = roundHoleLayout(r, course);
  const ch = r.course_handicap;
  const strokes: (number | null)[] = new Array(pars.length).fill(null);
  let netTotal: number | null = null;
  if (holeHcp && ch !== null && holes.length) {
    const given = strokesPerHole(
      ch,
      holes.map((i) => holeHcp[i]),
    );
    holes.forEach((i, k) => {
      strokes[i] = given[k];
    });
  }
  if (ch !== null && r.total_score !== null) netTotal = r.total_score - ch;
  let yardages: any[] = [];
  if (course && r.tee_color !== null) yardages = course.yardages[r.tee_color] ?? [];
  // Per-hole putts from detailed_stats (sim rounds auto-roll these). Kept
  // aligned with `scores`; null where the hole has no putt data.
  const detailed: any[] = r.detailed_stats || [];
  const putts = scores.map((_, i) => {
    if (i >= detailed.length) return null;
    const h = detailed[i] || {};
    return Object.prototype.hasOwnProperty.call(h, "putts") ? h.putts : null;
  });
  const diff = (r.total_score as number) - (r.par as number);
  const diffStr = diff > 0 ? `+${diff}` : diff === 0 ? "E" : String(diff);
  const front9Scores = scores.slice(0, 9).filter((s) => s !== null);
  const back9Scores = scores.length > 9 ? scores.slice(9, 18).filter((s) => s !== null) : [];
  // Filter putts with the same mask as scores so indices line up in the UI.
  const front9Putts = scores.slice(0, 9).flatMap((s, i) => (s !== null ? [putts[i]] : []));
  const back9Putts =
    scores.length > 9 ? scores.slice(9, 18).flatMap((s, i) => (s !== null ? [putts[9 + i]] : [])) : [];
  const front9Pars = pars.slice(0, 9);
  const back9Pars = pars.length > 9 ? pars.slice(9, 18) : [];
  const front9Yards = yardages.length >= 9 ? yardages.slice(0, 9) : yardages;
  const back9Yards = yardages.length >= 18 ? yardages.slice(9, 18) : [];
  return {
    course_name: r.course_name,
    club_name: course ? course.club : "",
    date: r.date,
    tee_color: r.tee_color,
    holes_played: r.holes_played,
    holes_choice: r.holes_choice,
    total_score: r.total_score,
    par: r.par,
    diff_str: diffStr,
    target_score: r.target_score,
    round_type: r.round_type,
    is_serious: r.is_serious,
    is_sim: r.is_sim,
    notes: r.notes,
    pars,
    hole_hcp: holeHcp,
    strokes,
    course_handicap: ch,
    net_total: netTotal,
    scores,
    putts,
    yardages,
    front_9: {
      pars: front9Pars,
      hole_hcp: holeHcp ? holeHcp.slice(0, 9) : [],
      strokes: strokes.slice(0, 9),
      scores: front9Scores,
      putts: front9Putts,
      yardages: front9Yards,
      par_total: sum(front9Pars),
      score_total: front9Scores.length ? sum(front9Scores) : 0,
      yards_total: front9Yards.length ? sum(front9Yards) : 0,
    },
    back_9: {
      pars: back9Pars,
      hole_hcp: holeHcp ? holeHcp.slice(9, 18) : [],
      strokes: strokes.slice(9, 18),
      scores: back9Scores,
      putts: back9Putts,
      yardages: back9Yards,
      par_total: back9Pars.length ? sum(back9Pars) : 0,
      score_total: back9Scores.length ? sum(back9Scores) : 0,
      yards_total: back9Yards.length ? sum(back9Yards) : 0,
    },
  };
}
