/**
 * Scorecard extraction via a vision LLM (port of the original ocr_llm.py).
 *
 * Talks to any OpenAI-compatible chat endpoint — llama.cpp (llama-server),
 * Ollama, LM Studio, vLLM — or Ollama's native /api/chat, so the model runs
 * on your own hardware (the Spark LLM server), never on the NAS.
 *
 * Server, model and API key come from Settings -> Scan LLM (saved only after
 * Test Connection succeeds). There are no defaults.
 *
 * URL formats, detected from the path:
 *   - OpenAI-compatible: base URL ending in /v1 (".../chat/completions" is
 *     appended) or the full /v1/chat/completions URL.
 *   - Ollama native: http://host:11434/api/chat (supports keep_alive).
 *
 * Tuning env vars:
 *   OCR_LLM_DEBUG       "1" logs the raw model output to stderr.
 *   OCR_LLM_THINKING    "1" lets reasoning models think before answering.
 *                       Default "0" = thinking off via
 *                       chat_template_kwargs.enable_thinking.
 *   OCR_LLM_TIMEOUT     Request timeout in seconds. Default: 180.
 *   OCR_LLM_KEEP_ALIVE  Ollama native only. Default "0" = unload immediately.
 *
 * processImage() throws ImageError for an undecodable image and LLMError when
 * the endpoint is unreachable or returns unusable output.
 */
import sharp from "sharp";
import { F, PyFloat, capitalize, pyStr } from "./pycompat.js";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Bad input image (Python ValueError). */
export class ImageError extends Error {}
/** Endpoint unreachable / unusable output (Python RuntimeError). */
export class LLMError extends Error {}

class HTTPStatusError extends Error {
  constructor(
    public readonly code: number,
    public readonly reason: string,
  ) {
    super(`HTTP Error ${code}: ${reason}`);
  }
}

export const PROMPT = `You are reading a photo of a golf scorecard. Extract its data as JSON.

Return ONLY a JSON object, no prose, matching exactly this schema:
{
  "course_name": string or null,   // course name (e.g. "Lakeside Course"); null if absent
  "club_name": string or null,     // club/facility name if distinct from course name
  "nine_hole_card": boolean,       // true if the card covers only 9 holes
  "pars": [int or null, ...],      // par per hole in hole order (9 or 18 values, each 3-6)
  "handicaps": [int, ...],         // stroke index / HDCP per hole (1-18), [] if absent
  "tee_boxes": [
    {
      "label": string,             // tee name EXACTLY as printed (e.g. "Black", "Championship", "Blue/White")
      "color": string or null,     // canonical color: Black/Blue/White/Yellow/Red/Gold/Green/Silver
      "rating": float or null,     // course rating (55.0-82.0)
      "slope": int or null,        // slope (55-155)
      "yardages": [int or null, ...] // yards per hole in hole order, null for an unreadable hole
    }
  ]
}

Rules:
- Include EVERY tee row printed on the card — every row of yardages is its own tee box, even if it has no rating/slope. Combo tees (e.g. "Blue/White"), forward/ladies tees and junior tees are separate entries. Cards commonly have 4-8 tee rows; count them before answering.
- Each tee box must have its own distinct label. Do not merge two rows into one.
- PAR row: the row labelled "Par" (or "Men's Par"). Do NOT confuse it with the Handicap/HCP/Stroke Index row (values 1-18) or a yardage row. If there are separate men's and ladies' par rows, use the men's. Pars are almost always 3, 4 or 5 and an 18-hole total is usually 68-73 — check the OUT/IN totals against your values.
- Ratings/slopes may sit next to the tee name, in a separate side table, or in a footer, often as "71.4/128" or under headers like "R/S", "Rating/Slope", "CR/SL". Match them to the right tee.
- Ladies/forward tees often have separate ratings — use the men's rating unless only one is printed.
- Hole order: 1..9 then 10..18. Front and back nine are often separate tables — concatenate them.
- Do NOT include OUT/IN/TOT column values in pars, handicaps, or yardages.
- HANDICAPS: the row labelled "Handicap", "HCP", "HDCP" or "Stroke Index" (each value 1-18, no repeats on an 18-hole card). If there are separate men's and ladies' handicap rows, use the men's.
- Ratings often appear as "71.4/128" (rating/slope) near the tee name or in a side table.
- If a single value is unreadable, put null in that hole's position — never skip it, or every later hole shifts. Use [] only if the whole row is unreadable.
- Never invent values. Missing is better than wrong.`;

const COLORS = ["Black", "Blue", "White", "Yellow", "Red", "Gold", "Green", "Silver"];

export class LLMScorecardOCR {
  readonly url: string;
  readonly model: string;
  readonly apiKey: string;
  readonly thinking: boolean;
  readonly debug: boolean;
  readonly timeout: number;
  readonly keepAlive: string;
  readonly nativeOllama: boolean;

  constructor(url: string | null | undefined, model: string | null | undefined, apiKey = "") {
    let u = (url || "").trim().replace(/\/+$/, "");
    const m = (model || "").trim();
    if (!u || !m) throw new ImageError("Scan LLM not configured: URL and model are required");
    // Accept a bare OpenAI-style base URL (".../v1").
    if (u.endsWith("/v1")) u += "/chat/completions";
    this.url = u;
    this.model = m;
    this.apiKey = (apiKey || "").trim();
    this.thinking = (process.env.OCR_LLM_THINKING ?? "0") === "1";
    this.debug = (process.env.OCR_LLM_DEBUG ?? "0") === "1";
    this.timeout = parseInt(process.env.OCR_LLM_TIMEOUT ?? "180", 10);
    this.keepAlive = process.env.OCR_LLM_KEEP_ALIVE ?? "0";
    // Ollama native API supports keep_alive (load model per scan, unload
    // right after). OpenAI-compatible servers do not.
    this.nativeOllama = this.url.replace(/\/+$/, "").endsWith("/api/chat");
  }

  // ── Public ────────────────────────────────────────────────────────────

  async processImage(imageBytes: Buffer): Promise<Record<string, unknown>> {
    const [img, mime] = await LLMScorecardOCR.downscale(imageBytes);
    const b64 = img.toString("base64");

    let payload: Record<string, any>;
    if (this.nativeOllama) {
      payload = {
        model: this.model,
        stream: false,
        keep_alive: this.keepAlive,
        options: { temperature: 0 },
        messages: [{ role: "user", content: PROMPT, images: [b64] }],
      };
    } else {
      payload = {
        model: this.model,
        temperature: 0,
        // Headroom for reasoning models that think before the JSON.
        max_tokens: 8192,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: PROMPT },
              { type: "image_url", image_url: { url: `data:${mime};base64,${b64}` } },
            ],
          },
        ],
      };
      if (!this.thinking) payload.chat_template_kwargs = { enable_thinking: false };
    }

    let body: any;
    try {
      body = await this.post(payload);
    } catch (e) {
      if (e instanceof HTTPStatusError) {
        // Some servers reject response_format / chat_template_kwargs — retry
        // once without the optional extras.
        const optional = ["response_format", "chat_template_kwargs"];
        if (e.code === 400 && optional.some((k) => k in payload)) {
          for (const k of optional) delete payload[k];
          try {
            body = await this.post(payload);
          } catch (e2) {
            throw new LLMError(`LLM request failed (${this.url}): ${errText(e2)}`);
          }
        } else {
          throw new LLMError(`LLM request failed (${this.url}): ${e.message}`);
        }
      } else {
        throw new LLMError(`LLM endpoint unreachable (${this.url}): ${errText(e)}`);
      }
    }

    let text: unknown;
    try {
      text = this.nativeOllama ? body.message.content : body.choices[0].message.content;
      if (text === undefined) throw new Error("missing");
    } catch {
      throw new LLMError(`Unexpected LLM response shape: ${pyStr(body).slice(0, 300)}`);
    }
    if (!text) {
      // Reasoning models can burn max_tokens before writing the answer.
      throw new LLMError("LLM returned empty content (token limit hit?)");
    }
    if (this.debug) process.stderr.write(`[ocr_llm] raw model output:\n${text}\n`);
    const raw = LLMScorecardOCR.parseJsonBlock(String(text));
    return LLMScorecardOCR.coerce(raw);
  }

  /**
   * Probe the endpoint: list models and confirm ours is served.
   * (Ollama native has no /v1/models; it uses /api/tags.)
   */
  async check(): Promise<Record<string, unknown>> {
    let modelsUrl: string;
    let key: string;
    if (this.nativeOllama) {
      const base = this.url.slice(0, this.url.lastIndexOf("/api/chat"));
      modelsUrl = base + "/api/tags";
      key = "models";
    } else {
      const i = this.url.lastIndexOf("/chat/completions");
      modelsUrl = (i === -1 ? this.url : this.url.slice(0, i)) + "/models";
      key = "data";
    }
    const headers: Record<string, string> = {};
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    let body: any;
    try {
      const resp = await fetch(modelsUrl, { headers, signal: AbortSignal.timeout(10_000) });
      if (!resp.ok) return { ok: false, error: `HTTP ${resp.status} from ${modelsUrl}` };
      body = JSON.parse(await resp.text());
    } catch (e) {
      return { ok: false, error: `Unreachable: ${errText(e)}` };
    }
    const items: any[] = body && typeof body === "object" && !Array.isArray(body) ? body[key] || [] : [];
    const names = (Array.isArray(items) ? items : [])
      .filter((m) => m && typeof m === "object" && !Array.isArray(m))
      .map((m) => m.id || m.name || null);
    if (!names.includes(this.model)) {
      return { ok: false, models: names, error: `Server is up, but model "${this.model}" is not listed.` };
    }
    return { ok: true, models: names };
  }

  // ── Helpers ───────────────────────────────────────────────────────────

  private async post(payload: unknown): Promise<any> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    const resp = await fetch(this.url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeout * 1000),
    });
    if (!resp.ok) throw new HTTPStatusError(resp.status, resp.statusText);
    return JSON.parse(await resp.text());
  }

  /** Resize so the long side is at most 2048 px, re-encode as JPEG q88. */
  static async downscale(imageBytes: Buffer, longSide = 2048): Promise<[Buffer, string]> {
    let img: ReturnType<typeof sharp>;
    let w: number;
    let h: number;
    try {
      img = sharp(imageBytes, { failOn: "error" });
      const meta = await img.metadata();
      if (!meta.width || !meta.height) throw new Error("unknown size");
      w = meta.width;
      h = meta.height;
    } catch (e) {
      throw new ImageError(`Could not decode image: ${errText(e)}`);
    }
    // Pillow's convert("RGB") flattens alpha onto black and ignores EXIF
    // orientation; sharp does neither rotation unless asked.
    let pipeline = img.flatten({ background: "#000000" }).toColourspace("srgb");
    const scale = longSide / Math.max(w, h);
    if (scale < 1) {
      pipeline = pipeline.resize(Math.trunc(w * scale), Math.trunc(h * scale), { fit: "fill", kernel: "lanczos3" });
    }
    try {
      const out = await pipeline.jpeg({ quality: 88 }).toBuffer();
      return [out, "image/jpeg"];
    } catch (e) {
      throw new ImageError(`Could not decode image: ${errText(e)}`);
    }
  }

  /** Extract first JSON object from model output (tolerates code fences). */
  static parseJsonBlock(text: string): any {
    const t = text
      .trim()
      .replace(/^```(?:json)?|```$/gm, "")
      .trim();
    const start = t.indexOf("{");
    const end = t.lastIndexOf("}");
    if (start === -1 || end <= start) throw new LLMError(`LLM returned no JSON: ${t.slice(0, 200)}`);
    try {
      return JSON.parse(t.slice(start, end + 1));
    } catch (e) {
      throw new LLMError(`LLM returned invalid JSON: ${errText(e)}`);
    }
  }

  /** Force the model output into the schema the frontend expects. */
  static coerce(raw: any): Record<string, unknown> {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) raw = {};
    const pyInt = (v: unknown, lo: number, hi: number): number | null => {
      const n = toPyInt(v);
      return n !== null && n >= lo && n <= hi ? n : null;
    };
    const pyFloat = (v: unknown, lo: number, hi: number): PyFloat | null => {
      const f = toPyFloat(v);
      return f !== null && f >= lo && f <= hi ? F(f) : null;
    };
    // Keep hole positions: an unreadable hole stays null instead of being
    // dropped (dropping shifts every later hole by one).
    const positional = (vals: unknown, lo: number, hi: number): (number | null)[] => {
      const arr = iterable(vals);
      const out = arr.map((v) => pyInt(v, lo, hi)).slice(0, 18);
      while (out.length && out[out.length - 1] === null) out.pop();
      return out;
    };

    const pars = positional(raw.pars, 3, 6);
    // Positional like pars: an unreadable hole stays null so later holes keep
    // their index (the editor fills blanks only).
    const hcps = positional(raw.handicaps, 1, 18);

    const teeBoxes: Record<string, unknown>[] = [];
    for (const t of iterable(raw.tee_boxes)) {
      if (!t || typeof t !== "object" || Array.isArray(t)) continue;
      const tb = t as Record<string, unknown>;
      const label = pyStr(tb.label || "").trim();
      let color: string | null = capitalize(pyStr(tb.color || "").trim()) || null;
      if (!COLORS.includes(color as string)) color = null;
      const yardages = positional(tb.yardages, 50, 750);
      if (!label && !color) continue;
      teeBoxes.push({
        label: label || color,
        color,
        rating: pyFloat(tb.rating, 55.0, 82.0),
        slope: pyInt(tb.slope, 55, 155),
        yardages,
      });
    }

    const nine = Boolean(raw.nine_hole_card) || (pars.length > 0 && pars.length <= 9);
    return {
      course_name: raw.course_name ? pyStr(raw.course_name).trim() : null,
      club_name: raw.club_name ? pyStr(raw.club_name).trim() : null,
      nine_hole_card: nine,
      tee_boxes: teeBoxes,
      pars,
      handicaps: hcps,
    };
  }
}

/** Python iteration over a falsy-or-list value (`for v in (vals or [])`). */
function iterable(v: unknown): unknown[] {
  if (!v) return [];
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return [...v];
  if (typeof v === "object") return Object.keys(v as object);
  return [];
}

/** Python int(v) for JSON values; null where int() would raise. */
function toPyInt(v: unknown): number | null {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : null;
  if (typeof v === "string") {
    const m = /^\s*([+-]?\d+(?:_\d+)*)\s*$/.exec(v);
    return m ? parseInt(m[1].replace(/_/g, ""), 10) : null;
  }
  return null;
}

/** Python float(v) for JSON values; null where float() would raise. */
function toPyFloat(v: unknown): number | null {
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const s = v.trim().replace(/_/g, "");
    if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return parseFloat(s);
    if (/^[+-]?(inf|infinity|nan)$/i.test(s)) return s.toLowerCase().includes("nan") ? NaN : s.startsWith("-") ? -Infinity : Infinity;
    return null;
  }
  return null;
}

function errText(e: unknown): string {
  if (e instanceof Error) {
    const cause = (e as { cause?: unknown }).cause;
    if (e.name === "TimeoutError") return "timed out";
    if (cause instanceof Error) return cause.message;
    return e.message;
  }
  return String(e);
}
