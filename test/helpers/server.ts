import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { createApp } from "../../server/app.js";
import { type DB, openDatabase } from "../../server/db.js";

export const ROOT = path.resolve(import.meta.dirname, "../..");

export interface TestServer {
  base: string;
  db: DB;
  dir: string;
  /** fetch against the running app; JSON bodies are stringified. */
  req(method: string, url: string, body?: unknown, init?: RequestInit): Promise<Response>;
  /** req() + parsed JSON body. */
  json(method: string, url: string, body?: unknown): Promise<{ status: number; body: any; res: Response }>;
  close(): Promise<void>;
}

/**
 * Boot the real HTTP app on an ephemeral port against a private temp DB.
 * `seed` is an existing galf.db to copy in (never the live one); omit for a
 * fresh empty database.
 */
export async function startServer(seed?: string): Promise<TestServer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "galf-app-"));
  if (seed) fs.copyFileSync(seed, path.join(dir, "galf.db"));
  const db = openDatabase(dir);
  const server = createApp({ appDir: ROOT, db });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const req: TestServer["req"] = (method, url, body, init) =>
    fetch(base + url, {
      method,
      ...(body === undefined
        ? {}
        : {
            body: typeof body === "string" ? body : JSON.stringify(body),
            headers: { "Content-Type": "application/json" },
          }),
      ...init,
    });

  return {
    base,
    db,
    dir,
    req,
    async json(method, url, body) {
      const res = await req(method, url, body);
      const text = await res.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {}
      return { status: res.status, body: parsed, res };
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
