/**
 * Side-effecting module: loads the explorer's `.env` into `process.env` on import.
 *
 * Why hand-rolled (instead of dotenv): `tsx run.ts` does NOT auto-load `.env`,
 * so before this the Browserbase keys / APP_URL only existed if the shell
 * happened to export them — config was non-deterministic. We load it explicitly.
 *
 * Two rules that matter:
 *  - SHELL WINS. Keys already present in `process.env` are never overwritten, so
 *    `APP_URL=https://x.trycloudflare.com npm run explore` still overrides the
 *    file (this is how you point the cloud browser at a public tunnel).
 *  - We search explorer/.env first, then the repo-root `21/.env` (where the keys
 *    actually live today). First file to define a key wins over later files.
 *
 * Import this FIRST in run.ts so it runs before any `process.env.*` is read.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CANDIDATES = [
  new URL("./.env", import.meta.url), // explorer/.env (if a local one exists)
  new URL("../.env", import.meta.url), // repo-root 21/.env (keys live here)
];

for (const url of CANDIDATES) {
  let text: string;
  try {
    text = readFileSync(fileURLToPath(url), "utf8");
  } catch {
    continue; // missing/unreadable — try the next candidate
  }

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;

    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    // Strip a single layer of matching quotes.
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }

    // Shell env and earlier files win — only fill genuine gaps.
    if (!(key in process.env)) process.env[key] = val;
  }
}
