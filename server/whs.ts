/** WHS helpers: course handicap, stroke allocation, adjusted gross score, differentials. */
import { mean, nth, roundTo, sortBy } from "./num.js";
import type {
  CourseDict,
  Entry18,
  HandicapProgress,
  HandicapResult,
  PairedRound,
  RoundDict,
  RoundLike,
} from "./types.js";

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
  rating: number | null | undefined,
  par: number,
  nine = false,
  fullPar: number | null = null,
): number | null {
  if (index === null || index === undefined || !slope || rating === null || rating === undefined) return null;
  if (nine) {
    if (rating < 50) return roundTo(((index / 2) * slope) / 113 + (rating - par));
    return roundTo(((index * slope) / 113 + (rating - (fullPar || par * 2))) / 2);
  }
  return roundTo((index * slope) / 113 + (rating - par));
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
  const order = [...Array(n).keys()].sort((a, b) => nth(hcps, a) - nth(hcps, b));
  const out = new Array(n).fill(0);
  if (ch >= 0) {
    const base = Math.floor(ch / n);
    const extra = ch % n;
    order.forEach((i, rank) => {
      out[i] = base + (rank < extra ? 1 : 0);
    });
  } else {
    const base = Math.floor(-ch / n);
    const extra = -ch % n;
    [...order].reverse().forEach((i, rank) => {
      out[i] = -(base + (rank < extra ? 1 : 0));
    });
  }
  return out;
}

function isNine(r: RoundLike): boolean {
  return r.holes_choice === "front_9" || r.holes_choice === "back_9" || r.holes_played === 9;
}

function truthyList<T>(v: T[] | null | undefined): v is T[] {
  return Array.isArray(v) && v.length > 0;
}

/** A recorded hole score (null/blank holes are skipped). */
function isNumberScore(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Pars of a round: its own snapshot, else the course row's (empty when neither exists). */
export function roundPars(r: RoundLike, course: CourseDict | null | undefined): number[] {
  return truthyList(r.pars) ? r.pars : truthyList(course?.pars) ? course!.pars : [];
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
  const pars = roundPars(r, course);
  let hcp: number[] | null = truthyList(r.hole_hcp)
    ? r.hole_hcp
    : truthyList(course?.hole_hcp)
      ? course!.hole_hcp!
      : null;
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
export function adjustedGross(
  r: RoundLike,
  index: number | null,
  course: CourseDict | null | undefined,
): number | null {
  const total = r.total_score ?? null;
  const [holes, pars, hcp] = roundHoleLayout(r, course);
  if (!holes.length || total === null) return total;
  const scores = r.scores as unknown[];
  let caps: number[];
  if (index === null) {
    caps = holes.map((i) => nth(pars, i) + 5);
  } else {
    const par = holes.reduce((s, i) => s + nth(pars, i), 0);
    const ch = courseHandicap(
      index,
      r.tee_slope,
      r.tee_rating,
      par,
      isNine(r),
      pars.reduce((a, b) => a + b, 0),
    );
    if (ch === null) {
      caps = holes.map((i) => nth(pars, i) + 5);
    } else if (hcp) {
      const given = strokesPerHole(
        ch,
        holes.map((i) => nth(hcp, i)),
      );
      caps = holes.map((i, k) => nth(pars, i) + 2 + nth(given, k));
    } else {
      const even = ch > 0 ? Math.ceil(ch / holes.length) : 0;
      caps = holes.map((i) => nth(pars, i) + 2 + even);
    }
  }
  let excess = 0;
  holes.forEach((i, k) => {
    excess += Math.max(0, (scores[i] as number) - nth(caps, k));
  });
  return total - excess;
}

/** 113 x (score - rating) / slope, to one decimal; null on bad input. */
export function differential(
  score: number | null | undefined,
  rating: number | null | undefined,
  slope: number | null | undefined,
): number | null {
  if (
    score === null ||
    score === undefined ||
    rating === null ||
    rating === undefined ||
    slope === null ||
    slope === undefined
  )
    return null;
  if (slope === 0) return null;
  return roundTo((113 * (score - rating)) / slope, 1);
}

// ---------------------------------------------------------------------------
// Handicap Index engine: rounds + courses in, index / progress / series out.
// ---------------------------------------------------------------------------

export interface HandicapOpts {
  /** Opt-in: serious sim rounds feed the index. */
  simInHandicap: boolean;
}

/** Solo, serious rounds; sim rounds only when opted in. */
export function countsTowardHandicap(r: RoundDict, simInHandicap: boolean): boolean {
  return r.round_type === "solo" && !!r.is_serious && (simInHandicap || !r.is_sim);
}

/** Pair front_9 + back_9 from same course+tee into virtual 18-hole entries. */
function pairNineHoles(rounds9: RoundDict[]): PairedRound[] {
  const buckets = new Map<string, { key: [string | null, string | null]; front: RoundDict[]; back: RoundDict[] }>();
  for (const r of rounds9) {
    const choice = r.holes_choice;
    if (choice !== "front_9" && choice !== "back_9") continue;
    const k = JSON.stringify([r.course_name, r.tee_color]);
    if (!buckets.has(k)) buckets.set(k, { key: [r.course_name, r.tee_color], front: [], back: [] });
    buckets.get(k)![choice === "front_9" ? "front" : "back"].push(r);
  }
  const paired: PairedRound[] = [];
  for (const { key, front, back } of buckets.values()) {
    const fronts = sortBy(front, (r) => r.date || "");
    const backs = sortBy(back, (r) => r.date || "");
    for (let i = 0; i < Math.min(fronts.length, backs.length); i++) {
      const f = nth(fronts, i);
      const bk = nth(backs, i);
      // A rating < 50 is a 9-hole rating (halves sum); >= 50 is the full
      // 18-hole rating stored per half. Older rounds hold the first kind,
      // newer ones the second, so a pair can mix them: use the 18-hole
      // rating then. Summing 9-hole + 18-hole gave a ~105 rating and a
      // negative differential.
      const rf = f.tee_rating!;
      const rb = bk.tee_rating!;
      const combined = rf >= 50 ? rf : rb >= 50 ? rb : rf + rb;
      const fd = f.date || "";
      const bd = bk.date || "";
      paired.push({
        course_name: key[0],
        tee_color: key[1],
        total_score: f.total_score! + bk.total_score!,
        tee_rating: combined,
        tee_slope: f.tee_slope,
        holes_played: 18,
        date: fd >= bd ? fd : bd,
        _paired: true,
        _front: f,
        _back: bk,
      });
    }
  }
  return paired;
}

/** Solo, serious rounds with a usable rating/slope (sim only if opted in). */
function eligibleRounds(all: RoundDict[], simInHandicap: boolean): RoundDict[] {
  return all.filter(
    (r) =>
      countsTowardHandicap(r, simInHandicap) &&
      (r.holes_played === 9 || r.holes_played === 18) &&
      r.tee_rating !== null &&
      !!r.tee_slope &&
      Number.isInteger(r.total_score) &&
      roundIsConsistent(r),
  );
}

/**
 * Eligible rounds as 18-hole entries, oldest first. 9-hole halves are paired
 * into virtual 18s BEFORE any windowing so a front-9 never loses its back-9
 * partner to the 20-round cut.
 */
function handicapEligible18s(all: RoundDict[], simInHandicap: boolean): Entry18[] {
  const eligible = eligibleRounds(all, simInHandicap);
  const r18 = eligible.filter((r) => r.holes_played === 18);
  const r9 = eligible.filter((r) => r.holes_played === 9);
  const all18: Entry18[] = [...r18, ...pairNineHoles(r9)];
  return sortBy(all18, (r) => r.date || "");
}

function applyHandicapTable(sorted: number[]): number {
  const n = sorted.length;
  const lowest = (k: number) => mean(sorted.slice(0, k));
  let idx: number;
  if (n === 3) idx = nth(sorted, 0) - 2.0;
  else if (n === 4) idx = nth(sorted, 0) - 1.0;
  else if (n === 5) idx = nth(sorted, 0);
  else if (n === 6) idx = lowest(2) - 1.0;
  else if (n <= 8) idx = lowest(2);
  else if (n <= 11) idx = lowest(3);
  else if (n <= 14) idx = lowest(4);
  else if (n <= 16) idx = lowest(5);
  else if (n <= 18) idx = lowest(6);
  else if (n === 19) idx = lowest(7);
  else idx = lowest(8);
  // WHS (2020+): no 0.96 "bonus for excellence" multiplier
  return roundTo(idx, 1);
}

/**
 * Walk eligible 18s oldest first. Each round's adjusted gross score uses the
 * index as it stood before that round (par + 5 cap until one exists).
 */
function differentialSeries(
  all: RoundDict[],
  courses: Map<string, CourseDict>,
  simInHandicap: boolean,
): { entry: Entry18; ags: number; diff: number }[] {
  const series: { entry: Entry18; ags: number; diff: number }[] = [];
  const diffs: number[] = [];
  const courseOf = (n: string | null) => (n === null ? undefined : courses.get(n));
  for (const r of handicapEligible18s(all, simInHandicap)) {
    const recent = diffs.slice(-20);
    const index = recent.length >= 3 ? applyHandicapTable([...recent].sort((a, c) => a - c)) : null;
    let ags: number;
    if ("_paired" in r) {
      ags = [r._front, r._back].reduce((sum, h) => sum + adjustedGross(h, index, courseOf(h.course_name))!, 0);
    } else {
      ags = adjustedGross(r, index, courseOf(r.course_name))!;
    }
    const diff = differential(ags, r.tee_rating, r.tee_slope);
    if (diff === null) continue;
    diffs.push(diff);
    series.push({ entry: r, ags, diff });
  }
  return series;
}

/**
 * Handicap Index, progress toward one, and the differential list for `rounds`.
 * Pure: the caller loads the rounds and courses (a duplicate course name keeps
 * the last row).
 */
export function handicap(rounds: RoundDict[], courses: CourseDict[], opts: HandicapOpts): HandicapResult {
  const sim = opts.simInHandicap;
  const series = differentialSeries(rounds, new Map(courses.map((c) => [c.name, c])), sim);

  // WHS: last 20 differentials (a paired 9+9 counts as one)
  const last20 = series.slice(-20).map((x) => x.diff);
  const index = last20.length < 3 ? null : applyHandicapTable(last20.sort((a, c) => a - c));

  const n = series.length;
  const nines = eligibleRounds(rounds, sim).filter((r) => r.holes_played === 9);
  const paired = series.filter((x) => "_paired" in x.entry).length;
  const simsExcluded = !sim && rounds.some((r) => r.is_sim && r.is_serious && r.round_type === "solo");
  let provisional: number | null = null;
  if (n >= 1 && n <= 2) provisional = roundTo(Math.min(...series.map((x) => x.diff)) - 2.0, 1);
  const progress: HandicapProgress = {
    eligible: n,
    needed: Math.max(0, 3 - n),
    unpaired_9: nines.length - 2 * paired,
    provisional,
    sims_excluded: simsExcluded,
  };

  const differentials = sortBy(
    series.map((x) => {
      const r = x.entry;
      const label =
        "_paired" in r ? `${r.course_name} (F9 ${r._front.total_score} + B9 ${r._back.total_score})` : r.course_name;
      return {
        diff: x.diff,
        course: label,
        score: r.total_score,
        ags: x.ags,
        holes: 18 as const,
        date: r.date || "N/A",
      };
    }),
    (x) => x.diff,
  );
  return { index, progress, differentials };
}

/** Largest total_score vs hole-score-sum gap kept out of the "inconsistent" bucket (see roundIsConsistent). */
export const SCORE_SUM_TOLERANCE = 5;

/**
 * Whether a stored round's numbers agree enough to count: hole scores (when
 * present) must cover holes_played holes, and total_score must be within
 * SCORE_SUM_TOLERANCE of their sum. Rounds that fail are left out of the
 * handicap instead of becoming an absurd differential (adjusted gross =
 * total - excess of the hole scores, so a total far below its own hole
 * scores goes negative; a 9-hole total filed as 18 holes sits far under the
 * rating). Small gaps stay: older rounds can carry a hand-corrected total
 * and their numbers must not shift. New saves must match exactly (addRound).
 */
export function roundIsConsistent(r: RoundLike): boolean {
  if (!truthyList(r.scores)) return true;
  const nums = r.scores.filter(isNumberScore);
  if (!nums.length) return true;
  if (nums.length !== r.holes_played) return false;
  return Math.abs(nums.reduce((a, b) => a + b, 0) - (r.total_score ?? 0)) <= SCORE_SUM_TOLERANCE;
}
