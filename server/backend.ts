/**
 * Domain logic, ported 1:1 from Backend.py (GolfBackend). Method order and
 * comments follow the Python original so the two can be read side by side.
 */
import type { DB } from "./db.js";
import {
  F,
  PyFloat,
  type PyNum,
  isPyInt,
  nv,
  pyJsonColumn,
  parseJsonPreservingFloats,
  pyMean,
  pyRound,
  pyRound0,
  pyRoundFloat,
  pyStr,
  fmtFixed,
  normalizeTeeColor,
  nowStamp,
} from "./pycompat.js";
import { adjustedGross, courseHandicap, differential } from "./whs.js";
import { generateScorecardData } from "./scorecard.js";
import type {
  ClubDict,
  CourseDict,
  Entry18,
  JsonObj,
  PairedRound,
  RoundDict,
  TeeBoxDict,
  TrainingDict,
} from "./types.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

// Club categories for analytics (category is the only field used)
export const CLUB_CATEGORIES: Record<string, string> = {
  Driver: "driver",
  "3 Wood": "wood", "5 Wood": "wood", "7 Wood": "wood",
  Hybrid: "hybrid", "2 Hybrid": "hybrid", "3 Hybrid": "hybrid",
  "4 Hybrid": "hybrid", "5 Hybrid": "hybrid",
  "2 Iron": "iron", "3 Iron": "iron", "4 Iron": "iron",
  "5 Iron": "iron", "6 Iron": "iron", "7 Iron": "iron",
  "8 Iron": "iron", "9 Iron": "iron",
  PW: "wedge", GW: "wedge", SW: "wedge", LW: "wedge",
  Putter: "putter",
};

const STATS_CACHE_VERSION = 4;

// Defaults for the settings bag; unknown keys sent by the client are ignored.
export const DEFAULT_SETTINGS: Record<string, unknown> = {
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

/** Error the HTTP layer turns into a 400 (Python ValueError/KeyError/TypeError). */
export class ClientError extends Error {}

// ---------------------------------------------------------------------------
// Python semantics helpers
// ---------------------------------------------------------------------------

/** Python truthiness of a JSON value. */
export function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === "") return false;
  if (typeof v === "number") return v !== 0;
  if (v instanceof PyFloat) return v.v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v as object).length > 0;
  return true;
}

/** dict.get(key, default) — the default applies only when the key is absent. */
export function get(o: JsonObj, key: string, def: unknown = null): any {
  return Object.prototype.hasOwnProperty.call(o, key) ? o[key] : def;
}

function isDict(v: unknown): v is JsonObj {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof PyFloat);
}

function pyTypeName(v: unknown): string {
  if (v === null || v === undefined) return "NoneType";
  if (typeof v === "boolean") return "bool";
  if (typeof v === "string") return "str";
  if (v instanceof PyFloat) return "float";
  if (typeof v === "number") return Number.isInteger(v) ? "int" : "float";
  if (Array.isArray(v)) return "list";
  return "dict";
}

/** Value for a SQLite bind, matching pysqlite's int/float/bool handling. */
export function b(v: unknown): string | number | bigint | null {
  if (v === null || v === undefined) return null;
  if (v === true) return 1n;
  if (v === false) return 0n;
  if (v instanceof PyFloat) return v.v;
  if (typeof v === "number") return Number.isInteger(v) && Number.isSafeInteger(v) ? BigInt(v) : v;
  if (typeof v === "string") return v;
  throw new Error(`Error binding parameter - probably unsupported type: ${pyTypeName(v)}`);
}

function parseCol(v: unknown): any {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return v;
  return JSON.parse(v);
}

function boolCol(v: unknown): boolean | null {
  return v === null || v === undefined ? null : Boolean(v);
}

function sortBy<T>(arr: T[], key: (x: T) => string | number, reverse = false): T[] {
  // Python's sort is stable, and stays stable with reverse=True.
  return arr
    .map((x, i) => [x, i] as const)
    .sort((a, c) => {
      const ka = key(a[0]);
      const kc = key(c[0]);
      if (ka < kc) return reverse ? 1 : -1;
      if (ka > kc) return reverse ? -1 : 1;
      return a[1] - c[1];
    })
    .map(([x]) => x);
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
    tee_rating: F(r.tee_rating),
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

export function trainingToDict(s: any): TrainingDict {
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
        .run(b(entryMode), b(preferredTee), pyJsonColumn(settings), this.userId);
    } else {
      this.db
        .prepare("INSERT INTO user_prefs (user_id, entry_mode, preferred_tee, settings) VALUES (?, ?, ?, ?)")
        .run(this.userId, b(entryMode), b(preferredTee), pyJsonColumn(settings));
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
        .run(this.userId, pyJsonColumn(null));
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
      teeBoxes.push({ color: tb.color, rating: F(tb.rating), slope: tb.slope, handicap: F(tb.handicap) });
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
    const c = this.db
      .prepare("SELECT * FROM courses WHERE user_id = ? AND name = ? LIMIT 1")
      .get(this.userId, b(name));
    return c ? this.courseToDict(c) : null;
  }

  /**
   * Validate a per-hole handicap row. Blank -> null. Otherwise one distinct
   * int 1-18 per hole (9-hole cards often print odds or evens).
   */
  static cleanHoleHcp(raw: unknown, nHoles: number): number[] | null {
    if (!truthy(raw)) return null;
    let items: unknown[];
    if (Array.isArray(raw)) items = raw;
    else if (typeof raw === "string") items = [...raw];
    else if (isDict(raw)) items = Object.keys(raw);
    else throw new ClientError(`'${pyTypeName(raw)}' object is not iterable`);
    const blank = (v: unknown) => v === null || v === "" || v === 0 || v === false;
    if (items.every(blank)) return null;
    if (!Array.isArray(raw) || raw.length !== nHoles) {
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
        // int(str): optional sign, digits (underscores between digits), surrounding whitespace
        const m = /^\s*([+-]?\d+(?:_\d+)*)\s*$/.exec(v);
        if (!m) throw missing;
        iv = parseInt(m[1].replace(/_/g, ""), 10);
      }
      if (!(iv >= 1 && iv <= 18)) throw new ClientError(`Hole ${i + 1}: handicap must be 1-18`);
      vals.push(iv);
    });
    if (new Set(vals).size !== vals.length) throw new ClientError("Hole handicaps must not repeat");
    return vals;
  }

  private prepareCourseData(cd: JsonObj): void {
    const name = pyStr(truthy(get(cd, "name")) ? get(cd, "name") : "").trim();
    if (!name) throw new ClientError("Course name is required");
    cd.name = name;
    cd.club = pyStr(truthy(get(cd, "club")) ? get(cd, "club") : "").trim();
    const pars = get(cd, "pars");
    if (!Array.isArray(pars) || pars.length < 9 || !pars.every((p) => isPyInt(p) && p >= 3 && p <= 6)) {
      throw new ClientError("Course pars are required (9+ holes, 3-6 each)");
    }
    cd.hole_hcp = GolfBackend.cleanHoleHcp(get(cd, "hole_hcp"), pars.length);
    const parTotal = (pars as number[]).reduce((a, c) => a + c, 0);
    const yardages = truthy(get(cd, "yardages")) ? get(cd, "yardages") : {};
    if (!Array.isArray(get(cd, "tee_boxes"))) throw new ClientError("Tee boxes are required");
    for (const box of cd.tee_boxes as JsonObj[]) {
      if (!isDict(box)) throw new Error(`'${pyTypeName(box)}' object has no attribute 'get'`);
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
      } else if (typeof rating === "number" || typeof rating === "boolean") {
        // Only ever written to a FLOAT column, so int-vs-float is moot here.
        box.handicap = pyRoundFloat(Number(rating) - parTotal, 1);
      } else {
        throw new ClientError(`unsupported operand type(s) for -: '${pyTypeName(rating)}' and 'int'`);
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
        rating === null || rating === undefined ? null : Number(nv(rating)),
        b(get(tb, "slope")),
        handicap === null || handicap === undefined ? null : Number(nv(handicap)),
        pyJsonColumn(isDict(yardagesMap) ? get(yardagesMap, tb.color, []) : []),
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
        .run(this.userId, cd.club, cd.name, pyJsonColumn(cd.pars), pyJsonColumn(cd.hole_hcp));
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
        .run(cd.club, newName, pyJsonColumn(cd.pars), pyJsonColumn(cd.hole_hcp), c.id);
      // Replace tee boxes
      this.db.prepare("DELETE FROM tee_boxes WHERE course_id = ?").run(c.id);
      this.addTeeBoxes(c.id, cd);
    })();

    // Home club follows a rename once no course is left under the old name
    const home = this.userPrefs.home_club || "";
    if (home && oldClub === home && cd.club && cd.club !== home) {
      const left = this.db.prepare("SELECT 1 FROM courses WHERE user_id = ? AND club = ? LIMIT 1").get(this.userId, home);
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
    const rows = this.db.prepare("SELECT id FROM courses WHERE user_id = ? AND name = ?").all(this.userId, name) as any[];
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

  addRound(rd: JsonObj): void {
    const course = this.getCourseByName(get(rd, "course_name"));
    if (!course) throw new ClientError(`Course not found: ${pyStr(get(rd, "course_name"))}`);
    const teeColor = normalizeTeeColor(truthy(get(rd, "tee_color")) ? get(rd, "tee_color") : "");
    const box = course.tee_boxes.find((t) => t.color === teeColor);
    if (!box) throw new ClientError(`Tee box not found: ${pyStr(get(rd, "tee_color"))}`);
    // A NULL rating/slope or non-int score saves fine but 500s every
    // handicap/stats read afterwards, so reject it here.
    if (box.rating === null || !box.slope) throw new ClientError(`Tee box ${teeColor} needs a rating and slope`);
    const total = get(rd, "total_score");
    if (!isPyInt(total) || !(total >= 9 && total <= 400)) throw new ClientError("Invalid total_score");
    const holesChoice = get(rd, "holes_choice", "full_18");
    if (!["full_18", "front_9", "back_9"].includes(holesChoice)) {
      throw new ClientError(`Invalid holes_choice: ${pyStr(holesChoice)}`);
    }
    const holesPlayed = get(rd, "holes_played", 18);
    if (!isPyInt(holesPlayed) || !(holesPlayed >= 1 && holesPlayed <= 18)) throw new ClientError("Invalid holes_played");
    const scores = truthy(get(rd, "scores")) ? get(rd, "scores") : [];
    if (!Array.isArray(scores)) throw new ClientError("scores must be a list");
    const pars = course.pars;
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    let par: number;
    if (holesChoice === "front_9") par = sum(pars.slice(0, 9));
    else if (holesChoice === "back_9") par = sum(pars.slice(9));
    else par = sum(pars);
    if (typeof get(rd, "date") !== "string" || !rd.date.trim()) rd.date = nowStamp(true);
    const nine = holesChoice === "front_9" || holesChoice === "back_9";
    // Course handicap (rating - 18-hole par) is an 18-hole quantity; halve it
    // for 9-hole targets
    let hcp: PyNum = box.handicap && box.handicap.v !== 0 ? box.handicap : 0;
    if (nine) hcp = F(nv(hcp) / 2);
    // Course handicap from the index as it stands before this round; drives
    // stroke dots / net score on the scorecard. Null until established.
    const index = this.calculateHandicapIndex();
    let ch: number | null = null;
    if (index !== null) ch = courseHandicap(nv(index), box.slope, box.rating, par, nine, sum(pars));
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
        box.rating.v,
        b(box.slope),
        b(par + pyRound0(hcp)),
        b(holesPlayed),
        b(holesChoice),
        b(get(rd, "round_type", "solo")),
        b(isSerious),
        b(isSim),
        b(truthy(notes) ? notes : ""),
        pyJsonColumn(scores),
        pyJsonColumn(get(rd, "detailed_stats", [])),
        pyJsonColumn([...pars]),
        pyJsonColumn(course.hole_hcp),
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

  private countsTowardHandicap(r: RoundDict): boolean {
    return r.round_type === "solo" && !!r.is_serious && (truthy(this.userPrefs.sim_in_handicap) || !r.is_sim);
  }

  /** Pair front_9 + back_9 from same course+tee into virtual 18-hole entries. */
  private pairNineHoles(rounds9: RoundDict[]): PairedRound[] {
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
        const f = fronts[i];
        const bk = backs[i];
        // If individual rating < 50 it's already a 9-hole rating (sum both
        // halves). If >= 50 it's the full 18-hole rating stored per half.
        const r = f.tee_rating!.v;
        const combined = r < 50 ? r + bk.tee_rating!.v : r;
        const fd = f.date || "";
        const bd = bk.date || "";
        paired.push({
          course_name: key[0],
          tee_color: key[1],
          total_score: f.total_score! + bk.total_score!,
          tee_rating: F(combined),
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
  private eligibleRounds(all: RoundDict[]): RoundDict[] {
    return all.filter(
      (r) =>
        this.countsTowardHandicap(r) &&
        (r.holes_played === 9 || r.holes_played === 18) &&
        r.tee_rating !== null &&
        !!r.tee_slope &&
        isPyInt(r.total_score),
    );
  }

  /**
   * Eligible rounds as 18-hole entries, oldest first. 9-hole halves are paired
   * into virtual 18s BEFORE any windowing so a front-9 never loses its back-9
   * partner to the 20-round cut.
   */
  private handicapEligible18s(all: RoundDict[]): Entry18[] {
    const eligible = this.eligibleRounds(all);
    const r18 = eligible.filter((r) => r.holes_played === 18);
    const r9 = eligible.filter((r) => r.holes_played === 9);
    const all18: Entry18[] = [...r18, ...this.pairNineHoles(r9)];
    return sortBy(all18, (r) => r.date || "");
  }

  private courseMap(): Map<string, CourseDict> {
    return new Map(this.getCourses().map((c) => [c.name, c]));
  }

  /**
   * Walk eligible 18s oldest first. Each round's adjusted gross score uses the
   * index as it stood before that round (par + 5 cap until one exists).
   */
  private differentialSeries(all: RoundDict[]): { entry: Entry18; ags: number; diff: number }[] {
    const courses = this.courseMap();
    const series: { entry: Entry18; ags: number; diff: number }[] = [];
    const diffs: number[] = [];
    const courseOf = (n: string | null) => (n === null ? undefined : courses.get(n));
    for (const r of this.handicapEligible18s(all)) {
      const recent = diffs.slice(-20);
      const index = recent.length >= 3 ? this.applyHandicapTable([...recent].sort((a, c) => a - c)) : null;
      let ags: number;
      if ("_paired" in r) {
        ags = [r._front, r._back].reduce((s, h) => s + adjustedGross(h, index, courseOf(h.course_name))!, 0);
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

  calculateHandicapIndex(rounds?: RoundDict[]): PyFloat | null {
    const all = rounds ?? this.getRounds();
    // WHS: last 20 differentials (a paired 9+9 counts as one)
    const diffs = this.differentialSeries(all)
      .slice(-20)
      .map((x) => x.diff);
    if (diffs.length < 3) return null;
    return F(this.applyHandicapTable(diffs.sort((a, c) => a - c)));
  }

  /** What's missing before an index exists, for the home/stats hero. */
  handicapProgress(rounds?: RoundDict[]): JsonObj {
    const all = rounds ?? this.getRounds();
    const series = this.differentialSeries(all);
    const n = series.length;
    const nines = this.eligibleRounds(all).filter((r) => r.holes_played === 9);
    const paired = series.filter((x) => "_paired" in x.entry).length;
    const simsExcluded =
      !truthy(this.userPrefs.sim_in_handicap) &&
      all.some((r) => r.is_sim && r.is_serious && r.round_type === "solo");
    let provisional: PyFloat | null = null;
    if (n >= 1 && n <= 2) provisional = F(pyRoundFloat(Math.min(...series.map((x) => x.diff)) - 2.0, 1));
    return {
      eligible: n,
      needed: Math.max(0, 3 - n),
      unpaired_9: nines.length - 2 * paired,
      provisional,
      sims_excluded: simsExcluded,
    };
  }

  private applyHandicapTable(sorted: number[]): number {
    const n = sorted.length;
    const mean = (k: number) => nv(pyMean(sorted.slice(0, k).map((x) => F(x))));
    let idx: number;
    if (n === 3) idx = sorted[0] - 2.0;
    else if (n === 4) idx = sorted[0] - 1.0;
    else if (n === 5) idx = sorted[0];
    else if (n === 6) idx = mean(2) - 1.0;
    else if (n <= 8) idx = mean(2);
    else if (n <= 11) idx = mean(3);
    else if (n <= 14) idx = mean(4);
    else if (n <= 16) idx = mean(5);
    else if (n <= 18) idx = mean(6);
    else if (n === 19) idx = mean(7);
    else idx = mean(8);
    // WHS (2020+): no 0.96 "bonus for excellence" multiplier
    return pyRoundFloat(idx, 1);
  }

  // --- aggregates ---

  private roundSummaryCounts(rounds: RoundDict[]): Record<string, number> {
    const c: Record<string, number> = {
      total: 0, serious: 0, solo: 0, scramble: 0, sim: 0,
      holes_18: 0, holes_9: 0, all_holes: 0,
      hc_18: 0, hc_9: 0, hc_holes: 0,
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
      if (this.countsTowardHandicap(r)) {
        c.hc_holes += holes;
        if (holes === 18) c.hc_18 += 1;
        else if (holes === 9) c.hc_9 += 1;
      }
    }
    return c;
  }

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
    let best = candidates[0];
    for (const r of candidates.slice(1)) if (scoreVsPar(r) < scoreVsPar(best)) best = r;
    return best;
  }

  getScoreDifferentials(rounds?: RoundDict[]): JsonObj[] {
    const out = this.differentialSeries(rounds ?? this.getRounds()).map((x) => {
      const r = x.entry;
      const label =
        "_paired" in r
          ? `${pyStr(r.course_name)} (F9 ${r._front.total_score} + B9 ${r._back.total_score})`
          : r.course_name;
      return {
        diff: F(x.diff),
        course: label,
        score: r.total_score,
        ags: x.ags,
        holes: 18,
        date: r.date || "N/A",
      };
    });
    return sortBy(out, (x) => x.diff.v);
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
      .run(this.userId, cd.name, b(get(cd, "distance")), b(get(cd, "notes", "")), pyJsonColumn(get(cd, "partials")));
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
      .run(b(cd.name), b(get(cd, "distance")), b(get(cd, "notes", "")), pyJsonColumn(get(cd, "partials")), club.id);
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
    partials[pyStr(swing)] = newDist;
    this.db.prepare("UPDATE clubs SET partials = ? WHERE id = ?").run(pyJsonColumn(partials), club.id);
    return true;
  }

  deleteClub(name: string): void {
    const club = this.db.prepare("SELECT id FROM clubs WHERE user_id = ? AND name = ? LIMIT 1").get(this.userId, name) as any;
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
    const rs = rounds ?? this.getRounds();
    const c = this.roundSummaryCounts(rs);
    // Avg scores: include sim rounds, derive 9h datapoints from 18h rounds
    const all18: PyNum[] = [];
    const all9: PyNum[] = [];
    for (const r of rs) {
      const score = r.total_score;
      if (score === null || r.round_type !== "solo") continue;
      if (r.is_serious || r.is_sim) {
        if (r.holes_played === 18) {
          all18.push(score);
          all9.push(F(score / 2));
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
      avg_score_18: all18.length ? pyRound(pyMean(all18), 1) : null,
      avg_score_9: all9.length ? pyRound(pyMean(all9), 1) : null,
      handicap_eligible_18: c.hc_18,
      handicap_eligible_9: c.hc_9,
      total_holes_played: c.hc_holes,
      all_holes_played: c.all_holes,
    };
  }

  getAdvancedStatistics(): JsonObj {
    const cacheRow = this.db.prepare("SELECT * FROM stats_cache WHERE user_id = ?").get(this.userId) as any;
    if (cacheRow && cacheRow.valid && cacheRow.version === STATS_CACHE_VERSION && cacheRow.data) {
      const data = typeof cacheRow.data === "string" ? parseJsonPreservingFloats(cacheRow.data) : cacheRow.data;
      if (truthy(data)) return data as JsonObj;
    }

    const stats = {
      gir: { par3: [] as number[], par4: [] as number[], par5: [] as number[], overall: [] as number[] },
      putts: { par3: [] as PyNum[], par4: [] as PyNum[], par5: [] as PyNum[], overall: [] as PyNum[] },
      strokes_to_green: { par3: [] as PyNum[], par4: [] as PyNum[], par5: [] as PyNum[] },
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

    const courseByName = this.courseMap();

    for (const rd of this.getRounds()) {
      if (!truthy(rd.detailed_stats)) continue;
      const course = rd.course_name === null ? undefined : courseByName.get(rd.course_name);
      if (!course) continue;
      const isSim = rd.is_sim;
      const pars = course.pars;
      const detailed = rd.detailed_stats;
      stats.detailed_rounds += 1;

      detailed.forEach((hole: JsonObj, holeIdx: number) => {
        if (holeIdx >= pars.length) return;
        const par = pars[holeIdx];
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
    const rate = (n: number, d: number) => (d > 0 ? F(pyRoundFloat((n / d) * 100, 1)) : null);
    // Key order matters: it is the stored JSON column text.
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
      penalties_per_round: dr > 0 ? F(pyRoundFloat(stats.penalties.total / dr, 2)) : null,
    };

    if (cacheRow) {
      this.db
        .prepare("UPDATE stats_cache SET valid = 1, version = ?, data = ? WHERE user_id = ?")
        .run(STATS_CACHE_VERSION, pyJsonColumn(result), this.userId);
    } else {
      this.db
        .prepare("INSERT INTO stats_cache (user_id, valid, version, data) VALUES (?, 1, ?, ?)")
        .run(this.userId, STATS_CACHE_VERSION, pyJsonColumn(result));
    }
    return result;
  }

  getClubAnalytics(): JsonObj {
    const adv = this.getAdvancedStatistics();
    const clubUsage: Record<string, number> = get(adv, "club_usage", {}) ?? {};
    if (!truthy(clubUsage)) {
      return { ranked_clubs: [], rarely_used: [], never_used: [], category_breakdown: {}, total_shots: 0 };
    }
    const totalShots = Object.values(clubUsage).reduce((a, c) => a + nv(c), 0);
    const ranked = sortBy(Object.entries(clubUsage), ([, n]) => nv(n), true);
    const rankedClubs = ranked.map(([name, count]) => ({
      name,
      count,
      percentage: F(pyRoundFloat((nv(count) / totalShots) * 100, 1)),
    }));
    const rarelyUsed = rankedClubs.filter((c) => c.percentage.v < 3);
    const bagClubs = this.getClubsSortedByDistance().map((c) => c.name);
    const usedClubs = new Set(Object.keys(clubUsage));
    const neverUsed = bagClubs.filter((c) => !usedClubs.has(c));
    const categoryBreakdown: Record<string, number> = {};
    for (const [club, count] of Object.entries(clubUsage)) {
      const cat = CLUB_CATEGORIES[club] ?? "other";
      categoryBreakdown[cat] = (categoryBreakdown[cat] ?? 0) + nv(count);
    }
    return {
      ranked_clubs: rankedClubs,
      rarely_used: rarelyUsed,
      never_used: neverUsed,
      category_breakdown: categoryBreakdown,
      total_shots: totalShots,
    };
  }

  getStrokeLeakAnalysis(): JsonObj[] {
    const adv = this.getAdvancedStatistics();
    const insights: JsonObj[] = [];
    const val = (k: string): PyNum | null => get(adv, k);
    const stg4 = val("avg_strokes_to_green_par4");
    if (stg4 !== null && stg4 !== undefined) {
      const excess = nv(stg4) - 2;
      if (excess > 1) {
        insights.push({
          area: "approach",
          severity: excess > 2 ? "high" : "medium",
          message: `On Par 4s, you're averaging ${fmtFixed(stg4, 1)} strokes to reach the green (target: 2)`,
          stat: stg4,
        });
      }
    }
    const stg3 = val("avg_strokes_to_green_par3");
    if (stg3 !== null && stg3 !== undefined) {
      const excess = nv(stg3) - 1;
      if (excess > 0.5) {
        insights.push({
          area: "tee_shots_par3",
          severity: excess > 1 ? "high" : "medium",
          message: `On Par 3s, you're averaging ${fmtFixed(stg3, 1)} strokes to reach the green (target: 1)`,
          stat: stg3,
        });
      }
    }
    const tpr = val("three_putt_rate");
    if (tpr !== null && tpr !== undefined && nv(tpr) > 10) {
      insights.push({
        area: "putting",
        severity: nv(tpr) > 20 ? "high" : "medium",
        message: `3-putt rate is ${fmtFixed(tpr, 1)}% (${pyStr(get(adv, "total_holes_with_putts", 0))} holes tracked)`,
        stat: tpr,
      });
    }
    const avgPutts = val("avg_putts_overall");
    if (avgPutts !== null && avgPutts !== undefined && nv(avgPutts) > 2.1) {
      insights.push({
        area: "putting_avg",
        severity: "medium",
        message: `Averaging ${fmtFixed(avgPutts, 2)} putts per hole (tour avg: ~1.8)`,
        stat: avgPutts,
      });
    }
    const gir = val("gir_overall");
    if (gir !== null && gir !== undefined && nv(gir) < 30) {
      insights.push({
        area: "gir",
        severity: nv(gir) < 20 ? "high" : "medium",
        message: `GIR is ${fmtFixed(gir, 1)}% (amateur target: 30-40%)`,
        stat: gir,
      });
    }
    const order: Record<string, number> = { high: 0, medium: 1, low: 2 };
    return sortBy(insights, (x) => order[x.severity] ?? 2);
  }

  // --- aggregate bundles (one request per screen, rounds loaded once) ---

  getHomeBundle(): JsonObj {
    const rounds = this.getRounds();
    const best = this.getBestRound(false, rounds);
    const bestSim = this.getBestRound(true, rounds);
    return {
      stats: this.getStatistics(rounds),
      handicap_index: this.calculateHandicapIndex(rounds),
      handicap_progress: this.handicapProgress(rounds),
      best: best ?? {},
      best_sim: bestSim ?? {},
      best_scorecard: best ? generateScorecardData(this, best) : null,
      best_sim_scorecard: bestSim ? generateScorecardData(this, bestSim) : null,
      advanced: this.getAdvancedStatistics(),
      rounds: this.getFilteredRounds("all", rounds),
      training: this.getTrainingSessions(),
      leaks: this.getStrokeLeakAnalysis(),
    };
  }

  getStatsBundle(): JsonObj {
    const rounds = this.getRounds();
    const best = this.getBestRound(false, rounds);
    return {
      stats: this.getStatistics(rounds),
      handicap_index: this.calculateHandicapIndex(rounds),
      handicap_progress: this.handicapProgress(rounds),
      advanced: this.getAdvancedStatistics(),
      leaks: this.getStrokeLeakAnalysis(),
      differentials: this.getScoreDifferentials(rounds),
      best: best ?? {},
      club_analytics: this.getClubAnalytics(),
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
    // Validate the partial updates up front: Python raised (500) part-way
    // through; reject before writing anything instead of half-saving.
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
        .prepare("INSERT INTO training_sessions (user_id, date, drills, notes, duration_minutes) VALUES (?, ?, ?, ?, ?)")
        .run(
          this.userId,
          b(get(data, "date", nowStamp(false))),
          pyJsonColumn(drills),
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

function calcPercentage(values: number[]): PyFloat | null {
  if (!values.length) return null;
  return F(pyRoundFloat((values.reduce((a, c) => a + c, 0) / values.length) * 100, 1));
}

function calcAverage(values: PyNum[]): PyNum | null {
  if (!values.length) return null;
  return pyRound(pyMean(values), 2);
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
      { name: "10 swings — left arm only", resultType: "check",
        desc: "Full-speed swings with left arm only. Feel the swing path and natural release through the ball." },
      { name: "10 swings — right arm only", resultType: "check",
        desc: "Full-speed swings with right arm only. Feel the power source and wrist hinge." },
      { name: "10 swings — both arms", resultType: "check",
        desc: "Full swings combining the feelings from each arm. Build rhythm before hitting your first shot." },
    ],
  });

  // PUTTING — always included
  categories.push({
    category: "PUTTING",
    clubs: [],
    drills: [
      { name: "20 in a row from 3'", resultType: "streak", resultLabel: "Best streak",
        desc: "Set up 3 feet from the hole. Make 20 consecutive putts — keep going past 20. Start over on any miss." },
      { name: "8/10 from 6'", resultType: "count", target: 10, resultLabel: "Made",
        desc: "Place 10 balls around the hole at 6 feet. Make at least 8 to pass." },
      { name: "10 in a row from 20 ft", resultType: "streak", resultLabel: "Best streak",
        desc: "From 20 feet, make 10 consecutive putts within a 3-foot circle. Start over on any miss." },
      { name: "10 in a row from 30 ft", resultType: "streak", resultLabel: "Best streak",
        desc: "From 30 feet, make 10 consecutive putts within a 3-foot circle. Lag putting focus. Start over on any miss." },
      { name: "8/10 from 50 ft", resultType: "count", target: 10, resultLabel: "Made",
        desc: "From 50 feet, get 8 of 10 putts to stop within a 3-foot circle of the hole." },
      { name: "3 Strikes and You're Out", resultType: "count", resultLabel: "Total makes",
        desc: "Putt from different spots around the hole. Three misses ends the game. Track total makes before striking out." },
      { name: "20 Tee Game", resultType: "count", target: 20, resultLabel: "Made",
        desc: "Place 20 tees at various distances and positions around the hole. Make as many as possible." },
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
