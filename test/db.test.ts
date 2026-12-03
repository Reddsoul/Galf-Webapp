/**
 * Schema and migrations, on private temp copies only (never the live DB).
 * The DDL snapshot is the compatibility contract with existing galf.db files:
 * changing it is a schema change and must be additive.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type DB, normalizeExistingTeeColors, openDatabase, runMigrations } from "../server/db.js";
import { ROOT } from "./helpers/server.js";

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "galf-db-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const quiet = () => vi.spyOn(process.stderr, "write").mockImplementation(() => true);

const userVersion = (db: DB) => db.pragma("user_version", { simple: true });
const schema = (db: DB) =>
  db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
const count = (db: DB, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

/** A pre-migration (user_version 0) database: no in_bag/settings/hole_hcp/pars/course_handicap columns. */
function legacyFile(dir: string): string {
  const file = path.join(dir, "galf.db");
  const db = new Database(file);
  db.exec(`
    CREATE TABLE users (id INTEGER NOT NULL, email VARCHAR(255) NOT NULL, password_hash VARCHAR(255) NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id));
    CREATE TABLE courses (id INTEGER NOT NULL, user_id INTEGER NOT NULL, club VARCHAR(255), name VARCHAR(255) NOT NULL, pars JSON, PRIMARY KEY (id));
    CREATE TABLE tee_boxes (id INTEGER NOT NULL, course_id INTEGER NOT NULL, color VARCHAR(50) NOT NULL, rating FLOAT, slope INTEGER, handicap FLOAT, yardages JSON, PRIMARY KEY (id));
    CREATE TABLE rounds (id INTEGER NOT NULL, user_id INTEGER NOT NULL, course_name VARCHAR(255), tee_color VARCHAR(50), date VARCHAR(50), total_score INTEGER, par INTEGER, tee_rating FLOAT, tee_slope INTEGER, target_score INTEGER, holes_played INTEGER, holes_choice VARCHAR(50), round_type VARCHAR(50), is_serious BOOLEAN, is_sim BOOLEAN, notes TEXT, scores JSON, detailed_stats JSON, PRIMARY KEY (id));
    CREATE TABLE clubs (id INTEGER NOT NULL, user_id INTEGER NOT NULL, name VARCHAR(100) NOT NULL, distance INTEGER, notes TEXT, partials JSON, PRIMARY KEY (id));
    CREATE TABLE user_prefs (user_id INTEGER NOT NULL, entry_mode VARCHAR(50), preferred_tee VARCHAR(50), PRIMARY KEY (user_id));
    INSERT INTO courses (id, user_id, name, pars) VALUES (1, 1, 'Dup Links', '[4,4,4]'), (2, 1, 'Dup Links', '[4,4,4]'), (3, 1, 'Solo GC', '[3]');
    INSERT INTO tee_boxes (id, course_id, color, rating, slope) VALUES
      (1, 1, 'blue', 70.0, 120), (2, 2, 'blue', 71.0, 121), (3, 2, 'dark red', 69.0, 118), (4, 3, 'white', 68.0, 110);
    INSERT INTO rounds (id, user_id, course_name, tee_color, date, total_score) VALUES (1, 1, 'Dup Links', 'blue', '2024-05-01', 90);
    INSERT INTO clubs (id, user_id, name, distance) VALUES (1, 1, '7 Iron', 150);
  `);
  db.close();
  return file;
}

describe("fresh database", () => {
  it("creates the full schema at the current version, byte-for-byte stable", () => {
    quiet();
    const db = openDatabase(tmp());
    try {
      expect(userVersion(db)).toBe(2);
      expect(db.pragma("foreign_keys", { simple: true })).toBe(0);
      expect(schema(db)).toMatchSnapshot();
    } finally {
      db.close();
    }
  });

  it("reopening and re-running migrations changes nothing", () => {
    quiet();
    const dir = tmp();
    const first = openDatabase(dir);
    const before = schema(first);
    first.close();
    const again = openDatabase(dir);
    try {
      expect(schema(again)).toEqual(before);
      expect(runMigrations(again)).toBe(2);
      expect(userVersion(again)).toBe(2);
    } finally {
      again.close();
    }
  });
});

describe("legacy (version 0) database", () => {
  it("upgrades additively: columns added, colours normalised, duplicate courses merged", () => {
    quiet();
    const dir = tmp();
    legacyFile(dir);
    const db = openDatabase(dir);
    try {
      expect(userVersion(db)).toBe(2);
      const cols = (t: string) =>
        (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
      expect(cols("clubs")).toContain("in_bag");
      expect(cols("user_prefs")).toContain("settings");
      expect(cols("courses")).toContain("hole_hcp");
      for (const c of ["pars", "hole_hcp", "course_handicap"]) expect(cols("rounds")).toContain(c);

      // existing data survives; new in_bag defaults to 1
      expect(db.prepare("SELECT name, distance, in_bag FROM clubs").all()).toEqual([
        { name: "7 Iron", distance: 150, in_bag: 1 },
      ]);
      expect(db.prepare("SELECT tee_color, total_score FROM rounds").all()).toEqual([
        { tee_color: "Blue", total_score: 90 },
      ]);

      // duplicates merged into the lowest id; the kept course gains the tee it lacked
      expect(db.prepare("SELECT id, name FROM courses ORDER BY id").all()).toEqual([
        { id: 1, name: "Dup Links" },
        { id: 3, name: "Solo GC" },
      ]);
      expect(db.prepare("SELECT course_id, color, rating FROM tee_boxes ORDER BY id").all()).toEqual([
        { course_id: 1, color: "Blue", rating: 70 }, // kept course's own tee wins over the duplicate's
        { course_id: 1, color: "Dark Red", rating: 69 }, // moved from the duplicate
        { course_id: 3, color: "White", rating: 68 },
      ]);
      // the unique index now forbids the duplicates coming back
      expect(() => db.prepare("INSERT INTO courses (user_id, name) VALUES (1, 'Solo GC')").run()).toThrow(/UNIQUE/);
    } finally {
      db.close();
    }
  });

  it("keeps pristine backups before touching existing data", () => {
    quiet();
    const dir = tmp();
    const file = legacyFile(dir);
    const original = fs.readFileSync(file);
    openDatabase(dir).close();
    expect(fs.readFileSync(`${file}.bak-pre-ts`).equals(original)).toBe(true);
    // .bak-v0 is taken after missing tables are created but before any column migration
    const v0 = new Database(`${file}.bak-v0`, { readonly: true });
    expect((v0.prepare("PRAGMA table_info(clubs)").all() as { name: string }[]).map((c) => c.name)).not.toContain(
      "in_bag",
    );
    expect(v0.prepare("SELECT total_score FROM rounds").all()).toEqual([{ total_score: 90 }]);
    expect(v0.pragma("user_version", { simple: true })).toBe(0);
    v0.close();
    // a second open must not overwrite the pristine copy
    openDatabase(dir).close();
    expect(fs.readFileSync(`${file}.bak-pre-ts`).equals(original)).toBe(true);
  });
});

describe("normalizeExistingTeeColors", () => {
  it("canonicalises tee colours in tee_boxes and rounds and reports the count", () => {
    quiet();
    const db = openDatabase(tmp());
    try {
      db.exec(`
        INSERT INTO courses (id, user_id, name) VALUES (1, 1, 'C');
        INSERT INTO tee_boxes (course_id, color) VALUES (1, 'dark BLUE'), (1, 'Red');
        INSERT INTO rounds (user_id, tee_color) VALUES (1, 'white'), (1, NULL);
      `);
      expect(normalizeExistingTeeColors(db)).toBe(2);
      expect(db.prepare("SELECT color FROM tee_boxes ORDER BY id").all()).toEqual([
        { color: "Dark Blue" },
        { color: "Red" },
      ]);
      expect(db.prepare("SELECT tee_color FROM rounds ORDER BY id").all()).toEqual([
        { tee_color: "White" },
        { tee_color: null },
      ]);
      expect(normalizeExistingTeeColors(db)).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe("synthetic fixture", () => {
  it("opens without losing or changing rows", () => {
    quiet();
    const dir = tmp();
    const file = path.join(dir, "galf.db");
    fs.copyFileSync(path.join(ROOT, "test/fixtures/synthetic.db"), file);
    const raw = new Database(file, { readonly: true });
    const before = Object.fromEntries(
      ["courses", "tee_boxes", "rounds", "clubs", "training_sessions"].map((t) => [t, count(raw, t)]),
    );
    const rounds = raw.prepare("SELECT * FROM rounds ORDER BY id").all();
    raw.close();

    const db = openDatabase(dir);
    try {
      for (const [t, n] of Object.entries(before)) expect(count(db, t), t).toBe(n);
      expect(db.prepare("SELECT * FROM rounds ORDER BY id").all()).toEqual(rounds);
      expect(userVersion(db)).toBe(2);
    } finally {
      db.close();
    }
  });
});
