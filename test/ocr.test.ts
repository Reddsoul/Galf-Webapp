/**
 * Scan LLM client and the two routes that use it. No network: the LLM is a
 * stubbed fetch; calls to the test app itself pass through.
 */
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ImageError, LLMError, LLMScorecardOCR } from "../server/ocr-llm.js";
import { startServer, type TestServer } from "./helpers/server.js";

const realFetch = globalThis.fetch;
type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
const llmCalls: { url: string; body: any }[] = [];

/** Replace fetch for non-local URLs only (the app under test is on 127.0.0.1). */
function stubLLM(handler: Handler) {
  llmCalls.length = 0;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("http://127.0.0.1")) return realFetch(input as string, init);
    llmCalls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Promise.resolve(handler(url, init));
  });
}
const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const chat = (content: string) => jsonRes({ choices: [{ message: { content } }] });
afterEach(() => vi.unstubAllGlobals());

const card = {
  course_name: " Pine Valley ",
  club_name: "PV",
  pars: [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5],
  handicaps: [7, 15, 17, 1, 9, 5, 13, 11, 3, 8, 16, 18, 2, 10, 6, 14, 12, 4],
  tee_boxes: [{ label: "Blue", color: "blue", rating: 72.4, slope: 130, yardages: [400, 410, 180] }],
};

async function png() {
  return sharp({ create: { width: 60, height: 40, channels: 3, background: "#ffffff" } })
    .png()
    .toBuffer();
}

describe("LLMScorecardOCR.parseJsonBlock", () => {
  it("extracts JSON from fences and surrounding prose", () => {
    expect(LLMScorecardOCR.parseJsonBlock('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(LLMScorecardOCR.parseJsonBlock('Here you go: {"a":{"b":2}} hope that helps')).toEqual({ a: { b: 2 } });
  });
  it("throws LLMError on no JSON or invalid JSON", () => {
    expect(() => LLMScorecardOCR.parseJsonBlock("no braces here")).toThrow(LLMError);
    expect(() => LLMScorecardOCR.parseJsonBlock("{not: json}")).toThrow(/invalid JSON/);
  });
});

describe("LLMScorecardOCR.coerce", () => {
  it("normalises a clean card", () => {
    expect(LLMScorecardOCR.coerce(card)).toMatchSnapshot();
  });
  it("forces messy model output into the schema", () => {
    const messy = {
      course_name: "",
      pars: ["4", 9, 3.7, null, "x", 5, 4, 3, 4, 5, null, null],
      handicaps: [1, 1, 30, "2"],
      tee_boxes: [
        "junk",
        { color: "chartreuse", label: "", rating: 99, slope: 20, yardages: [10, "500"] },
        { color: "RED", rating: "68.5", slope: "118" },
        { label: "", color: "" },
      ],
    };
    expect(LLMScorecardOCR.coerce(messy)).toMatchSnapshot();
  });
  it("keeps hole positions, trims trailing blanks, flags nine-hole cards", () => {
    const out = LLMScorecardOCR.coerce({ pars: [4, null, 3, null, null] }) as {
      pars: unknown[];
      nine_hole_card: boolean;
    };
    expect(out.pars).toEqual([4, null, 3]);
    expect(out.nine_hole_card).toBe(true);
    expect(
      (LLMScorecardOCR.coerce({ nine_hole_card: 1, pars: [] }) as { nine_hole_card: boolean }).nine_hole_card,
    ).toBe(true);
  });
  it.each([null, [], "x", 5])("non-object output %j becomes an empty card", (raw) => {
    expect(LLMScorecardOCR.coerce(raw)).toEqual({
      course_name: null,
      club_name: null,
      nine_hole_card: false,
      tee_boxes: [],
      pars: [],
      handicaps: [],
    });
  });
});

describe("LLMScorecardOCR constructor", () => {
  it("requires url and model", () => {
    expect(() => new LLMScorecardOCR("", "m")).toThrow(ImageError);
    expect(() => new LLMScorecardOCR("http://x", " ")).toThrow(ImageError);
  });
  it("expands a bare /v1 base and detects Ollama native", () => {
    expect(new LLMScorecardOCR("http://h:1/v1/", "m").url).toBe("http://h:1/v1/chat/completions");
    expect(new LLMScorecardOCR("http://h:1/api/chat", "m").nativeOllama).toBe(true);
    expect(new LLMScorecardOCR("http://h:1/v1", "m").nativeOllama).toBe(false);
  });
});

describe("LLMScorecardOCR.check", () => {
  it("ok when the model is listed (OpenAI-compatible)", async () => {
    stubLLM(() => jsonRes({ data: [{ id: "vision-1" }, { id: "other" }] }));
    const r = await new LLMScorecardOCR("http://llm/v1", "vision-1", "k").check();
    expect(r).toEqual({ ok: true, models: ["vision-1", "other"] });
    expect(llmCalls[0]?.url).toBe("http://llm/v1/models");
  });
  it("Ollama native lists /api/tags", async () => {
    stubLLM(() => jsonRes({ models: [{ name: "llava" }] }));
    expect(await new LLMScorecardOCR("http://o:11434/api/chat", "llava").check()).toEqual({
      ok: true,
      models: ["llava"],
    });
    expect(llmCalls[0]?.url).toBe("http://o:11434/api/tags");
  });
  it("reports a missing model, an HTTP error and an unreachable server", async () => {
    stubLLM(() => jsonRes({ data: [{ id: "a" }] }));
    expect(await new LLMScorecardOCR("http://llm/v1", "b").check()).toMatchObject({ ok: false, models: ["a"] });
    stubLLM(() => jsonRes({}, 401));
    expect(await new LLMScorecardOCR("http://llm/v1", "b").check()).toEqual({
      ok: false,
      error: "HTTP 401 from http://llm/v1/models",
    });
    stubLLM(() => {
      throw new Error("boom");
    });
    expect(await new LLMScorecardOCR("http://llm/v1", "b").check()).toMatchObject({
      ok: false,
      error: expect.stringContaining("Unreachable"),
    });
  });
});

describe("LLMScorecardOCR.processImage", () => {
  it("OpenAI-compatible: sends the image and coerces the reply", async () => {
    stubLLM(() => chat(`\`\`\`json\n${JSON.stringify(card)}\n\`\`\``));
    const out = await new LLMScorecardOCR("http://llm/v1", "m", "key").processImage(await png());
    expect(out).toMatchObject({ course_name: "Pine Valley", nine_hole_card: false });
    const body = llmCalls[0]?.body;
    expect(body.model).toBe("m");
    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.messages[0].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
  });
  it("Ollama native: images array and message.content", async () => {
    stubLLM(() => jsonRes({ message: { content: JSON.stringify(card) } }));
    await new LLMScorecardOCR("http://o/api/chat", "m").processImage(await png());
    expect(llmCalls[0]?.body.messages[0].images).toHaveLength(1);
    expect(llmCalls[0]?.body.keep_alive).toBe("0");
  });
  it("retries once without response_format/chat_template_kwargs on HTTP 400", async () => {
    let n = 0;
    stubLLM(() => (++n === 1 ? jsonRes({}, 400) : chat(JSON.stringify(card))));
    await new LLMScorecardOCR("http://llm/v1", "m").processImage(await png());
    expect(llmCalls).toHaveLength(2);
    expect(llmCalls[0]?.body).toHaveProperty("response_format");
    expect(llmCalls[1]?.body).not.toHaveProperty("response_format");
    expect(llmCalls[1]?.body).not.toHaveProperty("chat_template_kwargs");
  });
  it("wraps failures as LLMError", async () => {
    const ocr = () => new LLMScorecardOCR("http://llm/v1", "m");
    stubLLM(() => jsonRes({}, 500));
    await expect(ocr().processImage(await png())).rejects.toThrow(/LLM request failed/);
    stubLLM(() => {
      throw new Error("down");
    });
    await expect(ocr().processImage(await png())).rejects.toThrow(/unreachable/);
    stubLLM(() => jsonRes({ nope: 1 }));
    await expect(ocr().processImage(await png())).rejects.toThrow(/Unexpected LLM response shape/);
    stubLLM(() => chat(""));
    await expect(ocr().processImage(await png())).rejects.toThrow(/empty content/);
    stubLLM(() => chat("sorry, cannot read"));
    await expect(ocr().processImage(await png())).rejects.toThrow(/no JSON/);
  });
  it("rejects bytes that are not an image", async () => {
    stubLLM(() => chat("{}"));
    await expect(new LLMScorecardOCR("http://llm/v1", "m").processImage(Buffer.from("not an image"))).rejects.toThrow(
      ImageError,
    );
  });
});

describe("scan routes", () => {
  let app: TestServer;
  beforeAll(async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    app = await startServer();
  });
  afterAll(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  const upload = async (bytes: Buffer | null, name = "image") => {
    const form = new FormData();
    if (bytes) form.append(name, new Blob([new Uint8Array(bytes)], { type: "image/png" }), "card.png");
    const res = await app.req("POST", "/api/courses/scan", undefined, { body: form });
    return { status: res.status, body: await res.json() };
  };

  it("/api/ocr/test validates input", async () => {
    expect(await app.json("POST", "/api/ocr/test", {})).toMatchObject({ status: 400, body: { ok: false } });
    expect((await app.json("POST", "/api/ocr/test", { url: "ftp://x", model: "m" })).body.error).toMatch(/http/);
  });

  it("scan is refused until the LLM is set up (409) and when disabled (403)", async () => {
    expect(await upload(await png())).toMatchObject({ status: 409, body: { error: "Scan LLM not set up" } });
    await app.json("PUT", "/api/prefs", { ocr_enabled: false });
    expect(await upload(await png())).toMatchObject({ status: 403 });
    await app.json("PUT", "/api/prefs", { ocr_enabled: true });
  });

  it("a failing test does not save; a passing test saves and hides the key", async () => {
    stubLLM(() => jsonRes({ data: [{ id: "other" }] }));
    const bad = await app.json("POST", "/api/ocr/test", { url: "http://llm/v1", model: "m", api_key: "sekret" });
    expect(bad.body).toMatchObject({ ok: false });
    expect((await app.json("GET", "/api/prefs")).body.ocr_llm_ready).toBe(false);

    stubLLM(() => jsonRes({ data: [{ id: "m" }] }));
    const good = await app.json("POST", "/api/ocr/test", { url: "http://llm/v1", model: "m", api_key: "sekret" });
    expect(good.body).toMatchObject({ ok: true, prefs: { ocr_llm_ready: true, ocr_llm_api_key_set: true } });
    expect(JSON.stringify(good.body)).not.toContain("sekret");
    expect(JSON.stringify((await app.json("GET", "/api/prefs")).body)).not.toContain("sekret");
  });

  it("scan: no image 400, empty image 400, success 200, unreadable 400, LLM down 503", async () => {
    expect(await upload(null)).toMatchObject({ status: 400, body: { error: "No image uploaded" } });
    expect(await upload(Buffer.alloc(0))).toMatchObject({ status: 400, body: { error: "Empty image file" } });

    stubLLM(() => chat(JSON.stringify(card)));
    const ok = await upload(await png());
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ course_name: "Pine Valley" });
    expect(llmCalls[0]?.body).toBeDefined();

    expect(await upload(Buffer.from("not an image"))).toMatchObject({
      status: 400,
      body: { error: "Could not read image" },
    });

    stubLLM(() => jsonRes({}, 500));
    expect(await upload(await png())).toMatchObject({ status: 503, body: { error: "Scan failed" } });
  });
});
