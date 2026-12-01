/**
 * Build the browser script: client/app.ts -> templates/static/app.js.
 *
 * Types are stripped in place (replaced by whitespace) rather than compiled,
 * so the shipped JS is the source minus annotations — no downleveling, no
 * reformatting, line/column positions preserved. Type-check separately with
 * `npm run typecheck`.
 */
import fs from "node:fs";
import path from "node:path";
import { stripTypeScriptTypes } from "node:module";

const root = path.resolve(import.meta.dirname, "..");
const src = fs.readFileSync(path.join(root, "client/app.ts"), "utf8");
const out = stripTypeScriptTypes(src, { mode: "strip" });
const dst = path.join(root, "templates/static/app.js");
fs.writeFileSync(dst, out);
console.log(`built ${path.relative(root, dst)} (${out.length} bytes)`);
