// Finding INTAKE — the pluggable source of the Finding the engine triages.
//
// SERVER-ONLY (imported only by the `/api/run` route; uses `node:fs`). Resolves
// ONE Finding from three sources, in priority order, so detection plugs in with
// ZERO contract change:
//
//   1. POSTED Finding  — `/api/run` body that passes `isFinding` (an external
//                        detector or a manual replay can drive the dashboard).
//   2. findings/ DROP  — the newest `find_*.json` Shashank's browser explorer
//                        writes to the repo-root `findings/` dir. His explorer
//                        prints `TRIGGER_TRIAGE <id>` and writes a
//                        contract-conformant `findings/find_<id>.json`; this
//                        reader consumes exactly that, validated by `isFinding`.
//   3. SEED fallback   — the zero-config seeded checkout-total bug, so the demo
//                        always runs with no detector and no POST body.
//
// THE CONVENTION FOR SHASHANK (frozen contract, no change his side):
//   • Write `findings/find_<id>.json` containing one `Finding` (isFinding-valid).
//   • The file is picked up here by newest mtime among `find_*.json`.
//   • Default dir is `<repo-root>/findings`; override with BLOODHOUND_FINDINGS_DIR.
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Finding } from "@engine/contracts";
import { isFinding } from "@engine/contracts";
import { seedFinding } from "./scenario";

/** How a run's Finding was sourced — surfaced to the route for the response/logs. */
export type FindingSourceKind = "posted" | "findings-dir" | "seed";

export interface ResolvedFinding {
  finding: Finding;
  via: FindingSourceKind;
  /** Absolute path of the consumed `find_*.json`, when `via === "findings-dir"`. */
  path?: string;
}

/**
 * The directory Shashank's explorer writes `find_*.json` into.
 * His `REPO_ROOT` is the repo root (`21/`); web runs with cwd at `web/`, so the
 * default is one level up. Override with `BLOODHOUND_FINDINGS_DIR` (absolute).
 */
export function findingsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.BLOODHOUND_FINDINGS_DIR || join(process.cwd(), "..", "findings");
}

/**
 * Resolve the Finding to triage from (in priority order) a POSTed body, the
 * newest `find_*.json` in the findings dir, or the seeded fallback.
 *
 * `body` is the already-parsed `/api/run` request JSON (or null/undefined when
 * the body was empty/unparseable). Only a body that passes `isFinding` is used.
 */
export function resolveFinding(body?: unknown): ResolvedFinding {
  if (isFinding(body)) {
    return { finding: body, via: "posted" };
  }
  const dropped = newestFindingFromDir();
  if (dropped) return dropped;
  return { finding: seedFinding, via: "seed" };
}

/**
 * Read the newest contract-conformant `find_*.json` from the findings dir, or
 * null if the dir is absent/empty or holds no valid Finding. Defensive: a bad or
 * partially-written file is skipped, not fatal — the run still falls back to seed.
 */
export function newestFindingFromDir(
  env: NodeJS.ProcessEnv = process.env,
): ResolvedFinding | null {
  const dir = findingsDir(env);
  if (!existsSync(dir)) return null;

  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return null;
  }

  // `find_*.json`, newest mtime first (Shashank's explorer may write several).
  const candidates = entries
    .filter((f) => f.startsWith("find_") && f.endsWith(".json"))
    .map((f) => join(dir, f))
    .map((p) => {
      try {
        return { path: p, mtimeMs: statSync(p).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((x): x is { path: string; mtimeMs: number } => x !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const c of candidates) {
    try {
      const parsed = JSON.parse(readFileSync(c.path, "utf8")) as unknown;
      if (isFinding(parsed)) {
        return { finding: parsed, via: "findings-dir", path: c.path };
      }
    } catch {
      // unreadable / mid-write / non-JSON — skip to the next candidate.
    }
  }
  return null;
}
