/**
 * Fake vision-LLM server for the golden harness.
 *
 * OpenAI-compatible: GET /v1/models, POST /v1/chat/completions
 * Ollama native:     GET /api/tags,  POST /api/chat
 *
 * Behaviour is chosen by the model name:
 *   good           canned scorecard JSON (in a ```json fence)
 *   reject-extras  400 while response_format/chat_template_kwargs present
 *   fail500        HTTP 500
 *   empty          empty content
 *   prose          content with no JSON object
 *   badshape       body without choices/message
 *
 * GET /__last returns the last chat request (image replaced by its size).
 */
import http from "node:http";
import sharp from "sharp";

const MODELS = ["good", "reject-extras", "fail500", "empty", "prose", "badshape"];

const CARD = {
  course_name: " Stub Links ",
  club_name: "Stub Club",
  nine_hole_card: false,
  pars: [4, 4, 3, 5, 4, 4, 3, "5", 4, 4, 9, 3, 5, 4, 4, 3, 5, null, null],
  handicaps: [7, 3, 15, 1, 11, 5, 17, 9, 13, "8", 4, 16, 2, 12, 6, 18, 10, 14.7],
  tee_boxes: [
    { label: "Championship", color: "black", rating: "73.1", slope: 135, yardages: [420, 400, 190, 540, 410, 380, 170, 560, 430, 440, 30, 180, 550, 400, 390, 200, 530, 450] },
    { label: "", color: "blue", rating: 71, slope: "128", yardages: [400, 380, 170, 520, 390, 360, 150, 540, 410, 420, 400, 160, 530, 380, 370, 180, 510, null] },
    { label: "Forward", color: "pink", rating: 99.0, slope: 20, yardages: [] },
    { label: "", color: "", rating: null, slope: null, yardages: [1] },
    "junk",
  ],
};

let last: unknown = null;

async function describeImage(dataUrlOrB64: string): Promise<string> {
  const m = /^data:([^;]+);base64,(.*)$/s.exec(dataUrlOrB64);
  const mime = m ? m[1] : "(raw)";
  const buf = Buffer.from(m ? m[2] : dataUrlOrB64, "base64");
  try {
    const meta = await sharp(buf).metadata();
    return `<image ${mime} ${meta.format} ${meta.width}x${meta.height}>`;
  } catch {
    return `<image ${mime} undecodable>`;
  }
}

async function scrub(payload: any): Promise<any> {
  const p = JSON.parse(JSON.stringify(payload));
  for (const msg of p.messages ?? []) {
    if (Array.isArray(msg.images)) msg.images = await Promise.all(msg.images.map(describeImage));
    if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part.type === "image_url") part.image_url.url = await describeImage(part.image_url.url);
        if (part.type === "text") part.text = `<prompt ${part.text.length} chars>`;
      }
    } else if (typeof msg.content === "string") {
      msg.content = `<prompt ${msg.content.length} chars>`;
    }
  }
  return p;
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function startStub(port: number): Promise<http.Server> {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const url = req.url ?? "";
    if (req.method === "GET" && url === "/__last") return send(res, 200, last);
    if (req.method === "GET" && url.endsWith("/v1/models")) {
      if (req.headers.authorization === "Bearer wrong") return send(res, 401, { error: "bad key" });
      return send(res, 200, { data: MODELS.map((id) => ({ id })) });
    }
    if (req.method === "GET" && url.endsWith("/api/tags")) return send(res, 200, { models: [{ name: "good" }] });
    if (req.method === "POST" && (url.endsWith("/chat/completions") || url.endsWith("/api/chat"))) {
      const payload = JSON.parse(raw);
      last = { url, auth: req.headers.authorization ?? null, payload: await scrub(payload) };
      const native = url.endsWith("/api/chat");
      const reply = (content: string) =>
        send(res, 200, native ? { message: { content } } : { choices: [{ message: { content } }] });
      switch (payload.model) {
        case "good":
          return reply("```json\n" + JSON.stringify(CARD) + "\n```");
        case "reject-extras":
          if ("response_format" in payload || "chat_template_kwargs" in payload) return send(res, 400, { error: "no" });
          return reply(JSON.stringify(CARD));
        case "fail500":
          return send(res, 500, { error: "boom" });
        case "empty":
          return reply("");
        case "prose":
          return reply("I cannot read this card.");
        case "badshape":
          return send(res, 200, { nope: true });
      }
      return send(res, 404, { error: "unknown model" });
    }
    send(res, 404, { error: "not found" });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
