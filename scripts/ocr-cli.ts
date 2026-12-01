/**
 * Ad-hoc scorecard scan outside the app:
 *   OCR_LLM_URL=… OCR_LLM_MODEL=… [OCR_LLM_API_KEY=…] npx tsx scripts/ocr-cli.ts card.jpg
 */
import fs from "node:fs";
import { LLMScorecardOCR } from "../server/ocr-llm.js";
import { pyJsonResponse } from "../server/pycompat.js";

const file = process.argv[2];
if (!file) {
  console.error("Usage: npx tsx scripts/ocr-cli.ts <image_path>");
  process.exit(1);
}
const client = new LLMScorecardOCR(process.env.OCR_LLM_URL, process.env.OCR_LLM_MODEL, process.env.OCR_LLM_API_KEY ?? "");
const out = await client.processImage(fs.readFileSync(file));
console.log(JSON.stringify(JSON.parse(pyJsonResponse(out)), null, 2));
