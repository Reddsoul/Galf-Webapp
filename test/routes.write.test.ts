/**
 * Contract pin for writes, validation errors and HTTP-level behaviour, against
 * a fresh empty database (never the live one). Where current behaviour is a
 * known wart it is pinned and labelled KNOWN so a later fix is a visible,
 * deliberate change in this file.
 */
import vm from "node:vm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startServer, type TestServer } from "./helpers/server.js";

let app: TestServer;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T12:00:00"));
  vi.spyOn(process.stderr, "write").mockImplementation(() => true); // quiet expected 500 logs
  app = await startServer();
});
afterAll(async () => {
  await app.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const course = (over: Record<string, unknown> = {}) => ({
  name: "Test Links",
  club: "Test GC",
  pars: PARS,
  hole_hcp: [7, 15, 17, 1, 9, 5, 13, 11, 3, 8, 16, 18, 2, 10, 6, 14, 12, 4],
  tee_boxes: [{ color: "white", rating: 71.2, slope: 125 }],
  yardages: { white: PARS.map((p) => p * 100) },
  ...over,
});
const round = (over: Record<string, unknown> = {}) => ({
  course_name: "Test Links",
  tee_color: "white",
  total_score: 85,
  holes_choice: "full_18",
  holes_played: 18,
  // hole scores must sum to total_score (85): five pars, then bogeys
  scores: PARS.map((p, i) => (i < 5 ? p : p + 1)),
  is_serious: true,
  date: "2026-06-01 09:00",
  ...over,
});

describe("empty database", () => {
  it("lists are empty and bundles render", async () => {
    for (const url of ["/api/courses", "/api/rounds", "/api/clubs", "/api/training"]) {
      expect(await app.json("GET", url)).toMatchObject({ status: 200, body: [] });
    }
    for (const url of ["/api/home", "/api/stats/bundle", "/api/stats/club-analytics"]) {
      expect((await app.json("GET", url)).status).toBe(200);
    }
  });
});

describe("courses", () => {
  it("create canonicalises tee colour, update, delete", async () => {
    expect(await app.json("POST", "/api/courses", course())).toMatchObject({ status: 200, body: { ok: true } });
    const list = (await app.json("GET", "/api/courses")).body;
    expect(list).toHaveLength(1);
    expect(list[0].tee_boxes[0].color).toBe("White");
    expect(list[0].tee_boxes[0].handicap).toBe(-0.8); // rating 71.2 - par 72, via roundTo(1)

    const upd = await app.json("PUT", "/api/courses/Test%20Links", course({ club: "Renamed GC" }));
    expect(upd).toMatchObject({ status: 200, body: { ok: true } });
    expect((await app.json("GET", "/api/courses")).body[0].club).toBe("Renamed GC");

    expect(await app.json("DELETE", "/api/courses/Test%20Links")).toMatchObject({ status: 200, body: { ok: true } });
    expect((await app.json("GET", "/api/courses")).body).toEqual([]);
  });

  it("validation errors are 400 with an error message", async () => {
    const cases: [string, unknown][] = [
      ["no name", course({ name: "  " })],
      ["short pars", course({ pars: [4, 4, 4] })],
      ["par out of range", course({ pars: PARS.map(() => 9) })],
      ["no tee boxes", course({ tee_boxes: undefined })],
      ["repeated hole handicap", course({ hole_hcp: PARS.map(() => 1) })],
      ["hole handicap out of range", course({ hole_hcp: PARS.map((_, i) => i + 2) })],
      ["tee rating not a number", course({ tee_boxes: [{ color: "red", rating: "x", slope: 100 }] })],
    ];
    const out: Record<string, unknown> = {};
    for (const [label, body] of cases) {
      const r = await app.json("POST", "/api/courses", body);
      expect(r.status, label).toBe(400);
      expect(r.body.ok, label).toBe(false);
      out[label] = r.body.error;
    }
    expect(out).toMatchSnapshot();
  });
});

describe("rounds", () => {
  it("add, read back with scorecard, delete", async () => {
    await app.json("POST", "/api/courses", course());
    expect(await app.json("POST", "/api/rounds", round())).toMatchObject({ status: 200, body: { ok: true } });
    const rounds = (await app.json("GET", "/api/rounds")).body;
    expect(rounds).toHaveLength(1);
    expect(rounds[0]).toMatchObject({ course_name: "Test Links", tee_color: "White", total_score: 85, par: 72 });
    const sc = await app.json("GET", `/api/rounds/${rounds[0].id}/scorecard`);
    expect(sc.status).toBe(200);
    expect(sc.body).toMatchSnapshot();
    expect(await app.json("DELETE", `/api/rounds/${rounds[0].id}`)).toMatchObject({ status: 200, body: { ok: true } });
    expect((await app.json("GET", "/api/rounds")).body).toEqual([]);
  });

  it("validation errors are 400", async () => {
    await app.json("POST", "/api/courses", course());
    const cases: [string, unknown][] = [
      ["unknown course", round({ course_name: "Nope" })],
      ["unknown tee", round({ tee_color: "purple" })],
      ["score too low", round({ total_score: 3 })],
      ["score not int", round({ total_score: 85.5 })],
      ["bad holes_choice", round({ holes_choice: "half" })],
      ["bad holes_played", round({ holes_played: 40 })],
      ["scores not a list", round({ scores: "x" })],
    ];
    const out: Record<string, unknown> = {};
    for (const [label, body] of cases) {
      const r = await app.json("POST", "/api/rounds", body);
      expect(r.status, label).toBe(400);
      out[label] = r.body.error;
    }
    expect(out).toMatchSnapshot();
  });

  it("missing round: scorecard 404, delete still ok", async () => {
    expect(await app.json("GET", "/api/rounds/99999/scorecard")).toMatchObject({
      status: 404,
      body: { error: "Not found" },
    });
    expect(await app.json("DELETE", "/api/rounds/99999")).toMatchObject({ status: 200, body: { ok: true } });
  });
});

describe("clubs", () => {
  it("add, update, delete", async () => {
    expect(await app.json("POST", "/api/clubs", { name: "7 Iron", distance: 150 })).toMatchObject({
      status: 200,
      body: { ok: true },
    });
    expect((await app.json("GET", "/api/clubs")).body).toMatchSnapshot();
    expect(await app.json("PUT", "/api/clubs/7%20Iron", { name: "7 Iron", distance: 155, notes: "n" })).toMatchObject({
      status: 200,
      body: { ok: true },
    });
    expect((await app.json("GET", "/api/clubs")).body[0]).toMatchObject({ name: "7 Iron", distance: 155 });
    expect(await app.json("DELETE", "/api/clubs/7%20Iron")).toMatchObject({ status: 200, body: { ok: true } });
    expect((await app.json("GET", "/api/clubs")).body).toEqual([]);
  });

  it("KNOWN: a club without a name is a 500, not a 400", async () => {
    expect((await app.json("POST", "/api/clubs", { distance: 150 })).status).toBe(500);
    await app.json("POST", "/api/clubs", { name: "Wedge", distance: 90 });
    expect((await app.json("PUT", "/api/clubs/Wedge", { distance: 95 })).status).toBe(500);
    expect(await app.json("PUT", "/api/clubs/Nope", { distance: 150 })).toMatchObject({
      status: 200,
      body: { ok: false },
    });
    await app.json("DELETE", "/api/clubs/Wedge");
  });
});

describe("training", () => {
  it("add and delete a session", async () => {
    const add = await app.json("POST", "/api/training", {
      date: "2026-06-01",
      notes: "range",
      duration_minutes: 45,
      drills: [{ name: "Putting ladder", resultType: "number" }],
    });
    expect(add.status).toBe(200);
    expect(add.body).toMatchSnapshot();
    const id = add.body.session.id;
    expect((await app.json("GET", "/api/training")).body).toHaveLength(1);
    expect(await app.json("DELETE", `/api/training/${id}`)).toMatchObject({ status: 200, body: { ok: true } });
    expect(await app.json("DELETE", `/api/training/${id}`)).toMatchObject({ status: 200, body: { ok: false } });
  });

  it("KNOWN: a wedge-matrix partial update missing a key is a 500, not a 400", async () => {
    const r = await app.json("POST", "/api/training", {
      drills: [{ resultType: "wedge_matrix", pendingPartialUpdates: [{ club: "PW" }] }],
    });
    expect(r.status).toBe(500);
  });
});

describe("prefs", () => {
  it("defaults hide the api key; unknown keys are rejected; valid keys persist", async () => {
    const before = (await app.json("GET", "/api/prefs")).body;
    expect(before).not.toHaveProperty("ocr_llm_api_key");
    expect(before).toMatchObject({ ocr_llm_api_key_set: false });
    const bad = await app.json("PUT", "/api/prefs", { nope: 1, alsonope: 2 });
    expect(bad).toMatchObject({ status: 400, body: { ok: false, error: "Unknown pref keys: alsonope, nope" } });
    const llm = await app.json("PUT", "/api/prefs", { ocr_llm_url: "http://x" });
    expect(llm.status).toBe(400); // scan LLM keys only save through a passing /api/ocr/test
    const ok = await app.json("PUT", "/api/prefs", { entry_mode: "hole", preferred_tee: "White" });
    expect(ok).toMatchObject({
      status: 200,
      body: { ok: true, prefs: { entry_mode: "hole", preferred_tee: "White" } },
    });
    expect((await app.json("GET", "/api/prefs")).body).toMatchObject({ entry_mode: "hole" });
  });
});

describe("HTTP behaviour", () => {
  it("unknown path is an HTML 404; wrong method is an HTML 405", async () => {
    const nf = await app.req("GET", "/api/nope");
    expect(nf.status).toBe(404);
    expect(nf.headers.get("content-type")).toMatch(/text\/html/);
    const na = await app.req("POST", "/api/home", {});
    expect(na.status).toBe(405);
    expect(na.headers.get("content-type")).toMatch(/text\/html/);
  });

  it("non-integer ids do not match <int:id> routes", async () => {
    expect((await app.req("GET", "/api/rounds/abc/scorecard")).status).toBe(404);
    expect((await app.req("DELETE", "/api/rounds/abc")).status).toBe(404);
  });

  it("request bodies must be a JSON object", async () => {
    const send = (body: string, ct = "application/json") =>
      app.req("POST", "/api/courses", body, { headers: { "Content-Type": ct } });
    for (const [label, res] of [
      ["array", await send("[1]")],
      ["scalar", await send("5")],
      ["garbage", await send("{not json")],
      ["wrong content-type", await send("{}", "text/plain")],
    ] as const) {
      expect(res.status, label).toBe(400);
      expect(await res.json(), label).toEqual({ ok: false, error: "Expected a JSON object" });
    }
  });

  it("a +json content type is accepted, and bare NaN/Infinity parse", async () => {
    const r = await app.req("POST", "/api/clubs", '{"name":"Hybrid","distance":NaN}', {
      headers: { "Content-Type": "application/vnd.galf+json" },
    });
    expect(r.status).toBe(200);
  });

  it("serves the shell with a versioned asset URL, the client script, css and icons", async () => {
    const shell = await app.req("GET", "/");
    expect(shell.status).toBe(200);
    expect(await shell.text()).toMatch(/\/static\/app\.js\?v=\d+/);
    const js = await app.req("GET", "/static/app.js?v=1");
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toMatch(/javascript/);
    expect(js.headers.get("cache-control")).toMatch(/immutable/);
    const body = await js.text();
    expect(body).toContain("function courseHandicapJs"); // types stripped, source otherwise intact
    expect(() => new vm.Script(body)).not.toThrow(); // valid plain JavaScript, no TypeScript left
    expect((await app.req("GET", "/static/app.css")).status).toBe(200);
    for (const p of ["/favicon.ico", "/galf.ico"]) expect((await app.req("GET", p)).status).toBe(200);
  });

  it("does not serve files outside the static directory", async () => {
    for (const p of ["/static/../server/app.ts", "/static/..%2fserver%2fapp.ts", "/static/%2e%2e/package.json"]) {
      expect((await app.req("GET", p)).status, p).toBe(404);
    }
    expect((await app.req("GET", "/static/does-not-exist.png")).status).toBe(404);
  });

  it("serves the manual as text", async () => {
    const r = await app.req("GET", "/api/manual");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/text\/plain/);
  });
});
