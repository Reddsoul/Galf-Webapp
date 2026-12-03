/**
 * Galf — Golf companion web app. Run with: npm start (or npm run dev).
 *
 * Env: PORT (5003), DATA_PATH (<app>/data), APP_NAME (Galf).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp, localIp } from "./app.js";
import { openDatabase } from "./db.js";

// The app root holds templates/ and MANUAL.md. Works from server/ (tsx) and
// from dist/server/ (compiled).
function findAppDir(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    if (fs.existsSync(path.join(dir, "templates", "index.html"))) return dir;
    dir = path.dirname(dir);
  }
  throw new Error("Could not find app directory (templates/index.html)");
}

const appDir = findAppDir();
const dataPath = process.env.DATA_PATH ?? path.join(appDir, "data");
const appName = process.env.APP_NAME ?? "Galf";
const port = parseInt(process.env.PORT ?? "5003", 10);

const db = openDatabase(dataPath);
const server = createApp({ appDir, db });

server.listen(port, "0.0.0.0", () => {
  const bar = "=".repeat(50);
  console.log(`\n${bar}`);
  console.log(`  ${appName} is running!`);
  console.log(`  Local:   http://127.0.0.1:${port}`);
  console.log(`  Network: http://${localIp()}:${port}`);
  console.log(`${bar}\n`);
});

function shutdown(): void {
  server.close();
  try {
    db.close();
  } catch {
    /* already closed */
  }
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
