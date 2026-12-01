/**
 * Golden-master harness.
 *
 *   npx tsx golden/run.ts --server python|ts --fixture empty|dev|dupes [--out golden/out]
 *
 * Copies the fixture DB into a temp data dir, starts the chosen server plus a
 * stub vision-LLM, replays a fixed scenario over HTTP, stops the server and
 * dumps every table. Output: <out>/<server>/<fixture>.json. Compare two runs
 * with golden/compare.ts.
 *
 * Env: GALF_PY  python interpreter with Flask installed (python server only)
 *      GALF_DEV_DB  source DB for the dev/dupes fixtures
 */
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import { startStub } from "./stub-llm.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

const ROOT = path.resolve(import.meta.dirname, "..");
const args = Object.fromEntries(
  process.argv.slice(2).reduce<string[][]>((acc, a, i, arr) => (a.startsWith("--") ? [...acc, [a.slice(2), arr[i + 1]]] : acc), []),
);
const SERVER = args.server as "python" | "ts" | "docker";
const FIXTURE = args.fixture as "empty" | "dev" | "dupes" | "file";
// --db <file>: start from this DB (fixture "file"); --reads-only: GETs only;
// --keep <file>: copy the final DB here (for hand-off tests)
const FROM_DB = args.db;
const READS_ONLY = "reads-only" in args;
const KEEP = args.keep;
const OUT = path.resolve(args.out ?? path.join(ROOT, "golden/out"));
const PORT = Number(args.port ?? 5191);
const STUB_PORT = PORT + 1;
const BASE = `http://127.0.0.1:${PORT}`;
const STUB = `http://127.0.0.1:${STUB_PORT}`;
const DEV_DB = process.env.GALF_DEV_DB ?? "/Volumes/General/Coding/Python/Galf-dev/data/galf.db";

if (!["python", "ts", "docker"].includes(SERVER) || !["empty", "dev", "dupes", "file"].includes(FIXTURE)) {
  console.error("usage: run.ts --server python|ts --fixture empty|dev|dupes");
  process.exit(2);
}

// ---------------------------------------------------------------------------
// Fixture + server lifecycle
// ---------------------------------------------------------------------------

function prepareDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `galf-golden-${SERVER}-${FIXTURE}-`));
  if (FIXTURE === "empty") return dir;
  const dst = path.join(dir, "galf.db");
  fs.copyFileSync(FIXTURE === "file" ? FROM_DB : DEV_DB, dst);
  // Fixed mtime so backup copies (copy2 / utimes) compare equal.
  fs.utimesSync(dst, new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z"));
  if (FIXTURE === "dupes") {
    const db = new Database(dst);
    db.pragma("foreign_keys = OFF");
    const c = db.prepare("SELECT * FROM courses ORDER BY id LIMIT 1").get() as any;
    const tees = db.prepare("SELECT * FROM tee_boxes WHERE course_id = ?").all(c.id) as any[];
    for (let k = 0; k < 2; k++) {
      const id = Number(
        db.prepare("INSERT INTO courses (user_id, club, name, pars) VALUES (?, ?, ?, ?)").run(c.user_id, "Dupe Club", c.name, c.pars)
          .lastInsertRowid,
      );
      const ins = db.prepare(
        "INSERT INTO tee_boxes (course_id, color, rating, slope, handicap, yardages) VALUES (?, ?, ?, ?, ?, ?)",
      );
      ins.run(id, tees[0].color, 70.0, 120, null, "[]");
      ins.run(id, k === 0 ? "red" : "Red", 66.5, 110, null, "[300, 310]");
      ins.run(id, "Green", 60.1, 100, null, "[]");
    }
    db.prepare("UPDATE rounds SET tee_color = 'blue' WHERE id = (SELECT min(id) FROM rounds)").run();
    db.close();
    fs.utimesSync(dst, new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z"));
  }
  return dir;
}

function startServer(dataDir: string): ChildProcess {
  const env = { ...process.env, DATA_PATH: dataDir, PORT: String(PORT), APP_NAME: "Galf", OCR_LLM_TIMEOUT: "20" };
  if (SERVER === "docker") {
    // --image <tag>; the container sees the data dir as /data
    const p = spawn(
      "docker",
      ["run", "--rm", "--name", `galf-golden-${PORT}`, "-p", `${PORT}:5003`, "-v", `${dataDir}:/data`, args.image ?? "galf:ts-test"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    p.stdout!.on("data", () => {});
    p.stderr!.on("data", (d) => process.env.GOLDEN_VERBOSE && process.stderr.write(d));
    return p;
  }
  const proc =
    SERVER === "python"
      ? spawn(process.env.GALF_PY ?? "python3", ["app.py"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] })
      : spawn(process.execPath, ["--import", "tsx", "server/main.ts"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  proc.stdout!.on("data", () => {});
  proc.stderr!.on("data", (d) => {
    if (process.env.GOLDEN_VERBOSE) process.stderr.write(d);
  });
  return proc;
}

async function waitReady(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${BASE}/api/prefs`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("server did not start");
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

interface Step {
  name: string;
  method: string;
  path: string;
  status: number;
  headers: Record<string, string | null>;
  body: unknown;
}

const steps: Step[] = [];
const HDRS = ["content-type", "content-encoding", "cache-control", "vary", "content-length", "content-disposition"];

async function req(
  name: string,
  method: string,
  p: string,
  opts: { json?: unknown; raw?: string; form?: FormData; headers?: Record<string, string> } = {},
): Promise<any> {
  const headers: Record<string, string> = { "accept-encoding": "identity", ...(opts.headers ?? {}) };
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    body = JSON.stringify(opts.json);
    headers["content-type"] = "application/json";
  } else if (opts.raw !== undefined) {
    body = opts.raw;
    headers["content-type"] ??= "application/json";
  } else if (opts.form) body = opts.form;
  const r = await fetch(BASE + p, { method, headers, body });
  const buf = Buffer.from(await r.arrayBuffer());
  const h: Record<string, string | null> = {};
  for (const k of HDRS) h[k] = r.headers.get(k);
  if (h["content-encoding"]) h["content-length"] = "<compressed>";
  h.etag = r.headers.get("etag") ? "<present>" : null;
  h["last-modified"] = r.headers.get("last-modified") ? "<present>" : null;
  const ct = h["content-type"] ?? "";
  let parsed: unknown;
  if (/json|text|html|javascript|css/.test(ct)) parsed = buf.toString("utf8");
  else parsed = { bytes: buf.length, sha256: crypto.createHash("sha256").update(buf).digest("hex") };
  steps.push({ name, method, path: p, status: r.status, headers: h, body: parsed });
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    return null;
  }
}

async function recordStubLast(name: string): Promise<void> {
  const r = await fetch(`${STUB}/__last`);
  steps.push({ name, method: "STUB", path: "/__last", status: r.status, headers: {}, body: await r.text() });
}

// ---------------------------------------------------------------------------
// Scenario
// ---------------------------------------------------------------------------

const PARS18 = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 5, 3, 4, 4];
const HCP18 = [7, 3, 15, 1, 11, 5, 17, 9, 13, 8, 4, 16, 2, 12, 6, 18, 10, 14];
const Y_BLUE = [400, 380, 170, 520, 390, 360, 150, 540, 410, 420, 500, 160, 530, 380, 370, 180, 510, 400];
const Y_RED = Y_BLUE.map((y) => y - 60);

function detailed(scores: number[], pars: number[], sim = false) {
  return scores.map((s, i) => ({
    hole: i + 1,
    par: pars[i],
    score: s,
    putts: sim ? (i % 3) + 1 : i % 4 === 0 ? 3 : i % 5 === 0 ? 1 : 2,
    strokes_to_green: Math.max(1, s - 2),
    gir: s - 2 <= pars[i] - 2,
    clubs_used: i % 2 ? ["Driver", "7 Iron"] : ["3 Wood", "PW", "X"],
    penalties: i === 4 ? { water: 1, ob: 0, unplayable: 0, total: 1 } : i === 9 ? { ob: 2, total: 2 } : null,
  }));
}

async function getAll(tag: string): Promise<void> {
  for (const p of [
    "/api/courses",
    "/api/rounds",
    "/api/rounds?round_type=solo",
    "/api/rounds?round_type=scramble",
    "/api/rounds?round_type=sim",
    "/api/rounds?round_type=bogus",
    "/api/clubs",
    "/api/stats/club-analytics",
    "/api/stats/bundle",
    "/api/home",
    "/api/training",
    "/api/training/template",
    "/api/prefs",
  ]) {
    await req(`${tag} GET ${p}`, "GET", p);
  }
  const rounds = (await req(`${tag} rounds for scorecards`, "GET", "/api/rounds")) as any[];
  for (const r of rounds) await req(`${tag} scorecard ${r.id}`, "GET", `/api/rounds/${r.id}/scorecard`);
}

async function scenario(): Promise<void> {
  // --- shell, static, misc ---
  await req("index", "GET", "/");
  await req("index gzip", "GET", "/", { headers: { "accept-encoding": "gzip" } });
  await req("favicon", "GET", "/favicon.ico");
  await req("galf.ico", "GET", "/galf.ico");
  await req("apple-touch", "GET", "/apple-touch-icon.png");
  await req("apple-touch-pre", "GET", "/apple-touch-icon-precomposed.png");
  await req("static css versioned", "GET", "/static/app.css?v=1");
  await req("static css versioned gzip", "GET", "/static/app.css?v=1", { headers: { "accept-encoding": "gzip" } });
  await req("static js plain", "GET", "/static/app.js");
  await req("static png", "GET", "/static/golfer-96.png?v=5");
  await req("static missing", "GET", "/static/nope.png");
  await req("static traversal", "GET", "/static/..%2Fapp.py");
  await req("manual", "GET", "/api/manual");
  await req("manual gzip", "GET", "/api/manual", { headers: { "accept-encoding": "gzip" } });
  await req("api 404", "GET", "/api/nope");
  await req("method not allowed", "PATCH", "/api/courses");
  await req("round id not int", "GET", "/api/rounds/abc/scorecard");
  await req("round missing scorecard", "GET", "/api/rounds/99999/scorecard");

  await getAll("initial");

  // --- body validation ---
  await req("courses non-object body", "POST", "/api/courses", { raw: "[1,2]" });
  await req("courses null body", "POST", "/api/courses", { raw: "null" });
  await req("courses bad json", "POST", "/api/courses", { raw: "{nope" });
  await req("courses wrong content-type", "POST", "/api/courses", { raw: "{}", headers: { "content-type": "text/plain" } });
  await req("courses no name", "POST", "/api/courses", { json: { name: "  ", pars: PARS18, tee_boxes: [] } });
  await req("courses bad pars", "POST", "/api/courses", { json: { name: "X", pars: [4, 4, 4], tee_boxes: [] } });
  await req("courses bool pars", "POST", "/api/courses", { json: { name: "X", pars: Array(9).fill(true), tee_boxes: [] } });
  await req("courses hcp short", "POST", "/api/courses", { json: { name: "X", pars: PARS18, hole_hcp: [1, 2], tee_boxes: [] } });
  await req("courses hcp repeat", "POST", "/api/courses", { json: { name: "X", pars: PARS18, hole_hcp: Array(18).fill(1), tee_boxes: [] } });
  await req("courses hcp range", "POST", "/api/courses", { json: { name: "X", pars: PARS18, hole_hcp: HCP18.map((h) => (h === 18 ? 19 : h)), tee_boxes: [] } });
  await req("courses hcp missing", "POST", "/api/courses", { json: { name: "X", pars: PARS18, hole_hcp: HCP18.map((h, i) => (i === 3 ? null : h)), tee_boxes: [] } });
  await req("courses hcp str", "POST", "/api/courses", { json: { name: "X", pars: PARS18, hole_hcp: "abc", tee_boxes: [] } });
  await req("courses hcp num", "POST", "/api/courses", { json: { name: "X", pars: PARS18, hole_hcp: 5, tee_boxes: [] } });
  await req("courses hcp strs", "POST", "/api/courses", { json: { name: "X", pars: PARS18, hole_hcp: HCP18.map((h, i) => (i === 2 ? "x" : String(h))), tee_boxes: [] } });
  await req("courses no tees", "POST", "/api/courses", { json: { name: "X", pars: PARS18, tee_boxes: "nope" } });
  await req("courses rating str", "POST", "/api/courses", { json: { name: "X", pars: PARS18, tee_boxes: [{ color: "red", rating: "70" }] } });

  // --- courses ---
  await req("add course golden links", "POST", "/api/courses", {
    json: {
      name: " Golden Links ",
      club: " Golden Club ",
      pars: PARS18,
      hole_hcp: HCP18.map(String),
      tee_boxes: [
        { color: "blue", rating: 71.4, slope: 128 },
        { color: "dark red", rating: 68, slope: 115 },
        { color: "Gold", rating: 34.2, slope: 120 },
        { color: "white", rating: null, slope: null },
      ],
      yardages: { blue: Y_BLUE, "dark red": Y_RED },
    },
  });
  await req("add course duplicate", "POST", "/api/courses", { json: { name: "Golden Links", pars: PARS18, tee_boxes: [] } });
  await req("add course dye/hills", "POST", "/api/courses", {
    json: {
      name: "Dye / Hills",
      club: "Golden Club",
      pars: PARS18.slice(0, 9),
      hole_hcp: [1, 3, 5, 7, 9, 11, 13, 15, 17],
      tee_boxes: [{ color: "Blue", rating: 35.5, slope: 125 }],
      yardages: { Blue: Y_BLUE.slice(0, 9) },
    },
  });
  await req("add course no hcp", "POST", "/api/courses", {
    json: { name: "Plain Nine", club: "", pars: [3, 3, 3, 3, 3, 3, 3, 3, 3], hole_hcp: [0, 0, null, "", 0, 0, 0, 0, 0], tee_boxes: [{ color: "red", rating: 27.0, slope: 90 }] },
  });
  await req("prefs home club", "PUT", "/api/prefs", { json: { home_club: "Golden Club", theme: "burgundy" } });

  // --- rounds ---
  const roundsBad: [string, unknown][] = [
    ["unknown course", { course_name: "Nowhere", tee_color: "Blue", total_score: 80 }],
    ["no course", { tee_color: "Blue", total_score: 80 }],
    ["bad tee", { course_name: "Golden Links", tee_color: "Purple", total_score: 80 }],
    ["tee no rating", { course_name: "Golden Links", tee_color: "white", total_score: 80 }],
    ["total low", { course_name: "Golden Links", tee_color: "Blue", total_score: 5 }],
    ["total float", { course_name: "Golden Links", tee_color: "Blue", total_score: 80.5 }],
    ["total str", { course_name: "Golden Links", tee_color: "Blue", total_score: "80" }],
    ["holes choice", { course_name: "Golden Links", tee_color: "Blue", total_score: 80, holes_choice: "middle" }],
    ["holes choice null", { course_name: "Golden Links", tee_color: "Blue", total_score: 80, holes_choice: null }],
    ["holes played", { course_name: "Golden Links", tee_color: "Blue", total_score: 80, holes_played: 0 }],
    ["scores dict", { course_name: "Golden Links", tee_color: "Blue", total_score: 80, scores: { a: 1 } }],
  ];
  for (const [n, body] of roundsBad) await req(`round bad ${n}`, "POST", "/api/rounds", { json: body });

  const variants = [
    [5, 4, 4, 6, 5, 4, 3, 6, 5, 4, 6, 3, 5, 5, 6, 4, 5, 5],
    [4, 5, 3, 5, 4, 5, 4, 5, 4, 5, 5, 4, 4, 5, 5, 3, 4, 5],
    [6, 4, 3, 7, 4, 6, 3, 5, 6, 4, 6, 3, 5, 4, 9, 3, 5, 4],
    [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 5, 3, 4, 4],
    [5, 5, 4, 6, 5, 5, 4, 6, 5, 5, 6, 4, 5, 5, 6, 4, 5, 5],
  ];
  for (let k = 0; k < variants.length; k++) {
    const s = variants[k];
    await req(`round 18 #${k}`, "POST", "/api/rounds", {
      json: {
        course_name: "Golden Links",
        tee_color: k % 2 ? "blue" : "Dark Red",
        date: `2030-0${k + 1}-1${k} 09:3${k}`,
        total_score: s.reduce((a, c) => a + c, 0),
        holes_choice: "full_18",
        holes_played: 18,
        round_type: "solo",
        is_serious: true,
        is_sim: false,
        notes: `serious ${k} — ünïcode`,
        scores: s,
        detailed_stats: detailed(s, PARS18),
      },
    });
  }
  await req("round front9", "POST", "/api/rounds", {
    json: { course_name: "Golden Links", tee_color: "Blue", date: "2030-07-01 08:00", total_score: 40, holes_choice: "front_9", holes_played: 9, round_type: "solo", is_serious: 1, scores: variants[0].slice(0, 9).concat(Array(9).fill(null)) },
  });
  await req("round back9", "POST", "/api/rounds", {
    json: { course_name: "Golden Links", tee_color: "Blue", date: "2030-07-02 08:00", total_score: 43, holes_choice: "back_9", holes_played: 9, round_type: "solo", is_serious: "yes", scores: Array(9).fill(null).concat(variants[1].slice(9)) },
  });
  await req("round front9 unpaired", "POST", "/api/rounds", {
    json: { course_name: "Golden Links", tee_color: "Gold", date: "2030-07-03 08:00", total_score: 41, holes_choice: "front_9", holes_played: 9, round_type: "solo", is_serious: true },
  });
  await req("round dye 9", "POST", "/api/rounds", {
    json: { course_name: "Dye / Hills", tee_color: "blue", date: "2030-07-04", total_score: 39, holes_choice: "full_18", holes_played: 9, is_serious: true, scores: [4, 4, 3, 5, 4, 4, 3, 5, 7] },
  });
  await req("round sim", "POST", "/api/rounds", {
    json: { course_name: "Golden Links", tee_color: "Blue", date: "2030-08-01 20:00", total_score: 70, is_sim: true, is_serious: true, round_type: "solo", scores: variants[3].map((x) => x - (x > 3 ? 0 : 0)), detailed_stats: detailed(variants[3], PARS18, true) },
  });
  await req("round scramble", "POST", "/api/rounds", {
    json: { course_name: "Golden Links", tee_color: "Blue", date: "2030-08-02", total_score: 66, round_type: "scramble", notes: null },
  });
  await req("round casual no date", "POST", "/api/rounds", {
    json: { course_name: "Plain Nine", tee_color: "Red", total_score: 30, holes_choice: "front_9", holes_played: 9, date: "   " },
  });

  await getAll("after rounds");

  // --- prefs ---
  await req("prefs unknown", "PUT", "/api/prefs", { json: { theme: "green", bogus: 1 } });
  await req("prefs ocr key blocked", "PUT", "/api/prefs", { json: { ocr_llm_url: "http://x" } });
  await req("prefs not object", "PUT", "/api/prefs", { raw: '"str"' });
  await req("prefs sim in handicap", "PUT", "/api/prefs", { json: { sim_in_handicap: true, entry_mode: "detailed", preferred_tee: "Blue", show_hole_hcp: false } });
  await req("home after sim pref", "GET", "/api/home");
  await req("stats after sim pref", "GET", "/api/stats/bundle");

  // --- course edits ---
  await req("rename to existing", "PUT", `/api/courses/${encodeURIComponent("Golden Links")}`, {
    json: { name: "Dye / Hills", club: "Golden Club", pars: PARS18, tee_boxes: [] },
  });
  await req("update missing", "PUT", "/api/courses/Nope", { json: { name: "Nope", pars: PARS18, tee_boxes: [] } });
  await req("rename golden links", "PUT", `/api/courses/${encodeURIComponent("Golden Links")}`, {
    json: {
      name: "Golden Links East",
      club: "New Club",
      pars: PARS18,
      hole_hcp: HCP18,
      tee_boxes: [
        { color: "Blue", rating: 71.6, slope: 129 },
        { color: "dark red", rating: 68.2, slope: 116 },
        { color: "Gold", rating: 34.2, slope: 120 },
      ],
      yardages: { Blue: Y_BLUE, "dark red": Y_RED },
    },
  });
  await req("prefs after first rename", "GET", "/api/prefs");
  await req("rename dye club (slash url)", "PUT", "/api/courses/Dye%20%2F%20Hills", {
    json: { name: "Dye / Hills", club: "New Club", pars: PARS18.slice(0, 9), hole_hcp: [], tee_boxes: [{ color: "Blue", rating: 35.5, slope: 125 }], yardages: {} },
  });
  await req("prefs after home follows", "GET", "/api/prefs");
  await req("update via literal slash", "PUT", "/api/courses/Dye / Hills", {
    json: { name: "Dye / Hills", club: "New Club", pars: PARS18.slice(0, 9), tee_boxes: [{ color: "Blue", rating: 35.5, slope: 125 }], yardages: { Blue: Y_BLUE.slice(0, 9) } },
  });

  // --- clubs ---
  for (const c of [
    { name: "7 Iron", distance: 150, notes: "stock" },
    { name: "7 iron", distance: 151 },
    { name: "PW", distance: 120, partials: { "3/4": 100, "1/2": 85, "1/4": 60 } },
    { name: "GW", distance: 105 },
    { name: "Gap Wedge 52", distance: 100 },
    { name: "Driver", distance: 250 },
    { name: "3 Wood", distance: 220 },
    { name: "5 Hybrid", distance: 180 },
    { name: "9 Iron", distance: null },
  ]) {
    await req(`add club ${c.name}`, "POST", "/api/clubs", { json: c });
  }
  await req("update club 7 iron", "PUT", `/api/clubs/${encodeURIComponent("7 Iron")}`, { json: { name: "7 Iron", distance: 152, notes: "", partials: null, in_bag: false } });
  await req("update club missing", "PUT", "/api/clubs/Nope", { json: { name: "Nope" } });
  await req("delete club", "DELETE", `/api/clubs/${encodeURIComponent("Gap Wedge 52")}`);
  await req("delete club missing", "DELETE", "/api/clubs/Nope");

  // --- training ---
  await req("training template", "GET", "/api/training/template");
  const t = await req("add training", "POST", "/api/training", {
    json: {
      date: "2030-09-01",
      duration_minutes: 45,
      notes: "range",
      drills: [
        { category: "PUTTING", name: "8/10 from 6'", resultType: "count", result: "8" },
        { category: "WEDGE MATRIX", resultType: "wedge_matrix", pendingPartialUpdates: [{ club: "PW", swing: "1/2", dist: 88 }, { club: "GW", swing: "3/4", dist: 95 }, { club: "Nope", swing: "1/4", dist: 1 }] },
      ],
    },
  });
  await req("add training minimal", "POST", "/api/training", { json: { drills: [] } });
  await req("delete training", "DELETE", `/api/training/${t?.session?.id ?? 0}`);
  await req("delete training missing", "DELETE", "/api/training/99999");
  await req("delete training not int", "DELETE", "/api/training/abc");

  // --- rounds delete ---
  const rounds = (await req("rounds before delete", "GET", "/api/rounds?round_type=scramble")) as any[];
  if (rounds?.length) await req("delete scramble", "DELETE", `/api/rounds/${rounds[0].id}`);
  await req("delete round missing", "DELETE", "/api/rounds/99999");

  // --- scan / LLM ---
  await req("scan not ready", "POST", "/api/courses/scan");
  await req("ocr test missing", "POST", "/api/ocr/test", { json: { url: "", model: "good" } });
  await req("ocr test scheme", "POST", "/api/ocr/test", { json: { url: "ftp://x", model: "good" } });
  await req("ocr test unknown model", "POST", "/api/ocr/test", { json: { url: `${STUB}/v1`, model: "nope" } });
  await req("ocr test bad key", "POST", "/api/ocr/test", { json: { url: `${STUB}/v1`, model: "good", api_key: "wrong" } });
  await req("ocr test ok", "POST", "/api/ocr/test", { json: { url: `${STUB}/v1/`, model: "good", api_key: "sekret" } });
  await req("prefs after ocr", "GET", "/api/prefs");
  await req("scan no image", "POST", "/api/courses/scan");
  const png = await sharp({ create: { width: 3000, height: 1500, channels: 4, background: { r: 10, g: 200, b: 30, alpha: 0.5 } } }).png().toBuffer();
  const small = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();
  const form = (name: string, buf: Buffer, type: string) => {
    const f = new FormData();
    f.append("image", new Blob([buf], { type }), name);
    return f;
  };
  await req("scan empty image", "POST", "/api/courses/scan", { form: form("a.jpg", Buffer.alloc(0), "image/jpeg") });
  const garbage = await req("scan garbage", "POST", "/api/courses/scan", { form: form("a.jpg", Buffer.from("not an image"), "image/jpeg") });
  void garbage;
  await req("scan big png", "POST", "/api/courses/scan", { form: form("card.png", png, "image/png") });
  await recordStubLast("stub after big png");
  await req("scan small jpeg", "POST", "/api/courses/scan", { form: form("card.jpg", small, "image/jpeg") });
  await recordStubLast("stub after small jpeg");
  for (const model of ["reject-extras", "fail500", "empty", "prose", "badshape"]) {
    await req(`ocr test ${model}`, "POST", "/api/ocr/test", { json: { url: `${STUB}/v1/chat/completions`, model, api_key: "" } });
    await req(`scan ${model}`, "POST", "/api/courses/scan", { form: form("card.jpg", small, "image/jpeg") });
    await recordStubLast(`stub after ${model}`);
  }
  await req("ocr test ollama native", "POST", "/api/ocr/test", { json: { url: `${STUB}/api/chat`, model: "good", clear_key: true } });
  await req("scan ollama native", "POST", "/api/courses/scan", { form: form("card.jpg", small, "image/jpeg") });
  await recordStubLast("stub after ollama native");
  await req("ocr test unreachable keeps config", "POST", "/api/ocr/test", { json: { url: "http://127.0.0.1:9/v1", model: "good" } });
  await req("prefs after failed test", "GET", "/api/prefs");
  await req("ocr disabled", "PUT", "/api/prefs", { json: { ocr_enabled: false } });
  await req("scan disabled", "POST", "/api/courses/scan", { form: form("card.jpg", small, "image/jpeg") });

  // --- deletes ---
  await req("delete course dye", "DELETE", "/api/courses/Dye%20%2F%20Hills");
  await req("delete course missing", "DELETE", "/api/courses/Nope");

  await getAll("final");
}

// ---------------------------------------------------------------------------
// DB dump
// ---------------------------------------------------------------------------

function dumpDb(dataDir: string): unknown {
  const files = fs.readdirSync(dataDir).sort();
  const dbPath = path.join(dataDir, "galf.db");
  if (!fs.existsSync(dbPath)) return { files };
  const db = new Database(dbPath, { readonly: true });
  const schema = db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").all();
  const tables: Record<string, unknown[]> = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as any[]) {
    const cols = (db.prepare(`PRAGMA table_info(${name})`).all() as any[]).map((c) => c.name);
    const sel = cols.map((c) => `typeof(${c}) AS "t_${c}", ${c} AS "v_${c}"`).join(", ");
    tables[name] = (db.prepare(`SELECT ${sel} FROM ${name} ORDER BY rowid`).all() as any[]).map((r) =>
      Object.fromEntries(cols.map((c) => [c, [r[`t_${c}`], r[`v_${c}`]]])),
    );
  }
  const userVersion = db.pragma("user_version", { simple: true });
  db.close();
  const backups: Record<string, string> = {};
  for (const f of files.filter((f) => f.includes(".bak"))) {
    backups[f] = crypto.createHash("sha256").update(fs.readFileSync(path.join(dataDir, f))).digest("hex");
  }
  return { files, backups, userVersion, schema, tables };
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const dataDir = prepareDataDir();
  const stub = await startStub(STUB_PORT);
  const proc = startServer(dataDir);
  let exitCode = 0;
  try {
    await waitReady();
    if (READS_ONLY) await getAll("reads");
    else await scenario();
  } catch (e) {
    console.error(e);
    exitCode = 1;
  } finally {
    if (SERVER === "docker") spawn("docker", ["stop", `galf-golden-${PORT}`]);
    else proc.kill("SIGTERM");
    await new Promise((r) => proc.once("exit", r));
    stub.close();
  }
  if (KEEP) fs.copyFileSync(path.join(dataDir, "galf.db"), KEEP);
  const out = { server: SERVER, fixture: FIXTURE, steps, db: dumpDb(dataDir) };
  const tag = args.tag ? `${FIXTURE}-${args.tag}` : FIXTURE;
  fs.mkdirSync(path.join(OUT, SERVER), { recursive: true });
  const file = path.join(OUT, SERVER, `${tag}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`${SERVER}/${FIXTURE}: ${steps.length} steps -> ${file}`);
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(exitCode);
}

main();
