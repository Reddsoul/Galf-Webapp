/**
 * HTTP layer. Plain node:http with a small router that gives the client the
 * behaviour it relies on: 404 vs 405, <path:name> and <int:id> converters, jsonify output, static
 * file headers, gzip and asset caching.
 */
import fs from "node:fs";
import http from "node:http";
import { stripTypeScriptTypes } from "node:module";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { ClientError, GolfBackend, SETTINGS_KEYS, truthy } from "./backend.js";
import type { DB } from "./db.js";
import { asText } from "./num.js";
import { ImageError, LLMError, LLMScorecardOCR } from "./ocr-llm.js";
import { generateScorecardData } from "./scorecard.js";
import type { JsonObj } from "./types.js";

const OCR_KEYS = ["ocr_llm_url", "ocr_llm_model", "ocr_llm_api_key", "ocr_llm_verified"];

export interface AppOptions {
  appDir: string;
  db: DB;
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

class Res {
  headers: Record<string, string> = {};
  constructor(
    public status: number,
    public body: Buffer,
    contentType: string,
  ) {
    this.headers["Content-Type"] = contentType;
  }
  get mimetype(): string {
    return (this.headers["Content-Type"] as string).split(";")[0]?.trim() ?? "";
  }
}

function json(v: unknown, status = 200): Res {
  return new Res(status, Buffer.from(JSON.stringify(v), "utf8"), "application/json");
}

const NOT_FOUND_HTML =
  "<!doctype html>\n<html lang=en>\n<title>404 Not Found</title>\n<h1>Not Found</h1>\n" +
  "<p>The requested URL was not found on the server. If you entered the URL manually please check your spelling and try again.</p>\n";
const METHOD_NOT_ALLOWED_HTML =
  "<!doctype html>\n<html lang=en>\n<title>405 Method Not Allowed</title>\n<h1>Method Not Allowed</h1>\n" +
  "<p>The method is not allowed for the requested URL.</p>\n";
const SERVER_ERROR_HTML =
  "<!doctype html>\n<html lang=en>\n<title>500 Internal Server Error</title>\n<h1>Internal Server Error</h1>\n" +
  "<p>The server encountered an internal error and was unable to complete your request. Either the server is overloaded or there is an error in the application.</p>\n";

const html = (status: number, body: string) => new Res(status, Buffer.from(body, "utf8"), "text/html; charset=utf-8");
const notFound = () => html(404, NOT_FOUND_HTML);

/** Thrown to short-circuit a handler with a ready response (like an HTTP abort). */
class Abort {
  constructor(public readonly res: Res) {}
}

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

class Req {
  constructor(
    public readonly method: string,
    public readonly path: string,
    public readonly query: URLSearchParams,
    public readonly headers: http.IncomingHttpHeaders,
    public readonly raw: Buffer,
  ) {}

  /** request.get_json(silent=True) must be a dict, else 400. */
  jsonBody(): JsonObj {
    const ct = (String(this.headers["content-type"] ?? "").split(";")[0] ?? "").trim().toLowerCase();
    const isJson = ct === "application/json" || (ct.startsWith("application/") && ct.endsWith("+json"));
    let data: unknown = null;
    if (isJson) {
      try {
        data = parseLenientJson(this.raw.toString("utf8"));
      } catch {
        data = null;
      }
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Abort(json({ ok: false, error: "Expected a JSON object" }, 400));
    }
    return data as JsonObj;
  }
}

/** Like JSON.parse, but also accepts bare NaN / Infinity / -Infinity. */
function parseLenientJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    if (!/NaN|Infinity/.test(text)) throw e;
    // Replace bare NaN/Infinity tokens outside strings with sentinels.
    const marked = text.replace(/("(?:[^"\\]|\\.)*")|(-?Infinity|NaN)/g, (_m, str, tok) =>
      str ? str : `{"__nonfinite__":"${tok}"}`,
    );
    return JSON.parse(marked, (_k, v) =>
      v && typeof v === "object" && "__nonfinite__" in v
        ? Number(v.__nonfinite__ === "NaN" ? NaN : v.__nonfinite__)
        : v,
    );
  }
}

// ---------------------------------------------------------------------------
// Router (static path parts beat converters; a matching
// path with the wrong method is a 405)
// ---------------------------------------------------------------------------

type Params = Record<"name" | "filename" | "round_id" | "session_id", string>;
type Handler = (req: Req, params: Params) => Res | Promise<Res>;
interface Route {
  re: RegExp;
  keys: string[];
  methods: Set<string>;
  handler: Handler;
  weight: number;
}

function compile(rule: string): { re: RegExp; keys: string[]; weight: number } {
  const keys: string[] = [];
  let weight = 0;
  const src = rule.replace(/<(?:(int|path):)?(\w+)>|[^<]+/g, (m, conv, key) => {
    if (!key) {
      weight += 100 * m.length;
      return m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    keys.push(key);
    if (conv === "int") {
      weight += 10;
      return "(\\d+)";
    }
    if (conv === "path") {
      weight += 1;
      return "(.+)";
    }
    weight += 5;
    return "([^/]+)";
  });
  return { re: new RegExp(`^${src}$`), keys, weight };
}

class Router {
  private routes: Route[] = [];
  add(methods: string[], rule: string, handler: Handler): void {
    const { re, keys, weight } = compile(rule);
    const m = new Set(methods);
    if (m.has("GET")) m.add("HEAD");
    this.routes.push({ re, keys, methods: m, handler, weight });
    this.routes.sort((a, b) => b.weight - a.weight);
  }
  match(method: string, p: string): { handler: Handler; params: Params } | "405" | null {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.re.exec(p);
      if (!m) continue;
      if (!r.methods.has(method)) {
        pathMatched = true;
        continue;
      }
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => (params[k] = m[i + 1] as string));
      return { handler: r.handler, params: params as Params };
    }
    return pathMatched ? "405" : null;
  }
}

// ---------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------

const MIME: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/vnd.microsoft.icon",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

function sendFile(req: Req, dir: string, name: string, mimetype?: string): Res {
  // safe_join: no absolute paths, no "..", stay inside dir
  const parts = name.split("/");
  if (name.startsWith("/") || parts.some((p) => p === ".." || p === "")) return notFound();
  const full = path.join(dir, ...parts);
  if (!full.startsWith(dir + path.sep)) return notFound();
  let st: fs.Stats;
  try {
    st = fs.statSync(full);
    if (!st.isFile()) return notFound();
  } catch {
    return notFound();
  }
  const ext = path.extname(full).toLowerCase();
  const type = mimetype ?? MIME[ext] ?? "application/octet-stream";
  return sendBody(req, () => fs.readFileSync(full), st.mtimeMs, st.size, type, path.basename(full));
}

/** Conditional-GET response (ETag / Last-Modified / 304), shared by files and generated assets. */
function sendBody(req: Req, read: () => Buffer, mtimeMs: number, size: number, type: string, filename: string): Res {
  const etag = `"${mtimeMs / 1000}-${size}"`;
  const lastModified = new Date(Math.floor(mtimeMs / 1000) * 1000).toUTCString();
  const inm = req.headers["if-none-match"];
  const ims = req.headers["if-modified-since"];
  const notModified =
    (inm !== undefined && inm.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)) ||
    (inm === undefined && ims !== undefined && Date.parse(ims) >= Math.floor(mtimeMs / 1000) * 1000);
  const res = new Res(notModified ? 304 : 200, notModified ? Buffer.alloc(0) : read(), type);
  res.headers["Content-Disposition"] = `inline; filename=${filename}`;
  res.headers["Cache-Control"] = "no-cache";
  res.headers["ETag"] = etag;
  res.headers["Last-Modified"] = lastModified;
  return res;
}

// ---------------------------------------------------------------------------
// Client script: client/app.ts served as /static/app.js, types stripped in
// memory (no build step, no app.js on disk). Types are replaced by
// whitespace, so line/column positions match the .ts source. Re-stripped
// only when the source mtime changes.
// ---------------------------------------------------------------------------

function clientScript(appDir: string) {
  const src = path.join(appDir, "client", "app.ts");
  let cache: { mtimeMs: number; body: Buffer } | null = null;
  const mtimeMs = () => fs.statSync(src).mtimeMs;
  const get = () => {
    const m = mtimeMs();
    if (cache?.mtimeMs !== m) {
      const js = stripTypeScriptTypes(fs.readFileSync(src, "utf8"), { mode: "strip" });
      cache = { mtimeMs: m, body: Buffer.from(js, "utf8") };
    }
    return cache;
  };
  return {
    mtimeMs,
    send(req: Req): Res {
      const { mtimeMs: m, body } = get();
      return sendBody(req, () => body, m, body.length, MIME[".js"] as string, "app.js");
    },
  };
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

const GZIP_TYPES = new Set([
  "text/html",
  "text/css",
  "text/plain",
  "text/javascript",
  "application/javascript",
  "application/json",
]);

export function createApp({ appDir, db }: AppOptions): http.Server {
  const staticDir = path.join(appDir, "templates", "static");
  const backend = new GolfBackend(db);
  const router = new Router();

  const client = clientScript(appDir);
  client.mtimeMs(); // fail at startup, not on first request, if client/app.ts is missing

  const assetVersion = () =>
    Math.trunc(Math.max(client.mtimeMs(), fs.statSync(path.join(staticDir, "app.css")).mtimeMs) / 1000);

  const ocrReady = () => {
    const p = backend.userPrefs;
    return truthy(p.ocr_llm_url) && truthy(p.ocr_llm_model) && truthy(p.ocr_llm_verified);
  };

  /** Prefs for the client: API key replaced by a set/unset flag. */
  const publicPrefs = () => {
    const p: JsonObj = { ...backend.userPrefs };
    const key = "ocr_llm_api_key" in p ? p.ocr_llm_api_key : "";
    delete p.ocr_llm_api_key;
    p.ocr_llm_api_key_set = truthy(key);
    p.ocr_llm_ready = ocrReady();
    return p;
  };

  const clientErr = (e: unknown) => {
    if (e instanceof ClientError) return json({ ok: false, error: e.message }, 400);
    throw e;
  };

  // --- shell ---
  router.add(["GET"], "/", () => {
    let tpl = fs.readFileSync(path.join(appDir, "templates", "index.html"), "utf8");
    if (tpl.endsWith("\n")) tpl = tpl.slice(0, -1); // the template renders without its trailing newline
    const body = tpl.replace(/\{\{\s*v\s*\}\}/g, String(assetVersion()));
    return new Res(200, Buffer.from(body, "utf8"), "text/html; charset=utf-8");
  });
  router.add(["GET"], "/static/app.js", (req) => client.send(req)); // static part beats <path:>
  router.add(["GET"], "/static/<path:filename>", (req, { filename }) => sendFile(req, staticDir, filename));
  for (const p of ["/favicon.ico", "/galf.ico"]) {
    router.add(["GET"], p, (req) => sendFile(req, staticDir, "galf.ico", "image/x-icon"));
  }
  for (const p of ["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"]) {
    router.add(["GET"], p, (req) => sendFile(req, staticDir, "galf.png", "image/png"));
  }

  // --- courses ---
  router.add(["GET"], "/api/courses", () => json(backend.getCourses()));
  router.add(["POST"], "/api/courses", (req) => {
    const data = req.jsonBody();
    try {
      backend.addCourse(data);
    } catch (e) {
      return clientErr(e);
    }
    return json({ ok: true });
  });
  // <path:name>: combo courses like "Dye / Hills" contain a slash
  router.add(["PUT"], "/api/courses/<path:name>", (req, { name }) => {
    const data = req.jsonBody();
    try {
      backend.updateCourse(name, data);
    } catch (e) {
      return clientErr(e);
    }
    return json({ ok: true });
  });
  router.add(["DELETE"], "/api/courses/<path:name>", (_req, { name }) => {
    backend.deleteCourse(name);
    return json({ ok: true });
  });
  router.add(["POST"], "/api/courses/scan", async (req) => {
    if (!truthy("ocr_enabled" in backend.userPrefs ? backend.userPrefs.ocr_enabled : true)) {
      return json({ ok: false, error: "Scorecard OCR is disabled in Settings" }, 403);
    }
    if (!ocrReady()) {
      return json(
        {
          ok: false,
          error: "Scan LLM not set up",
          tip: "Open Settings → Scan LLM, enter the server URL and model, and tap Test Connection.",
        },
        409,
      );
    }
    const image = await uploadedFile(req, "image");
    if (!image) return json({ error: "No image uploaded" }, 400);
    if (!image.length) return json({ error: "Empty image file" }, 400);
    try {
      const p = backend.userPrefs;
      const client = new LLMScorecardOCR(p.ocr_llm_url, p.ocr_llm_model, p.ocr_llm_api_key || "");
      return json(await client.processImage(image));
    } catch (e) {
      if (e instanceof ImageError) {
        return json(
          { error: "Could not read image", tip: "Try better lighting or a flatter angle", detail: e.message },
          400,
        );
      }
      if (e instanceof LLMError) {
        process.stderr.write(`[galf] LLM scan failed: ${e.message}\n`);
        return json(
          {
            error: "Scan failed",
            tip:
              "Could not get a result from the vision LLM. Check that the " +
              "LLM server is up and the Scan LLM settings are correct, then try again, " +
              "or enter the course by hand.",
            detail: e.message,
          },
          503,
        );
      }
      throw e;
    }
  });

  // --- rounds ---
  router.add(["GET"], "/api/rounds", (req) => json(backend.getFilteredRounds(req.query.get("round_type") ?? "all")));
  router.add(["POST"], "/api/rounds", (req) => {
    const data = req.jsonBody();
    try {
      backend.addRound(data);
    } catch (e) {
      return clientErr(e);
    }
    return json({ ok: true });
  });
  router.add(["DELETE"], "/api/rounds/<int:round_id>", (_req, { round_id }) => {
    backend.deleteRound(parseInt(round_id, 10));
    return json({ ok: true });
  });
  router.add(["GET"], "/api/rounds/<int:round_id>/scorecard", (_req, { round_id }) => {
    const r = backend.getRoundById(parseInt(round_id, 10));
    if (r) return json(generateScorecardData(r, backend.getCourseByName(r.course_name)));
    return json({ error: "Not found" }, 404);
  });

  // --- clubs ---
  router.add(["GET"], "/api/clubs", () => json(backend.getClubsSortedByDistance()));
  router.add(["POST"], "/api/clubs", (req) => json({ ok: backend.addClub(req.jsonBody()) }));
  router.add(["PUT"], "/api/clubs/<path:name>", (req, { name }) =>
    json({ ok: backend.updateClub(name, req.jsonBody()) }),
  );
  router.add(["DELETE"], "/api/clubs/<path:name>", (_req, { name }) => {
    backend.deleteClub(name);
    return json({ ok: true });
  });

  // --- stats ---
  router.add(["GET"], "/api/stats/club-analytics", () => json(backend.getClubAnalytics()));
  router.add(["GET"], "/api/stats/bundle", () => json(backend.getStatsBundle()));
  router.add(["GET"], "/api/home", () => json(backend.getHomeBundle()));

  // --- training ---
  router.add(["GET"], "/api/training", () => json(backend.getTrainingSessions()));
  router.add(["POST"], "/api/training", (req) => json(backend.addTrainingSession(req.jsonBody())));
  router.add(["DELETE"], "/api/training/<int:session_id>", (_req, { session_id }) =>
    json({ ok: backend.deleteTrainingSession(parseInt(session_id, 10)) }),
  );
  router.add(["GET"], "/api/training/template", () => json(backend.getAdaptiveDrillTemplate()));

  // --- prefs ---
  router.add(["GET"], "/api/prefs", () => json(publicPrefs()));
  router.add(["PUT"], "/api/prefs", (req) => {
    const data = req.jsonBody();
    // Only these keys persist — reject the rest loudly. Scan LLM keys are
    // excluded: they're saved only by a passing /api/ocr/test.
    const allowed = new Set(["entry_mode", "preferred_tee", ...SETTINGS_KEYS.filter((k) => !OCR_KEYS.includes(k))]);
    const unknown = Object.keys(data)
      .filter((k) => !allowed.has(k))
      .sort();
    if (unknown.length) return json({ ok: false, error: `Unknown pref keys: ${unknown.join(", ")}` }, 400);
    Object.assign(backend.userPrefs, data);
    backend.saveUserPrefs();
    return json({ ok: true, prefs: publicPrefs() });
  });

  /**
   * Test the scan LLM with the given settings; save them only on success.
   * Body: url, model, api_key (blank = keep the saved key), clear_key (bool).
   */
  router.add(["POST"], "/api/ocr/test", async (req) => {
    const data = req.jsonBody();
    const str = (v: unknown) => asText(truthy(v) ? v : "").trim();
    const url = str(data.url);
    const model = str(data.model);
    if (!url || !model) return json({ ok: false, error: "Enter both a Base URL and a model." }, 400);
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      return json({ ok: false, error: "Base URL must start with http:// or https://" }, 400);
    }
    let key = str(data.api_key);
    if (!key && !truthy(data.clear_key)) key = backend.userPrefs.ocr_llm_api_key ?? "";
    const result: JsonObj = await new LLMScorecardOCR(url, model, key).check();
    if (truthy(result.ok)) {
      Object.assign(backend.userPrefs, {
        ocr_llm_url: url,
        ocr_llm_model: model,
        ocr_llm_api_key: key,
        ocr_llm_verified: true,
      });
      backend.saveUserPrefs();
    }
    result.prefs = publicPrefs();
    return json(result);
  });

  router.add(["GET"], "/api/manual", () => {
    const text = fs.readFileSync(path.join(appDir, "MANUAL.md"));
    return new Res(200, text, "text/plain; charset=utf-8");
  });

  // -------------------------------------------------------------------------
  // Dispatch + after_request (asset caching, gzip)
  // -------------------------------------------------------------------------

  async function dispatch(req: Req): Promise<Res> {
    const m = router.match(req.method, req.path);
    if (m === null) return notFound();
    if (m === "405") return html(405, METHOD_NOT_ALLOWED_HTML);
    try {
      return await m.handler(req, m.params);
    } catch (e) {
      if (e instanceof Abort) return e.res;
      process.stderr.write(
        `[galf] ${req.method} ${req.path} failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`,
      );
      return html(500, SERVER_ERROR_HTML);
    }
  }

  function perfHeaders(req: Req, res: Res): void {
    if (req.path.startsWith("/static/") && req.query.get("v")) {
      res.headers["Cache-Control"] = "public, max-age=31536000, immutable";
    }
    const accept = String(req.headers["accept-encoding"] ?? "").toLowerCase();
    if (
      res.status === 200 &&
      GZIP_TYPES.has(res.mimetype) &&
      !res.headers["Content-Encoding"] &&
      accept.includes("gzip")
    ) {
      if (res.body.length >= 1024) {
        res.body = zlib.gzipSync(res.body, { level: 6 });
        res.headers["Content-Encoding"] = "gzip";
        const etag = res.headers["ETag"];
        if (etag && !etag.startsWith("W/")) res.headers["ETag"] = "W/" + etag;
      }
      res.headers["Vary"] = res.headers["Vary"] ? `${res.headers["Vary"]}, Accept-Encoding` : "Accept-Encoding";
    }
  }

  return http.createServer(async (inc, out) => {
    try {
      const chunks: Buffer[] = [];
      for await (const c of inc) chunks.push(c as Buffer);
      const url = new URL(inc.url ?? "/", "http://localhost");
      let p: string;
      try {
        // route on the percent-decoded path (so %2F becomes "/")
        p = decodeURIComponent(url.pathname);
      } catch {
        p = url.pathname;
      }
      const method = (inc.method ?? "GET").toUpperCase();
      const req = new Req(method, p, url.searchParams, inc.headers, Buffer.concat(chunks));
      const res = await dispatch(req);
      perfHeaders(req, res);
      res.headers["Content-Length"] = String(res.body.length);
      out.writeHead(res.status, res.headers);
      out.end(method === "HEAD" ? undefined : res.body);
    } catch (e) {
      process.stderr.write(`[galf] request failed: ${String(e)}\n`);
      if (!out.headersSent) out.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
      out.end(SERVER_ERROR_HTML);
    }
  });
}

/** request.files[field] -> bytes, or null when no file part was sent. */
async function uploadedFile(req: Req, field: string): Promise<Buffer | null> {
  const ct = String(req.headers["content-type"] ?? "");
  if (!ct.toLowerCase().startsWith("multipart/form-data")) return null;
  try {
    const form = await new Request("http://localhost/", {
      method: "POST",
      headers: { "content-type": ct },
      body: new Uint8Array(req.raw),
    }).formData();
    const f = form.get(field);
    if (!f || typeof f === "string") return null;
    return Buffer.from(await f.arrayBuffer());
  } catch {
    return null;
  }
}

/** Best-effort LAN address for the startup banner. */
export function localIp(): string {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === "IPv4" && !a.internal) return a.address;
  }
  return "127.0.0.1";
}
