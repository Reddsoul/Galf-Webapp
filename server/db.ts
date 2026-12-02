/**
 * SQLite access. Same file, same schema as the Python/SQLAlchemy version:
 * tables are created with the DDL SQLAlchemy's create_all emitted, and the
 * PRAGMA user_version migration ladder is ported step for step.
 */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { normalizeTeeColor } from "./pycompat.js";

export type DB = Database.Database;

// DDL exactly as SQLAlchemy create_all writes it (sqlite_master keeps the
// text verbatim, so it stays byte-identical to a Python-created file).
// Order = SQLAlchemy's dependency order.
/** SQLAlchemy's CREATE TABLE layout: "\n\t" before each item, ", " after. */
function ddl(name: string, items: string[]): string {
  return `CREATE TABLE ${name} (\n\t${items.join(", \n\t")}\n)`;
}

const TABLES: [string, string, string[]][] = [
  [
    "users",
    ddl("users", [
      "id INTEGER NOT NULL",
      "email VARCHAR(255) NOT NULL",
      "password_hash VARCHAR(255) NOT NULL",
      "created_at DATETIME DEFAULT CURRENT_TIMESTAMP",
      "PRIMARY KEY (id)",
    ]),
    [],
  ],
  [
    "courses",
    ddl("courses", [
      "id INTEGER NOT NULL",
      "user_id INTEGER NOT NULL",
      "club VARCHAR(255)",
      "name VARCHAR(255) NOT NULL",
      "pars JSON",
      "hole_hcp JSON",
      "PRIMARY KEY (id)",
      "FOREIGN KEY(user_id) REFERENCES users (id)",
    ]),
    ["CREATE INDEX ix_courses_user_id ON courses (user_id)"],
  ],
  [
    "rounds",
    ddl("rounds", [
      "id INTEGER NOT NULL",
      "user_id INTEGER NOT NULL",
      "course_name VARCHAR(255)",
      "tee_color VARCHAR(50)",
      "date VARCHAR(50)",
      "total_score INTEGER",
      "par INTEGER",
      "tee_rating FLOAT",
      "tee_slope INTEGER",
      "target_score INTEGER",
      "holes_played INTEGER",
      "holes_choice VARCHAR(50)",
      "round_type VARCHAR(50)",
      "is_serious BOOLEAN",
      "is_sim BOOLEAN",
      "notes TEXT",
      "scores JSON",
      "detailed_stats JSON",
      "pars JSON",
      "hole_hcp JSON",
      "course_handicap INTEGER",
      "PRIMARY KEY (id)",
      "FOREIGN KEY(user_id) REFERENCES users (id)",
    ]),
    ["CREATE INDEX ix_rounds_user_id ON rounds (user_id)"],
  ],
  [
    "clubs",
    ddl("clubs", [
      "id INTEGER NOT NULL",
      "user_id INTEGER NOT NULL",
      "name VARCHAR(100) NOT NULL",
      "distance INTEGER",
      "notes TEXT",
      "partials JSON",
      "in_bag BOOLEAN",
      "PRIMARY KEY (id)",
      "FOREIGN KEY(user_id) REFERENCES users (id)",
    ]),
    ["CREATE INDEX ix_clubs_user_id ON clubs (user_id)"],
  ],
  [
    "training_sessions",
    ddl("training_sessions", [
      "id INTEGER NOT NULL",
      "user_id INTEGER NOT NULL",
      "date VARCHAR(50)",
      "drills JSON",
      "notes TEXT",
      "duration_minutes INTEGER",
      "PRIMARY KEY (id)",
      "FOREIGN KEY(user_id) REFERENCES users (id)",
    ]),
    ["CREATE INDEX ix_training_user_id ON training_sessions (user_id)"],
  ],
  [
    "user_prefs",
    ddl("user_prefs", [
      "user_id INTEGER NOT NULL",
      "entry_mode VARCHAR(50)",
      "preferred_tee VARCHAR(50)",
      "settings JSON",
      "PRIMARY KEY (user_id)",
      "FOREIGN KEY(user_id) REFERENCES users (id)",
    ]),
    [],
  ],
  [
    "stats_cache",
    ddl("stats_cache", [
      "user_id INTEGER NOT NULL",
      "valid BOOLEAN",
      "version INTEGER",
      "data JSON",
      "PRIMARY KEY (user_id)",
      "FOREIGN KEY(user_id) REFERENCES users (id)",
    ]),
    [],
  ],
  [
    "tee_boxes",
    ddl("tee_boxes", [
      "id INTEGER NOT NULL",
      "course_id INTEGER NOT NULL",
      "color VARCHAR(50) NOT NULL",
      "rating FLOAT",
      "slope INTEGER",
      "handicap FLOAT",
      "yardages JSON",
      "PRIMARY KEY (id)",
      "FOREIGN KEY(course_id) REFERENCES courses (id)",
    ]),
    ["CREATE INDEX ix_tee_boxes_course_id ON tee_boxes (course_id)"],
  ],
];

function log(msg: string): void {
  process.stderr.write(msg + "\n");
}

/** db.create_all(): create missing tables (and their indexes) only. */
export function createAll(db: DB): void {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
  db.transaction(() => {
    for (const [name, ddl, indexes] of TABLES) {
      if (exists.get(name)) continue;
      db.exec(ddl);
      for (const ix of indexes) db.exec(ix);
    }
  })();
}

function columns(db: DB, table: string): Set<string> {
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((r) => r.name));
}

function addColumn(db: DB, table: string, column: string, decl: string): void {
  if (!columns(db, table).has(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
}

/** One-time cleanup: canonicalize tee colors already stored in lowercase. */
export function normalizeExistingTeeColors(db: DB): number {
  let changed = 0;
  db.transaction(() => {
    for (const [table, col] of [
      ["tee_boxes", "color"],
      ["rounds", "tee_color"],
    ] as const) {
      const rows = db.prepare(`SELECT id, ${col} AS c FROM ${table}`).raw().all() as [number, unknown][];
      const upd = db.prepare(`UPDATE ${table} SET ${col} = ? WHERE id = ?`);
      for (const [id, color] of rows) {
        if (!color) continue;
        const fixed = normalizeTeeColor(color);
        if (fixed !== color) {
          upd.run(fixed, id);
          changed++;
        }
      }
    }
  })();
  return changed;
}

function migrateV1(db: DB): void {
  addColumn(db, "clubs", "in_bag", "INTEGER DEFAULT 1");
  addColumn(db, "user_prefs", "settings", "JSON");
  normalizeExistingTeeColors(db);
}

function migrateV2(db: DB): void {
  addColumn(db, "courses", "hole_hcp", "JSON");
  addColumn(db, "rounds", "pars", "JSON");
  addColumn(db, "rounds", "hole_hcp", "JSON");
  addColumn(db, "rounds", "course_handicap", "INTEGER");

  // Dedupe courses by (user_id, name): keep the lowest id, move tee boxes it
  // lacks over from the duplicates, then drop the duplicates (and the tee
  // boxes that were not moved — SQLAlchemy's delete-orphan cascade).
  const dupes = db
    .prepare("SELECT user_id, name FROM courses GROUP BY user_id, name HAVING COUNT(*) > 1")
    .raw()
    .all() as [number, string][];
  const courseIds = db.prepare("SELECT id FROM courses WHERE user_id = ? AND name = ? ORDER BY id");
  const teeBoxes = db.prepare("SELECT id, color FROM tee_boxes WHERE course_id = ?");
  const moveTee = db.prepare("UPDATE tee_boxes SET course_id = ? WHERE id = ?");
  const delTees = db.prepare("DELETE FROM tee_boxes WHERE course_id = ?");
  const delCourse = db.prepare("DELETE FROM courses WHERE id = ?");
  for (const [userId, name] of dupes) {
    db.transaction(() => {
      const ids = (courseIds.all(userId, name) as { id: number }[]).map((r) => r.id);
      const [keep, ...extra] = ids;
      const have = new Set((teeBoxes.all(keep) as { color: string }[]).map((t) => t.color));
      for (const cid of extra) {
        for (const tb of teeBoxes.all(cid) as { id: number; color: string }[]) {
          if (!have.has(tb.color)) {
            moveTee.run(keep, tb.id);
            have.add(tb.color);
          }
        }
        delTees.run(cid);
        delCourse.run(cid);
      }
    })();
  }
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_courses_user_name ON courses (user_id, name)");
}

// Ordered ladder: index i migrates user_version i -> i+1. Steps must be
// idempotent so a crash mid-step is safe to re-run.
const MIGRATIONS = [migrateV1, migrateV2];
export const SCHEMA_VERSION = MIGRATIONS.length;

/** Bring the file up to SCHEMA_VERSION; copy to galf.db.bak-v{N} first. */
export function runMigrations(db: DB, dbPath?: string): number {
  const current = (db.pragma("user_version", { simple: true }) as number) || 0;
  if (current >= SCHEMA_VERSION) return current;
  const hasData = db.prepare("SELECT 1 FROM rounds LIMIT 1").get();
  if (dbPath && fs.existsSync(dbPath) && hasData) copyPreservingTimes(dbPath, `${dbPath}.bak-v${current}`);
  for (let v = current; v < SCHEMA_VERSION; v++) {
    MIGRATIONS[v](db);
    db.pragma(`user_version = ${v + 1}`);
    log(`[galf] migrated schema to v${v + 1}`);
  }
  return SCHEMA_VERSION;
}

function copyPreservingTimes(src: string, dst: string): void {
  fs.copyFileSync(src, dst);
  const st = fs.statSync(src);
  fs.utimesSync(dst, st.atime, st.mtime);
}

/**
 * Open (creating if needed) $DATA_PATH/galf.db and bring it to the current
 * schema. Before the TypeScript server touches an existing file for the first
 * time it keeps a pristine copy at galf.db.bak-pre-ts.
 */
export function openDatabase(dataPath: string): DB {
  fs.mkdirSync(dataPath, { recursive: true });
  const dbPath = path.join(dataPath, "galf.db");
  const preTs = `${dbPath}.bak-pre-ts`;
  if (fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0 && !fs.existsSync(preTs)) {
    copyPreservingTimes(dbPath, preTs);
    log(`[galf] saved pre-TypeScript backup: ${preTs}`);
  }
  const db = new Database(dbPath);
  // pysqlite/SQLAlchemy never enabled FK enforcement (there is no users row);
  // better-sqlite3 turns it on by default.
  db.pragma("foreign_keys = OFF");
  createAll(db);
  runMigrations(db, dbPath);
  return db;
}
