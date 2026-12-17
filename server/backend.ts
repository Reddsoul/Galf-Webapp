/** Domain logic: courses, rounds, handicap, stats, clubs, training. */
import type { DB } from "./db.js";
import { asText, get, localStamp, mean, normalizeTeeColor, nth, roundTo, sortBy, truthy } from "./num.js";
import { generateScorecardData } from "./scorecard.js";
import { advancedStats, clubAnalytics, strokeLeaks, summaryStats } from "./stats.js";
import type {
  ClubDict,
  CourseDict,
  DifferentialRow,
  HandicapProgress,
  HandicapResult,
  JsonObj,
  RoundDict,
  TeeBoxDict,
  TrainingDict,
} from "./types.js";
import { courseHandicap, handicap } from "./whs.js";

const STATS_CACHE_VERSION = 5;

// Defaults for the settings bag; unknown keys sent by the client are ignored.
const DEFAULT_SETTINGS: Record<string, unknown> = {
  theme: "green", // "green" | "burgundy"
  ocr_enabled: true, // show Scan Card + allow /api/courses/scan
  sim_in_handicap: false, // opt in: serious sim rounds feed the handicap index
  // Scan LLM — no defaults. Written only by /api/ocr/test after a successful
  // connection test (see routes.ts); not settable via PUT /api/prefs.
  ocr_llm_url: "",
  ocr_llm_model: "",
  ocr_llm_api_key: "", // never sent to the client
  ocr_llm_verified: false,
  show_hole_hcp: true, // HCP (stroke index) row on scorecards
  home_club: "", // club string shared by the user's home courses
};
export const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS);

/** Error the HTTP layer turns into a 400. */
export class ClientError extends Error {}

export { get, truthy };

// ---------------------------------------------------------------------------
// JSON value helpers
// ---------------------------------------------------------------------------

function isDict(v: unknown): v is JsonObj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Value for a SQLite bind: booleans as 0/1, integers as INTEGER, rejects objects. */
export function b(v: unknown): string | number | bigint | null {
  if (v === null || v === undefined) return null;
  if (v === true) return 1n;
  if (v === false) return 0n;
  if (typeof v === "number") return Number.isInteger(v) && Number.isSafeInteger(v) ? BigInt(v) : v;
  if (typeof v === "string") return v;
  throw new ClientError(`Unsupported value: ${asText(v)}`);
}

function parseCol(v: unknown): any {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return v;
  return JSON.parse(v);
}

/** Text for a JSON column; undefined becomes SQL NULL. */
function jsonCol(v: unknown): string | null {
  return v === undefined ? null : JSON.stringify(v);
}

function boolCol(v: unknown): boolean | null {
  return v === null || v === undefined ? null : Boolean(v);
}

// ---------------------------------------------------------------------------
// Row -> dict
// ---------------------------------------------------------------------------

export function roundToDict(r: any): RoundDict {
  return {
    id: r.id,
    course_name: r.course_name,
    tee_color: r.tee_color,
    date: r.date,
    total_score: r.total_score,
    par: r.par,
    tee_rating: r.tee_rating,
    tee_slope: r.tee_slope,
    target_score: r.target_score,
    holes_played: r.holes_played,
    holes_choice: r.holes_choice,
    round_type: r.round_type,
    is_serious: boolCol(r.is_serious),
    is_sim: boolCol(r.is_sim),
    notes: r.notes,
    scores: parseCol(r.scores) || [],
    detailed_stats: parseCol(r.detailed_stats) || [],
    pars: parseCol(r.pars),
    hole_hcp: parseCol(r.hole_hcp),
    course_handicap: r.course_handicap,
  };
}

function clubToDict(c: any): ClubDict {
  const d: ClubDict = {
    name: c.name,
    distance: c.distance,
    notes: c.notes || "",
    in_bag: c.in_bag !== null && c.in_bag !== undefined ? Boolean(c.in_bag) : true,
  };
  const partials = parseCol(c.partials);
  if (truthy(partials)) d.partials = partials;
  return d;
}

function trainingToDict(s: any): TrainingDict {
  return {
    id: s.id,
    date: s.date,
    drills: parseCol(s.drills) || [],
    notes: s.notes || "",
    duration_minutes: s.duration_minutes,
  };
}

// ---------------------------------------------------------------------------
// GolfBackend
// ---------------------------------------------------------------------------

export class GolfBackend {
  private prefsCache: Record<string, any> | null = null;

  constructor(
    public readonly db: DB,
    public readonly userId = 1,
  ) {}

  get userPrefs(): Record<string, any> {
    if (this.prefsCache === null) this.prefsCache = this.loadUserPrefs();
    return this.prefsCache;
  }

  // --- user prefs ---

  private loadUserPrefs(): Record<string, any> {
    const row = this.db.prepare("SELECT * FROM user_prefs WHERE user_id = ?").get(this.userId) as any;
    const d: Record<string, any> = { ...DEFAULT_SETTINGS };
    d.entry_mode = "quick";
    if (row) {
      d.entry_mode = row.entry_mode || "quick";
      if (row.preferred_tee) d.preferred_tee = row.preferred_tee;
      const settings = parseCol(row.settings) || {};
      for (const [k, v] of Object.entries(settings)) {
        if (k in DEFAULT_SETTINGS) d[k] = v;
      }
    }
    return d;
  }

  saveUserPrefs(): void {
    const p = this.userPrefs;
    const settings: Record<string, unknown> = {};
    for (const k of SETTINGS_KEYS) settings[k] = get(p, k, DEFAULT_SETTINGS[k]);
    const exists = this.db.prepare("SELECT 1 FROM user_prefs WHERE user_id = ?").get(this.userId);
    const entryMode = get(p, "entry_mode", "quick");
    const preferredTee = get(p, "preferred_tee");
    if (exists) {
      this.db
        .prepare("UPDATE user_prefs SET entry_mode = ?, preferred_tee = ?, settings = ? WHERE user_id = ?")
        .run(b(entryMode), b(preferredTee), jsonCol(settings), this.userId);
    } else {
      this.db
        .prepare("INSERT INTO user_prefs (user_id, entry_mode, preferred_tee, settings) VALUES (?, ?, ?, ?)")
        .run(this.userId, b(entryMode), b(preferredTee), jsonCol(settings));
    }
  }

  // --- stats cache ---

  invalidateStatsCache(): void {
    const exists = this.db.prepare("SELECT 1 FROM stats_cache WHERE user_id = ?").get(this.userId);
    if (exists) {
      this.db.prepare("UPDATE stats_cache SET valid = 0 WHERE user_id = ?").run(this.userId);
    } else {
      this.db
        .prepare("INSERT INTO stats_cache (user_id, valid, version, data) VALUES (?, 0, 0, ?)")
        .run(this.userId, jsonCol(null));
    }
  }

  // --- courses ---

  private teeBoxesOf(courseId: number): any[] {
    return this.db.prepare("SELECT * FROM tee_boxes WHERE course_id = ?").all(courseId);
  }

  private courseToDict(c: any): CourseDict {
    const teeBoxes: TeeBoxDict[] = [];
    const yardages: Record<string, any[]> = {};
    for (const tb of this.teeBoxesOf(c.id)) {
      teeBoxes.push({ color: tb.color, rating: tb.rating, slope: tb.slope, handicap: tb.handicap });
      yardages[tb.color] = parseCol(tb.yardages) || [];
    }
    return {
      name: c.name,
      club: c.club || "",
      pars: parseCol(c.pars) || [],
      hole_hcp: parseCol(c.hole_hcp),
      tee_boxes: teeBoxes,
      yardages,
    };
  }

  getCourses(): CourseDict[] {
    const played = new Map<string | null, [string | null, number]>();
    const rows = this.db
      .prepare(
        "SELECT course_name, max(date) AS last, count(id) AS n FROM rounds WHERE user_id = ? GROUP BY course_name",
      )
      .all(this.userId) as any[];
    for (const r of rows) played.set(r.course_name, [r.last, r.n]);
    const out: CourseDict[] = [];
    for (const c of this.db.prepare("SELECT * FROM courses WHERE user_id = ?").all(this.userId) as any[]) {
      const d = this.courseToDict(c);
      const [last, n] = played.get(c.name) ?? [null, 0];
      d.last_played = last;
      d.rounds_count = n;
      out.push(d);
    }
    return out;
  }

  getCourseByName(name: unknown): CourseDict | null {
    if (name === null || name === undefined) {
      // filter_by(name=None) -> "name IS NULL"; name is NOT NULL so never matches.
      return null;
    }
    if (typeof name !== "string" && typeof name !== "number") return null;
    const c = this.db.prepare("SELECT * FROM courses WHERE user_id = ? AND name = ? LIMIT 1").get(this.userId, b(name));
    return c ? this.courseToDict(c) : null;
  }

  /**
   * Validate a per-hole handicap row. Blank -> null. Otherwise one distinct
   * int 1-18 per hole (9-hole cards often print odds or evens).
   */
  static cleanHoleHcp(raw: unknown, nHoles: number): number[] | null {
    if (!truthy(raw)) return null;
    if (!Array.isArray(raw)) throw new ClientError(`Hole handicaps must list all ${nHoles} holes`);
    const blank = (v: unknown) => v === null || v === "" || v === 0 || v === false;
    if (raw.every(blank)) return null;
    if (raw.length !== nHoles) {
      throw new ClientError(`Hole handicaps must list all ${nHoles} holes`);
    }
    const vals: number[] = [];
    raw.forEach((v, i) => {
      const missing = new ClientError(`Hole ${i + 1}: handicap missing`);
      if (typeof v === "boolean" || !(typeof v === "number" || typeof v === "string")) throw missing;
      let iv: number;
      if (typeof v === "number") {
        if (!Number.isFinite(v)) throw missing;
        iv = Math.trunc(v);
      } else {
        // whole number, optional sign and surrounding whitespace
        const m = /^\s*([+-]?\d+)\s*$/.exec(v);
        if (!m) throw missing;
        iv = parseInt((m[1] as string).replace(/_/g, ""), 10);
      }
      if (!(iv >= 1 && iv <= 18)) throw new ClientError(`Hole ${i + 1}: handicap must be 1-18`);
      vals.push(iv);
    });
    if (new Set(vals).size !== vals.length) throw new ClientError("Hole handicaps must not repeat");
    return vals;
  }

  private prepareCourseData(cd: JsonObj): void {
    const name = asText(truthy(get(cd, "name")) ? get(cd, "name") : "").trim();
    if (!name) throw new ClientError("Course name is required");
    cd.name = name;
    cd.club = asText(truthy(get(cd, "club")) ? get(cd, "club") : "").trim();
    const pars = get(cd, "pars");
    if (!Array.isArray(pars) || pars.length < 9 || !pars.every((p) => Number.isInteger(p) && p >= 3 && p <= 6)) {
      throw new ClientError("Course pars are required (9+ holes, 3-6 each)");
    }
    cd.hole_hcp = GolfBackend.cleanHoleHcp(get(cd, "hole_hcp"), pars.length);
    const parTotal = (pars as number[]).reduce((a, c) => a + c, 0);
    const yardages = truthy(get(cd, "yardages")) ? get(cd, "yardages") : {};
    if (!Array.isArray(get(cd, "tee_boxes"))) throw new ClientError("Tee boxes are required");
    for (const box of cd.tee_boxes as JsonObj[]) {
      if (!isDict(box)) throw new ClientError("Each tee box must be an object");
      // Canonical tee color ("red" -> "Red") so color lookups and round
      // matching are case-stable everywhere.
      const raw = truthy(get(box, "color")) ? get(box, "color") : "";
      box.color = normalizeTeeColor(raw);
      if (isDict(yardages) && typeof raw === "string" && raw in yardages && raw !== box.color) {
        const v = yardages[raw];
        delete yardages[raw];
        yardages[box.color] = v;
      }
      const rating = get(box, "rating");
      if (rating === null || rating === undefined) {
        box.handicap = null;
      } else if (typeof rating === "number") {
        box.handicap = roundTo(rating - parTotal, 1);
      } else {
        throw new ClientError(`Tee box ${box.color}: rating must be a number`);
      }
    }
    cd.yardages = yardages;
  }

  private addTeeBoxes(courseId: number, cd: JsonObj): void {
    const yardagesMap = get(cd, "yardages", {});
    const ins = this.db.prepare(
      "INSERT INTO tee_boxes (course_id, color, rating, slope, handicap, yardages) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const tb of get(cd, "tee_boxes", []) as JsonObj[]) {
      const rating = get(tb, "rating");
      const handicap = get(tb, "handicap");
      ins.run(
        courseId,
        b(tb.color),
        // FLOAT columns: SQLite REAL affinity stores ints as reals anyway
        rating === null || rating === undefined ? null : Number(rating),
        b(get(tb, "slope")),
        handicap === null || handicap === undefined ? null : Number(handicap),
        jsonCol(isDict(yardagesMap) ? get(yardagesMap, tb.color, []) : []),
      );
    }
  }

  private courseExists(name: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM courses WHERE user_id = ? AND name = ? LIMIT 1").get(this.userId, name);
  }

  addCourse(cd: JsonObj): void {
    this.prepareCourseData(cd);
    // Course name is the identifier used by rounds, PUT and DELETE, so a
    // second row with the same name (double-tap on Save) must be rejected.
    if (this.courseExists(cd.name)) throw new ClientError(`Course already exists: ${cd.name}`);
    this.db.transaction(() => {
      const info = this.db
        .prepare("INSERT INTO courses (user_id, club, name, pars, hole_hcp) VALUES (?, ?, ?, ?, ?)")
        .run(this.userId, cd.club, cd.name, jsonCol(cd.pars), jsonCol(cd.hole_hcp));
      this.addTeeBoxes(Number(info.lastInsertRowid), cd);
    })();
    this.invalidateStatsCache();
  }

  updateCourse(originalName: string, cd: JsonObj): void {
    this.prepareCourseData(cd);
    const c = this.db
      .prepare("SELECT * FROM courses WHERE user_id = ? AND name = ? LIMIT 1")
      .get(this.userId, originalName) as any;
    if (!c) throw new ClientError(`Course not found: ${originalName}`);
    const newName: string = cd.name;
    const oldClub: string = c.club || "";
    this.db.transaction(() => {
      if (newName !== originalName) {
        if (this.courseExists(newName)) throw new ClientError(`Course already exists: ${newName}`);
        // Rounds reference courses by name string — cascade the rename
        this.db
          .prepare("UPDATE rounds SET course_name = ? WHERE user_id = ? AND course_name = ?")
          .run(newName, this.userId, originalName);
      }
      this.db
        .prepare("UPDATE courses SET club = ?, name = ?, pars = ?, hole_hcp = ? WHERE id = ?")
        .run(cd.club, newName, jsonCol(cd.pars), jsonCol(cd.hole_hcp), c.id);
      // Replace tee boxes
      this.db.prepare("DELETE FROM tee_boxes WHERE course_id = ?").run(c.id);
      this.addTeeBoxes(c.id, cd);
    })();

    // Home club follows a rename once no course is left under the old name
    const home = this.userPrefs.home_club || "";
    if (home && oldClub === home && cd.club && cd.club !== home) {
      const left = this.db
        .prepare("SELECT 1 FROM courses WHERE user_id = ? AND club = ? LIMIT 1")
        .get(this.userId, home);
      if (!left) {
        this.userPrefs.home_club = cd.club;
        this.saveUserPrefs();
      }
    }
    this.invalidateStatsCache();
  }

  deleteCourse(name: string): void {
    // Delete every row with this name so legacy duplicates go together and
    // the DB matches what the client removes from its list.
    const rows = this.db
      .prepare("SELECT id FROM courses WHERE user_id = ? AND name = ?")
      .all(this.userId, name) as any[];
    this.db.transaction(() => {
      for (const r of rows) {
        this.db.prepare("DELETE FROM tee_boxes WHERE course_id = ?").run(r.id);
        this.db.prepare("DELETE FROM courses WHERE id = ?").run(r.id);
      }
    })();
    this.invalidateStatsCache();
  }

  // --- rounds ---

  getRounds(): RoundDict[] {
    return (this.db.prepare("SELECT * FROM rounds WHERE user_id = ? ORDER BY id").all(this.userId) as any[]).map(
      roundToDict,
    );
  }

  /**
   * Hole scores must describe the round being saved: whole numbers 1-20, only
   * on the holes the choice covers, one per hole played, summing to
   * total_score. A mismatch used to save fine and gave an absurd negative
   * differential (adjusted gross = total - excess of the hole scores).
   * An empty list is a total-only round.
   */
  private static checkScores(
    scores: unknown[],
    total: number,
    holesPlayed: number,
    h0: number,
    h1: number,
    nHoles: number,
  ): void {
    if (!scores.length) {
      if (total < holesPlayed) throw new ClientError("Invalid total_score");
      return;
    }
    if (scores.length > nHoles) throw new ClientError(`Too many scores: ${scores.length} for a ${nHoles}-hole course`);
    let count = 0;
    let sum = 0;
    scores.forEach((v, i) => {
      if (v === null || v === undefined) return;
      if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 20) {
        throw new ClientError(`Hole ${i + 1}: score must be a whole number 1-20`);
      }
      if (i < h0 || i >= h1) throw new ClientError(`Hole ${i + 1}: outside the holes played`);
      count += 1;
      sum += v;
    });
    if (count !== holesPlayed) throw new ClientError(`Scores cover ${count} holes but holes_played is ${holesPlayed}`);
    if (sum !== total) throw new ClientError(`total_score ${total} does not match the hole scores (${sum})`);
  }

  addRound(rd: JsonObj): void {
    const course = this.getCourseByName(get(rd, "course_name"));
    if (!course) throw new ClientError(`Course not found: ${asText(get(rd, "course_name"))}`);
    const teeColor = normalizeTeeColor(truthy(get(rd, "tee_color")) ? get(rd, "tee_color") : "");
    const box = course.tee_boxes.find((t) => t.color === teeColor);
    if (!box) throw new ClientError(`Tee box not found: ${asText(get(rd, "tee_color"))}`);
    // A NULL rating/slope or non-int score saves fine but 500s every
    // handicap/stats read afterwards, so reject it here.
    if (box.rating === null || !box.slope) throw new ClientError(`Tee box ${teeColor} needs a rating and slope`);
    const total = get(rd, "total_score");
    if (!Number.isInteger(total) || !(total >= 9 && total <= 400)) throw new ClientError("Invalid total_score");
    const holesChoice = get(rd, "holes_choice", "full_18");
    if (!["full_18", "front_9", "back_9"].includes(holesChoice)) {
      throw new ClientError(`Invalid holes_choice: ${asText(holesChoice)}`);
    }
    const pars = course.pars;
    // Hole range each choice covers on this course (a 9-hole course has no back 9).
    const [h0, h1] =
      holesChoice === "front_9"
        ? [0, Math.min(9, pars.length)]
        : holesChoice === "back_9"
          ? [9, Math.min(18, pars.length)]
          : [0, pars.length];
    const holesPlayed = get(rd, "holes_played", h1 - h0);
    if (!Number.isInteger(holesPlayed) || !(holesPlayed >= 1 && holesPlayed <= 18))
      throw new ClientError("Invalid holes_played");
    if (holesPlayed !== h1 - h0) {
      throw new ClientError(
        `holes_played ${holesPlayed} does not match ${holesChoice} (${h1 - h0} holes on this course)`,
      );
    }
    const scores = truthy(get(rd, "scores")) ? get(rd, "scores") : [];
    if (!Array.isArray(scores)) throw new ClientError("scores must be a list");
    GolfBackend.checkScores(scores, total, holesPlayed, h0, h1, pars.length);
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    let par: number;
    if (holesChoice === "front_9") par = sum(pars.slice(0, 9));
    else if (holesChoice === "back_9") par = sum(pars.slice(9));
    else par = sum(pars);
    if (typeof get(rd, "date") !== "string" || !rd.date.trim()) rd.date = localStamp(true);
    const nine = holesChoice === "front_9" || holesChoice === "back_9";
    // Course handicap (rating - 18-hole par) is an 18-hole quantity; halve it
    // for 9-hole targets
    let hcp = box.handicap || 0;
    if (nine) hcp /= 2;
    // Course handicap from the index as it stands before this round; drives
    // stroke dots / net score on the scorecard. Null until established.
    const index = this.calculateHandicapIndex();
    let ch: number | null = null;
    if (index !== null) ch = courseHandicap(index, box.slope, box.rating, par, nine, sum(pars));
    const isSerious = truthy(get(rd, "is_serious", false));
    const isSim = truthy(get(rd, "is_sim", false));
    const notes = get(rd, "notes", "");
    this.db
      .prepare(
        `INSERT INTO rounds (user_id, course_name, tee_color, date, total_score, par, tee_rating, tee_slope,
          target_score, holes_played, holes_choice, round_type, is_serious, is_sim, notes, scores,
          detailed_stats, pars, hole_hcp, course_handicap)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        this.userId,
        course.name,
        teeColor,
        b(rd.date),
        b(total),
        b(par),
        box.rating,
        b(box.slope),
        b(par + roundTo(hcp)),
        b(holesPlayed),
        b(holesChoice),
        b(get(rd, "round_type", "solo")),
        b(isSerious),
        b(isSim),
        b(truthy(notes) ? notes : ""),
        jsonCol(scores),
        jsonCol(get(rd, "detailed_stats", [])),
        jsonCol([...pars]),
        jsonCol(course.hole_hcp),
        b(ch),
      );
    this.invalidateStatsCache();
  }

  deleteRound(roundId: number): void {
    const info = this.db.prepare("DELETE FROM rounds WHERE user_id = ? AND id = ?").run(this.userId, roundId);
    if (info.changes) this.invalidateStatsCache();
  }

  getRoundById(roundId: number): RoundDict | null {
    const r = this.db.prepare("SELECT * FROM rounds WHERE user_id = ? AND id = ? LIMIT 1").get(this.userId, roundId);
    return r ? roundToDict(r) : null;
  }

  getFilteredRounds(roundType = "all", rounds?: RoundDict[]): RoundDict[] {
    let rs = rounds ? [...rounds] : this.getRounds();
    if (roundType === "solo") rs = rs.filter((r) => r.round_type === "solo" && !r.is_sim);
    else if (roundType === "scramble") rs = rs.filter((r) => r.round_type === "scramble");
    else if (roundType === "sim") rs = rs.filter((r) => r.is_sim);
    return sortBy(rs, (r) => r.date || "", true);
  }

  // --- handicap ---

  private courseDicts(): CourseDict[] {
    return (this.db.prepare("SELECT * FROM courses WHERE user_id = ?").all(this.userId) as any[]).map((c) =>
      this.courseToDict(c),
    );
  }

  private handicapOf(rounds: RoundDict[], courses: CourseDict[] = this.courseDicts()): HandicapResult {
    return handicap(rounds, courses, { simInHandicap: truthy(this.userPrefs.sim_in_handicap) });
  }

  calculateHandicapIndex(rounds?: RoundDict[]): number | null {
    return this.handicapOf(rounds ?? this.getRounds()).index;
  }

  /** What's missing before an index exists, for the home/stats hero. */
  handicapProgress(rounds?: RoundDict[]): HandicapProgress {
    return this.handicapOf(rounds ?? this.getRounds()).progress;
  }

  getScoreDifferentials(rounds?: RoundDict[]): DifferentialRow[] {
    return this.handicapOf(rounds ?? this.getRounds()).differentials;
  }

  // --- aggregates ---

  getBestRound(isSim = false, rounds?: RoundDict[]): RoundDict | null {
    const all = rounds ?? this.getRounds();
    let candidates = isSim
      ? all.filter((r) => r.is_sim)
      : all.filter((r) => r.is_serious && r.round_type === "solo" && !r.is_sim);
    if (!candidates.length) return null;
    // A full 18 always outranks a 9-hole round; 9-hole rounds are only
    // considered when no 18-hole round qualifies.
    const full = candidates.filter((r) => r.holes_played === 18);
    if (full.length) candidates = full;
    const scoreVsPar = (r: RoundDict) => (r.total_score as number) - (r.par as number);
    let best = nth(candidates, 0);
    for (const r of candidates.slice(1)) if (scoreVsPar(r) < scoreVsPar(best)) best = r;
    return best;
  }

  // --- clubs ---

  addClub(cd: JsonObj): boolean {
    if (typeof cd.name !== "string") throw new Error("club name must be a string");
    const existing = this.db
      .prepare("SELECT 1 FROM clubs WHERE user_id = ? AND lower(name) = ? LIMIT 1")
      .get(this.userId, cd.name.toLowerCase());
    if (existing) return false;
    this.db
      .prepare("INSERT INTO clubs (user_id, name, distance, notes, partials, in_bag) VALUES (?, ?, ?, ?, ?, 1)")
      .run(this.userId, cd.name, b(get(cd, "distance")), b(get(cd, "notes", "")), jsonCol(get(cd, "partials")));
    return true;
  }

  updateClub(originalName: string, cd: JsonObj): boolean {
    const club = this.db
      .prepare("SELECT id FROM clubs WHERE user_id = ? AND name = ? LIMIT 1")
      .get(this.userId, originalName) as any;
    if (!club) return false;
    if (!("name" in cd)) throw new Error("'name'");
    this.db
      .prepare("UPDATE clubs SET name = ?, distance = ?, notes = ?, partials = ? WHERE id = ?")
      .run(b(cd.name), b(get(cd, "distance")), b(get(cd, "notes", "")), jsonCol(get(cd, "partials")), club.id);
    if ("in_bag" in cd) this.db.prepare("UPDATE clubs SET in_bag = ? WHERE id = ?").run(b(truthy(cd.in_bag)), club.id);
    return true;
  }

  updateClubPartial(name: unknown, swing: unknown, newDist: unknown): boolean {
    const club = this.db
      .prepare("SELECT id, partials FROM clubs WHERE user_id = ? AND name = ? LIMIT 1")
      .get(this.userId, b(name)) as any;
    if (!club) return false;
    const cur = parseCol(club.partials);
    const partials: JsonObj = truthy(cur) ? { ...cur } : {};
    partials[asText(swing)] = newDist;
    this.db.prepare("UPDATE clubs SET partials = ? WHERE id = ?").run(jsonCol(partials), club.id);
    return true;
  }

  deleteClub(name: string): void {
    const club = this.db
      .prepare("SELECT id FROM clubs WHERE user_id = ? AND name = ? LIMIT 1")
      .get(this.userId, name) as any;
    if (club) this.db.prepare("DELETE FROM clubs WHERE id = ?").run(club.id);
  }

  private clubRows(): any[] {
    return this.db.prepare("SELECT * FROM clubs WHERE user_id = ?").all(this.userId);
  }

  getClubsSortedByDistance(): ClubDict[] {
    return sortBy(this.clubRows().map(clubToDict), (c) => c.distance || 0, true);
  }

  // --- statistics ---

  getStatistics(rounds?: RoundDict[]): JsonObj {
    return summaryStats(rounds ?? this.getRounds(), truthy(this.userPrefs.sim_in_handicap));
  }

  /**
   * Advanced stats through the stats_cache row. Rounds and courses load lazily:
   * a cache hit touches neither.
   */
  private advancedCached(loadRounds: () => RoundDict[], loadCourses: () => CourseDict[]): JsonObj {
    const cacheRow = this.db.prepare("SELECT * FROM stats_cache WHERE user_id = ?").get(this.userId) as any;
    if (cacheRow && cacheRow.valid && cacheRow.version === STATS_CACHE_VERSION && cacheRow.data) {
      const data = typeof cacheRow.data === "string" ? JSON.parse(cacheRow.data) : cacheRow.data;
      if (truthy(data)) return data as JsonObj;
    }
    const result = advancedStats(loadRounds(), loadCourses());
    if (cacheRow) {
      this.db
        .prepare("UPDATE stats_cache SET valid = 1, version = ?, data = ? WHERE user_id = ?")
        .run(STATS_CACHE_VERSION, jsonCol(result), this.userId);
    } else {
      this.db
        .prepare("INSERT INTO stats_cache (user_id, valid, version, data) VALUES (?, 1, ?, ?)")
        .run(this.userId, STATS_CACHE_VERSION, jsonCol(result));
    }
    return result;
  }

  getAdvancedStatistics(): JsonObj {
    return this.advancedCached(
      () => this.getRounds(),
      () => this.courseDicts(),
    );
  }

  private bagClubNames(): string[] {
    return this.getClubsSortedByDistance().map((c) => c.name);
  }

  getClubAnalytics(): JsonObj {
    return clubAnalytics(this.getAdvancedStatistics(), this.bagClubNames());
  }

  getStrokeLeakAnalysis(): JsonObj[] {
    return strokeLeaks(this.getAdvancedStatistics());
  }

  // --- aggregate bundles (one request per screen, rounds loaded once) ---

  getHomeBundle(): JsonObj {
    const rounds = this.getRounds();
    const courses = this.courseDicts();
    const hc = this.handicapOf(rounds, courses);
    const adv = this.advancedCached(
      () => rounds,
      () => courses,
    );
    const best = this.getBestRound(false, rounds);
    const bestSim = this.getBestRound(true, rounds);
    return {
      stats: this.getStatistics(rounds),
      handicap_index: hc.index,
      handicap_progress: hc.progress,
      best: best ?? {},
      best_sim: bestSim ?? {},
      best_scorecard: best ? generateScorecardData(best, this.getCourseByName(best.course_name)) : null,
      best_sim_scorecard: bestSim ? generateScorecardData(bestSim, this.getCourseByName(bestSim.course_name)) : null,
      advanced: adv,
      rounds: this.getFilteredRounds("all", rounds),
      training: this.getTrainingSessions(),
      leaks: strokeLeaks(adv),
    };
  }

  getStatsBundle(): JsonObj {
    const rounds = this.getRounds();
    const courses = this.courseDicts();
    const hc = this.handicapOf(rounds, courses);
    const adv = this.advancedCached(
      () => rounds,
      () => courses,
    );
    const best = this.getBestRound(false, rounds);
    return {
      stats: this.getStatistics(rounds),
      handicap_index: hc.index,
      handicap_progress: hc.progress,
      advanced: adv,
      leaks: strokeLeaks(adv),
      differentials: hc.differentials,
      best: best ?? {},
      club_analytics: clubAnalytics(adv, this.bagClubNames()),
    };
  }

  // --- training sessions ---

  getAdaptiveDrillTemplate(): JsonObj[] {
    return adaptiveDrillTemplate(this.clubRows());
  }

  getTrainingSessions(): TrainingDict[] {
    return (
      this.db.prepare("SELECT * FROM training_sessions WHERE user_id = ? ORDER BY id DESC").all(this.userId) as any[]
    ).map(trainingToDict);
  }

  addTrainingSession(data: JsonObj): JsonObj {
    const drills = get(data, "drills", []);
    // Validate the partial updates up front: reject before writing anything
    // instead of half-saving.
    const updates: [unknown, unknown, unknown][] = [];
    for (const drill of (drills ?? []) as JsonObj[]) {
      if (get(drill, "resultType") === "wedge_matrix") {
        for (const upd of get(drill, "pendingPartialUpdates", []) as JsonObj[]) {
          for (const k of ["club", "swing", "dist"]) if (!(k in upd)) throw new Error(`'${k}'`);
          updates.push([upd.club, upd.swing, upd.dist]);
        }
      }
    }
    let id = 0;
    this.db.transaction(() => {
      const info = this.db
        .prepare(
          "INSERT INTO training_sessions (user_id, date, drills, notes, duration_minutes) VALUES (?, ?, ?, ?, ?)",
        )
        .run(
          this.userId,
          b(get(data, "date", localStamp(false))),
          jsonCol(drills),
          b(get(data, "notes", "")),
          b(get(data, "duration_minutes")),
        );
      id = Number(info.lastInsertRowid);
      for (const [club, swing, dist] of updates) this.updateClubPartial(club, swing, dist);
    })();
    const row = this.db.prepare("SELECT * FROM training_sessions WHERE id = ?").get(id);
    return { ok: true, session: trainingToDict(row) };
  }

  deleteTrainingSession(sessionId: number): boolean {
    const info = this.db
      .prepare("DELETE FROM training_sessions WHERE id = ? AND user_id = ?")
      .run(sessionId, this.userId);
    return info.changes > 0;
  }
}

// Iron names in descending order used for adaptive drill ordering
const IRON_ORDER = ["9 Iron", "8 Iron", "7 Iron", "6 Iron", "5 Iron", "4 Iron", "3 Iron", "2 Iron"];
const HYBRID_ORDER = ["5 Hybrid", "4 Hybrid", "3 Hybrid", "2 Hybrid"];
const WOOD_ORDER = ["7 Wood", "5 Wood", "3 Wood", "Driver"];

function adaptiveDrillTemplate(clubs: any[]): JsonObj[] {
  const clubNames = new Set(clubs.map((c) => c.name as string));
  const clubLower = new Set(clubs.map((c) => (c.name as string).toLowerCase()));
  const has = (n: string) => clubLower.has(n.toLowerCase());
  const categories: JsonObj[] = [];

  // RANGE WARM-UP — always first
  categories.push({
    category: "RANGE WARM-UP",
    clubs: [],
    instructions:
      "One-Handed Swing Drill — Use a PW or 9-iron. Take your normal address. " +
      "For the left-arm drill, remove your right hand and make full-speed swings, feeling the left arm guide the club through impact and naturally release. " +
      "For the right-arm drill, remove your left hand and feel the right hand supply power and control the wrist hinge through the hitting zone. " +
      "The single-arm constraint eliminates compensations and grooves a natural swing path. " +
      "Combine both feelings in the two-handed swings. " +
      "Recommended by Harvey Penick and widely used in modern practice curricula.",
    drills: [
      {
        name: "10 swings — left arm only",
        resultType: "check",
        desc: "Full-speed swings with left arm only. Feel the swing path and natural release through the ball.",
      },
      {
        name: "10 swings — right arm only",
        resultType: "check",
        desc: "Full-speed swings with right arm only. Feel the power source and wrist hinge.",
      },
      {
        name: "10 swings — both arms",
        resultType: "check",
        desc: "Full swings combining the feelings from each arm. Build rhythm before hitting your first shot.",
      },
    ],
  });

  // PUTTING — always included
  categories.push({
    category: "PUTTING",
    clubs: [],
    drills: [
      {
        name: "20 in a row from 3'",
        resultType: "streak",
        resultLabel: "Best streak",
        desc: "Set up 3 feet from the hole. Make 20 consecutive putts — keep going past 20. Start over on any miss.",
      },
      {
        name: "8/10 from 6'",
        resultType: "count",
        target: 10,
        resultLabel: "Made",
        desc: "Place 10 balls around the hole at 6 feet. Make at least 8 to pass.",
      },
      {
        name: "10 in a row from 20 ft",
        resultType: "streak",
        resultLabel: "Best streak",
        desc: "From 20 feet, make 10 consecutive putts within a 3-foot circle. Start over on any miss.",
      },
      {
        name: "10 in a row from 30 ft",
        resultType: "streak",
        resultLabel: "Best streak",
        desc: "From 30 feet, make 10 consecutive putts within a 3-foot circle. Lag putting focus. Start over on any miss.",
      },
      {
        name: "8/10 from 50 ft",
        resultType: "count",
        target: 10,
        resultLabel: "Made",
        desc: "From 50 feet, get 8 of 10 putts to stop within a 3-foot circle of the hole.",
      },
      {
        name: "3 Strikes and You're Out",
        resultType: "count",
        resultLabel: "Total makes",
        desc: "Putt from different spots around the hole. Three misses ends the game. Track total makes before striking out.",
      },
      {
        name: "20 Tee Game",
        resultType: "count",
        target: 20,
        resultLabel: "Made",
        desc: "Place 20 tees at various distances and positions around the hole. Make as many as possible.",
      },
    ],
  });

  // CHIPPING — only if user has GW or LW
  const chippingClubs = ["GW", "SW", "LW"].filter(has);
  if (chippingClubs.length) {
    categories.push({
      category: "CHIPPING",
      clubs: chippingClubs,
      instructions:
        "Chip to a target circle around the hole. Each drill is 10 balls — " +
        "count how many land the 1st bounce inside the circle. " +
        "Use your standard chip setup: ball back, weight forward, quiet hands.",
      drills: [
        { name: "10 yd — 1st bounce in circle", resultType: "count", target: 10, resultLabel: "Made" },
        { name: "15 yd — 1st bounce in circle", resultType: "count", target: 10, resultLabel: "Made" },
        { name: "25 yd — 1st bounce in circle", resultType: "count", target: 10, resultLabel: "Made" },
      ],
    });
  }

  // WEDGE MATRIX — calibrate partial distances for all wedges
  const wedgeClubs = clubs.filter(
    (c) => ["LW", "SW", "GW", "PW"].includes(c.name) || (c.name as string).toLowerCase().includes("wedge"),
  );
  if (wedgeClubs.length) {
    categories.push({
      category: "WEDGE MATRIX",
      clubs: wedgeClubs.map((c) => c.name),
      wedge_clubs: wedgeClubs.map((c) => {
        const p = parseCol(c.partials);
        return { name: c.name, partials: truthy(p) ? p : {}, full: c.distance };
      }),
      drills: [],
      resultType: "wedge_matrix",
      instructions:
        "Hit 10 balls per swing length per club. Count how many carry within ±5 yards " +
        "of your stored distance for that swing (shown below each button). " +
        "If you consistently score higher than stored, save the new distance — it becomes your updated baseline.",
    });
  }

  // IRONS + HYBRIDS — 9i first (short to long), distance-control benchmark
  const dist = new Map<string, unknown>();
  for (const c of clubs) dist.set(c.name, c.distance);
  const ironDrills: JsonObj[] = [];
  for (const iron of [...IRON_ORDER, ...HYBRID_ORDER]) {
    if (clubNames.has(iron)) {
      ironDrills.push({
        name: iron,
        clubName: iron,
        distance: dist.get(iron) ?? null,
        resultType: "count",
        target: 10,
        resultLabel: "In range",
      });
    }
  }
  if (ironDrills.length) {
    categories.push({
      category: "IRONS",
      clubs: ironDrills.map((d) => d.name),
      drills: ironDrills,
      instructions:
        "Iron Distance Control — For each iron, hit 10 balls at your stored carry distance. " +
        "Count how many land within 10 yards of target (±10 yd circle, ~6% of a 150 yd shot — " +
        "the PGA Tour average dispersion benchmark for mid-irons). " +
        "This tests repeatability, not peak distance. " +
        "If you're consistently outside 10 yards, your stored distance may need updating.",
    });
  }

  // WOODS — Driver + fairway woods, one drill each
  const woodDrills: JsonObj[] = [];
  for (const wood of WOOD_ORDER) {
    if (clubNames.has(wood)) {
      woodDrills.push({
        name: wood,
        clubName: wood,
        distance: dist.get(wood) ?? null,
        resultType: "count",
        target: 25,
        resultLabel: "Fairways",
      });
    }
  }
  if (woodDrills.length) {
    categories.push({
      category: "WOODS",
      clubs: woodDrills.map((d) => d.clubName),
      drills: woodDrills,
      instructions:
        "Fairway Finder — Hit 25 balls per club. Count how many land in your target corridor (fairway or equivalent). " +
        "Focus on a consistent pre-shot routine: same alignment, same trigger, same tempo. " +
        "Do not chase distance — repeatable contact and direction is the goal.",
    });
  }

  return categories;
}
