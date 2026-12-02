/** WHS helpers (ported 1:1 from the original Python Backend.py; see git history). */
import { pyRoundFloat, pyRoundInt, nv, type PyNum, PyFloat } from "./pycompat.js";
import type { CourseDict, RoundLike } from "./types.js";

/**
 * WHS course handicap: index x slope/113 + (rating - par), rounded.
 *
 * 9-hole rounds: a rating under 50 is a 9-hole rating and pairs with the
 * 9-hole par and half the index; an 18-hole rating gives the 18-hole course
 * handicap halved (same <50 rule as pairNineHoles).
 */
export function courseHandicap(
  index: number | null,
  slope: number | null | undefined,
  rating: PyNum | null | undefined,
  par: number,
  nine = false,
  fullPar: number | null = null,
): number | null {
  if (index === null || index === undefined || !slope || rating === null || rating === undefined) return null;
  const r = nv(rating);
  if (nine) {
    if (r < 50) return pyRoundInt(((index / 2) * slope) / 113 + (r - par));
    return pyRoundInt(((index * slope) / 113 + (r - (fullPar || par * 2))) / 2);
  }
  return pyRoundInt((index * slope) / 113 + (r - par));
}

/** Python divmod for non-negative ints. */
function divmod(a: number, b: number): [number, number] {
  const q = Math.floor(a / b);
  return [q, a - q * b];
}

/**
 * Handicap strokes received on each hole (WHS stroke allocation).
 *
 * hcps: stroke index of each played hole, in play order. Holes are ranked
 * hardest (lowest index) first; every hole gets ch // n strokes and the
 * ch % n hardest get one more. A plus handicap (ch < 0) gives strokes back
 * on the easiest holes instead.
 */
export function strokesPerHole(ch: number | null, hcps: number[]): number[] {
  const n = hcps.length;
  if (!n || ch === null) return new Array(n).fill(0);
  const order = [...Array(n).keys()].sort((a, b) => hcps[a] - hcps[b]);
  const out = new Array(n).fill(0);
  if (ch >= 0) {
    const [base, extra] = divmod(ch, n);
    order.forEach((i, rank) => {
      out[i] = base + (rank < extra ? 1 : 0);
    });
  } else {
    const [base, extra] = divmod(-ch, n);
    [...order].reverse().forEach((i, rank) => {
      out[i] = -(base + (rank < extra ? 1 : 0));
    });
  }
  return out;
}

export function isNine(r: RoundLike): boolean {
  return r.holes_choice === "front_9" || r.holes_choice === "back_9" || r.holes_played === 9;
}

function truthyList<T>(v: T[] | null | undefined): v is T[] {
  return Array.isArray(v) && v.length > 0;
}

/** Python isinstance(v, (int, float)) and not isinstance(v, bool). */
export function isNumberScore(v: unknown): v is number {
  return (typeof v === "number" && Number.isFinite(v)) || v instanceof PyFloat;
}

/**
 * (played hole indexes, pars, hole_hcp) for a round. Prefers the round's own
 * snapshot; falls back to the course row for rounds saved before it.
 * hole_hcp is null when unknown or misaligned with pars.
 */
export function roundHoleLayout(
  r: RoundLike,
  course: CourseDict | null | undefined,
): [number[], number[], number[] | null] {
  const pars: number[] = truthyList(r.pars) ? r.pars : truthyList(course?.pars) ? course!.pars : [];
  let hcp: number[] | null = truthyList(r.hole_hcp) ? r.hole_hcp : truthyList(course?.hole_hcp) ? course!.hole_hcp! : null;
  if (hcp && hcp.length !== pars.length) hcp = null;
  const scores = (truthyList(r.scores) ? r.scores : []) as unknown[];
  const holes: number[] = [];
  scores.forEach((v, i) => {
    if (isNumberScore(v) && i < pars.length) holes.push(i);
  });
  return [holes, pars, hcp];
}

/**
 * WHS adjusted gross score: each hole capped at net double bogey
 * (par + 2 + strokes received), or par + 5 before an index exists.
 * Rounds without per-hole scores keep their total. Without a hole HCP row,
 * strokes are spread evenly (ceil(ch / n) per hole) — lenient, never harsher
 * than the true cap.
 */
export function adjustedGross(r: RoundLike, index: number | null, course: CourseDict | null | undefined): number | null {
  const total = r.total_score ?? null;
  const [holes, pars, hcp] = roundHoleLayout(r, course);
  if (!holes.length || total === null) return total;
  const scores = r.scores as unknown[];
  let caps: number[];
  if (index === null) {
    caps = holes.map((i) => pars[i] + 5);
  } else {
    const par = holes.reduce((s, i) => s + pars[i], 0);
    const ch = courseHandicap(index, r.tee_slope, r.tee_rating, par, isNine(r), pars.reduce((a, b) => a + b, 0));
    if (ch === null) {
      caps = holes.map((i) => pars[i] + 5);
    } else if (hcp) {
      const given = strokesPerHole(
        ch,
        holes.map((i) => hcp[i]),
      );
      caps = holes.map((i, k) => pars[i] + 2 + given[k]);
    } else {
      const even = ch > 0 ? Math.ceil(ch / holes.length) : 0;
      caps = holes.map((i) => pars[i] + 2 + even);
    }
  }
  let excess = 0;
  holes.forEach((i, k) => {
    excess += Math.max(0, nv(scores[i] as PyNum) - caps[k]);
  });
  return total - excess;
}

/** round((113 * (score - rating)) / slope, 1); null on bad input. */
export function differential(score: number | null | undefined, rating: PyNum | null | undefined, slope: number | null | undefined): number | null {
  if (score === null || score === undefined || rating === null || rating === undefined || slope === null || slope === undefined) return null;
  if (slope === 0) return null;
  return pyRoundFloat((113 * (score - nv(rating))) / slope, 1);
}
