/**
 * Contract pin for every read endpoint, over the synthetic fixture. The HTTP
 * layer, service and stats code can be restructured freely as long as these
 * snapshots (status, content-type, exact JSON) do not change.
 */
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ROOT, startServer, type TestServer } from "./helpers/server.js";

let app: TestServer;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-15T12:00:00"));
  app = await startServer(path.join(ROOT, "test/fixtures/synthetic.db"));
});
afterAll(async () => {
  await app.close();
  vi.useRealTimers();
});

const GETS = [
  "/api/courses",
  "/api/rounds",
  "/api/rounds?round_type=solo",
  "/api/rounds?round_type=sim",
  "/api/clubs",
  "/api/stats/club-analytics",
  "/api/stats/bundle",
  "/api/home",
  "/api/training",
  "/api/training/template",
  "/api/prefs",
];

describe("GET endpoints (synthetic fixture)", () => {
  for (const url of GETS) {
    it(url, async () => {
      const { status, body, res } = await app.json("GET", url);
      expect({ status, type: res.headers.get("content-type"), body }).toMatchSnapshot();
    });
  }

  it("scorecard of the first round", async () => {
    const rounds = (await app.json("GET", "/api/rounds")).body as { id: number }[];
    expect(rounds.length).toBeGreaterThan(0);
    const { status, body } = await app.json("GET", `/api/rounds/${rounds[0]?.id}/scorecard`);
    expect({ status, body }).toMatchSnapshot();
  });
});
