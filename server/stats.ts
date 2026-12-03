/** Statistics: round summary, advanced (GIR / putting / scramble), club usage, stroke leaks. Pure: rounds in, numbers out. */
import { get, mean, nth, roundTo, sortBy, truthy } from "./num.js";
import type { CourseDict, JsonObj, RoundDict } from "./types.js";
import { countsTowardHandicap, roundPars } from "./whs.js";

// Club categories for analytics (category is the only field used)
const CLUB_CATEGORIES: Record<string, string> = {
  Driver: "driver",
  "3 Wood": "wood",
  "5 Wood": "wood",
  "7 Wood": "wood",
  Hybrid: "hybrid",
  "2 Hybrid": "hybrid",
  "3 Hybrid": "hybrid",
  "4 Hybrid": "hybrid",
  "5 Hybrid": "hybrid",
  "2 Iron": "iron",
  "3 Iron": "iron",
  "4 Iron": "iron",
  "5 Iron": "iron",
  "6 Iron": "iron",
  "7 Iron": "iron",
  "8 Iron": "iron",
  "9 Iron": "iron",
  PW: "wedge",
  GW: "wedge",
  SW: "wedge",
  LW: "wedge",
  Putter: "putter",
};

type RoundCounts = Record<
  | "total"
  | "serious"
  | "solo"
  | "scramble"
  | "sim"
  | "holes_18"
  | "holes_9"
  | "all_holes"
  | "hc_18"
  | "hc_9"
  | "hc_holes",
  number
>;

function roundSummaryCounts(rounds: RoundDict[], simInHandicap: boolean): RoundCounts {
  const c: RoundCounts = {
    total: 0,
    serious: 0,
    solo: 0,
    scramble: 0,
    sim: 0,
    holes_18: 0,
    holes_9: 0,
    all_holes: 0,
    hc_18: 0,
    hc_9: 0,
    hc_holes: 0,
  };
  for (const r of rounds) {
    c.total += 1;
    const holes = r.holes_played as number;
    c.all_holes += holes;
    if (r.is_sim) c.sim += 1;
    if (r.is_serious) c.serious += 1;
    if (r.round_type === "solo") c.solo += 1;
    if (r.round_type === "scramble") c.scramble += 1;
    if (holes === 18) c.holes_18 += 1;
    else if (holes === 9) c.holes_9 += 1;
    if (countsTowardHandicap(r, simInHandicap)) {
      c.hc_holes += holes;
      if (holes === 18) c.hc_18 += 1;
      else if (holes === 9) c.hc_9 += 1;
    }
  }
  return c;
}

export function summaryStats(rs: RoundDict[], simInHandicap: boolean): JsonObj {
  const c = roundSummaryCounts(rs, simInHandicap);
  // Avg scores: include sim rounds, derive 9h datapoints from 18h rounds
  const all18: number[] = [];
  const all9: number[] = [];
  for (const r of rs) {
    const score = r.total_score;
    if (score === null || r.round_type !== "solo") continue;
    if (r.is_serious || r.is_sim) {
      if (r.holes_played === 18) {
        all18.push(score);
        all9.push(score / 2);
      } else if (r.holes_played === 9) {
        all9.push(score);
      }
    }
  }
  return {
    total_rounds: c.total,
    total_irl: c.total - c.sim,
    total_sim: c.sim,
    serious_rounds: c.serious,
    solo_rounds: c.solo,
    scramble_rounds: c.scramble,
    rounds_18: c.holes_18,
    rounds_9: c.holes_9,
    avg_score_18: all18.length ? roundTo(mean(all18), 1) : null,
    avg_score_9: all9.length ? roundTo(mean(all9), 1) : null,
    handicap_eligible_18: c.hc_18,
    handicap_eligible_9: c.hc_9,
    total_holes_played: c.hc_holes,
    all_holes_played: c.all_holes,
  };
}

export function advancedStats(rounds: RoundDict[], courses: CourseDict[]): JsonObj {
  const stats = {
    gir: { par3: [] as number[], par4: [] as number[], par5: [] as number[], overall: [] as number[] },
    putts: { par3: [] as number[], par4: [] as number[], par5: [] as number[], overall: [] as number[] },
    strokes_to_green: { par3: [] as number[], par4: [] as number[], par5: [] as number[] },
    three_putt_count: 0,
    two_putt_count: 0,
    one_putt_count: 0,
    total_holes_with_putts: 0,
    holes_with_stg: 0,
    club_usage: {} as Record<string, number>,
    scramble_opportunities: 0,
    scramble_successes: 0,
    penalties: { water: 0, ob: 0, unplayable: 0, total: 0 },
    detailed_rounds: 0,
  };

  const courseByName = new Map(courses.map((c) => [c.name, c]));

  for (const rd of rounds) {
    if (!truthy(rd.detailed_stats)) continue;
    const course = rd.course_name === null ? undefined : courseByName.get(rd.course_name);
    const isSim = rd.is_sim;
    const pars = roundPars(rd, course);
    if (!pars.length) continue;
    const detailed = rd.detailed_stats;
    stats.detailed_rounds += 1;

    detailed.forEach((hole: JsonObj, holeIdx: number) => {
      if (holeIdx >= pars.length) return;
      const par = nth(pars, holeIdx);
      const parKey = par === 3 || par === 4 || par === 5 ? (`par${par}` as "par3" | "par4" | "par5") : null;
      const stg = get(hole, "strokes_to_green");
      const putts = get(hole, "putts");
      const clubsUsed = get(hole, "clubs_used", []) ?? [];
      const score = get(hole, "score");

      if (stg !== null && stg !== undefined) {
        // GIR / strokes-to-green include sim rounds: the approach shots are
        // real player input (only putts are auto-rolled).
        stats.holes_with_stg += 1;
        const isGir = stg <= par - 2;
        stats.gir.overall.push(isGir ? 1 : 0);
        if (parKey) {
          stats.gir[parKey].push(isGir ? 1 : 0);
          stats.strokes_to_green[parKey].push(stg);
        }
        // Scramble depends on the total score (putts included), so sim
        // rounds would taint it with random auto-putts — exclude them.
        if (!isGir && score !== null && score !== undefined && !isSim) {
          stats.scramble_opportunities += 1;
          if (score <= par) stats.scramble_successes += 1;
        }
      }

      if (putts !== null && putts !== undefined && !isSim) {
        stats.putts.overall.push(putts);
        stats.total_holes_with_putts += 1;
        if (parKey) stats.putts[parKey].push(putts);
        if (putts >= 3) stats.three_putt_count += 1;
        else if (putts === 2) stats.two_putt_count += 1;
        else if (putts === 1) stats.one_putt_count += 1;
      }

      for (const club of clubsUsed as string[]) {
        if (club !== "X") stats.club_usage[club] = (stats.club_usage[club] ?? 0) + 1;
      }

      const pen = get(hole, "penalties");
      if (truthy(pen)) {
        stats.penalties.water += get(pen, "water", 0);
        stats.penalties.ob += get(pen, "ob", 0);
        stats.penalties.unplayable += get(pen, "unplayable", 0);
        stats.penalties.total += get(pen, "total", 0);
      }
    });
  }

  const thp = stats.total_holes_with_putts;
  const sco = stats.scramble_opportunities;
  const dr = stats.detailed_rounds;
  const hws = stats.holes_with_stg;
  const rate = (n: number, d: number) => (d > 0 ? roundTo((n / d) * 100, 1) : null);
  const result: JsonObj = {
    gir_overall: calcPercentage(stats.gir.overall),
    gir_par3: calcPercentage(stats.gir.par3),
    gir_par4: calcPercentage(stats.gir.par4),
    gir_par5: calcPercentage(stats.gir.par5),
    avg_putts_overall: calcAverage(stats.putts.overall),
    avg_putts_par3: calcAverage(stats.putts.par3),
    avg_putts_par4: calcAverage(stats.putts.par4),
    avg_putts_par5: calcAverage(stats.putts.par5),
    avg_strokes_to_green_par3: calcAverage(stats.strokes_to_green.par3),
    avg_strokes_to_green_par4: calcAverage(stats.strokes_to_green.par4),
    avg_strokes_to_green_par5: calcAverage(stats.strokes_to_green.par5),
    three_putt_rate: rate(stats.three_putt_count, thp),
    two_putt_rate: rate(stats.two_putt_count, thp),
    one_putt_rate: rate(stats.one_putt_count, thp),
    scramble_rate: rate(stats.scramble_successes, sco),
    club_usage: stats.club_usage,
    // "tracked" = any hole with detailed approach data (GIR/STG), incl sim.
    // Putting-rate denominators still use total_holes_with_putts (real only).
    total_holes_tracked: hws,
    total_holes_with_putts: thp,
    scramble_opportunities: sco,
    scramble_successes: stats.scramble_successes,
    penalties_total: stats.penalties.total,
    penalties_water: stats.penalties.water,
    penalties_ob: stats.penalties.ob,
    penalties_unplayable: stats.penalties.unplayable,
    penalties_per_round: dr > 0 ? roundTo(stats.penalties.total / dr, 2) : null,
  };

  return result;
}

export function clubAnalytics(adv: JsonObj, bagClubNames: string[]): JsonObj {
  const clubUsage: Record<string, number> = get(adv, "club_usage", {}) ?? {};
  if (!truthy(clubUsage)) {
    return { ranked_clubs: [], rarely_used: [], never_used: [], category_breakdown: {}, total_shots: 0 };
  }
  const totalShots = Object.values(clubUsage).reduce((a, c) => a + c, 0);
  const ranked = sortBy(Object.entries(clubUsage), ([, n]) => n, true);
  const rankedClubs = ranked.map(([name, count]) => ({
    name,
    count,
    percentage: roundTo((count / totalShots) * 100, 1),
  }));
  const rarelyUsed = rankedClubs.filter((c) => c.percentage < 3);
  const bagClubs = bagClubNames;
  const usedClubs = new Set(Object.keys(clubUsage));
  const neverUsed = bagClubs.filter((c) => !usedClubs.has(c));
  const categoryBreakdown: Record<string, number> = {};
  for (const [club, count] of Object.entries(clubUsage)) {
    const cat = CLUB_CATEGORIES[club] ?? "other";
    categoryBreakdown[cat] = (categoryBreakdown[cat] ?? 0) + count;
  }
  return {
    ranked_clubs: rankedClubs,
    rarely_used: rarelyUsed,
    never_used: neverUsed,
    category_breakdown: categoryBreakdown,
    total_shots: totalShots,
  };
}

export function strokeLeaks(adv: JsonObj): JsonObj[] {
  const insights: JsonObj[] = [];
  const val = (k: string): number | null => get(adv, k);
  const stg4 = val("avg_strokes_to_green_par4");
  if (stg4 !== null && stg4 !== undefined) {
    const excess = stg4 - 2;
    if (excess > 1) {
      insights.push({
        area: "approach",
        severity: excess > 2 ? "high" : "medium",
        message: `On Par 4s, you're averaging ${stg4.toFixed(1)} strokes to reach the green (target: 2)`,
        stat: stg4,
      });
    }
  }
  const stg3 = val("avg_strokes_to_green_par3");
  if (stg3 !== null && stg3 !== undefined) {
    const excess = stg3 - 1;
    if (excess > 0.5) {
      insights.push({
        area: "tee_shots_par3",
        severity: excess > 1 ? "high" : "medium",
        message: `On Par 3s, you're averaging ${stg3.toFixed(1)} strokes to reach the green (target: 1)`,
        stat: stg3,
      });
    }
  }
  const tpr = val("three_putt_rate");
  if (tpr !== null && tpr !== undefined && tpr > 10) {
    insights.push({
      area: "putting",
      severity: tpr > 20 ? "high" : "medium",
      message: `3-putt rate is ${tpr.toFixed(1)}% (${get(adv, "total_holes_with_putts", 0)} holes tracked)`,
      stat: tpr,
    });
  }
  const avgPutts = val("avg_putts_overall");
  if (avgPutts !== null && avgPutts !== undefined && avgPutts > 2.1) {
    insights.push({
      area: "putting_avg",
      severity: "medium",
      message: `Averaging ${avgPutts.toFixed(2)} putts per hole (tour avg: ~1.8)`,
      stat: avgPutts,
    });
  }
  const gir = val("gir_overall");
  if (gir !== null && gir !== undefined && gir < 30) {
    insights.push({
      area: "gir",
      severity: gir < 20 ? "high" : "medium",
      message: `GIR is ${gir.toFixed(1)}% (amateur target: 30-40%)`,
      stat: gir,
    });
  }
  const order: Record<string, number> = { high: 0, medium: 1, low: 2 };
  return sortBy(insights, (x) => order[x.severity] ?? 2);
}

function calcPercentage(values: number[]): number | null {
  return values.length ? roundTo(mean(values) * 100, 1) : null;
}

function calcAverage(values: number[]): number | null {
  return values.length ? roundTo(mean(values), 2) : null;
}
