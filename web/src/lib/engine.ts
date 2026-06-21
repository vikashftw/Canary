// The ENGINE SEAM — `runEngine(finding) → Resolution`.
//
// SERVER-ONLY (imported only by the `/api/run` route; pulls in `@engine/cache`,
// which uses `node:crypto`). This is the single, clearly-marked seam between the
// dashboard and Bloodhound's triage/fix engine.
//
// ┌───────────────────────────────────────────────────────────────────────────┐
// │ TODO(PR #6 — swap to the real engine CLI):                                  │
// │   Vikash's engine CLI (PR #6, NOT merged yet) takes a Finding and runs the  │
// │   real loop: triage → live-LLM fix → regression test → verify, with the     │
// │   cached-canonical fix as its own internal fallback.                        │
// │                                                                             │
// │   To go live, flip ONE line in `runEngine` below:                           │
// │       const resolution = await resolveViaCachedCanonical(finding);          │
// │   →   const resolution = await resolveViaEngineCli(finding);                │
// │                                                                             │
// │   (a stubbed `resolveViaEngineCli` is provided below with the shape the CLI │
// │   is expected to satisfy, so the swap is genuinely one line.)               │
// └───────────────────────────────────────────────────────────────────────────┘
//
// NOTE: keep this module server-only — it is imported ONLY by the `/api/run`
// route handler (Node runtime). It pulls in `@engine/cache`, which uses
// `node:crypto`, so it must never be reached from a client/edge bundle.
import type { Finding, Resolution } from "@engine/contracts";

/**
 * Run the engine on a Finding and return its Resolution.
 *
 * Today: returns the CACHED CANONICAL Resolution (the guaranteed demo fallback),
 * so the spine never depends on a live model or network. Swap the marked line to
 * `resolveViaEngineCli` when PR #6 lands.
 */
export async function runEngine(finding: Finding): Promise<Resolution> {
  // ── swap point (PR #6): cached-canonical ⇄ real engine CLI ────────────────
  const resolution = await resolveViaCachedCanonical(finding);
  return resolution;
}

/**
 * Stubbed cached-canonical resolver — the guaranteed fallback.
 *
 * Prefers Vikash's `@engine/cache` (the SAME cached canonical fix + verified
 * regression test the engine itself falls back to, keyed on `signature(finding)`)
 * so the dashboard and the engine agree on the demo fix. If that module can't be
 * resolved for any reason, it degrades to the web-side fixture Resolution so the
 * demo still runs. Either way it returns a fully-populated, `verified: true`,
 * `status: "fixed"` Resolution.
 */
async function resolveViaCachedCanonical(finding: Finding): Promise<Resolution> {
  try {
    // Dynamic import so a resolution hiccup degrades gracefully (and keeps the
    // node-only `@engine/cache` off any non-node bundling path).
    const cache = await import("@engine/cache");
    const entry = cache.cachedEntryFor(finding);
    if (entry) {
      return {
        findingId: finding.id,
        confirmed: true,
        rootCause: entry.rootCause,
        fixDiff: entry.fixDiff,
        regressionTestPath: entry.regressionTestPath,
        verified: true,
        status: "fixed",
      };
    }
    // No cached entry for this signature — fall through to the fixture below.
  } catch {
    // `@engine/cache` not resolvable in this context — fall through to fixture.
  }
  return fixtureResolution(finding);
}

/**
 * The web-side fixture Resolution (mirror of `21/fixtures/sample-resolution.json`).
 * Last-resort fallback if `@engine/cache` can't be loaded — guarantees the run
 * always yields a complete Resolution on stage.
 */
async function fixtureResolution(finding: Finding): Promise<Resolution> {
  const { resolution } = await import("./demo-data");
  // Re-point at the live finding's id so the hand-off stays internally consistent
  // even if the fixture and the seeded finding ids ever diverge.
  return { ...resolution, findingId: finding.id };
}

/**
 * Stubbed real-engine path — the PR #6 swap target.
 *
 * When PR #6 lands, this calls Vikash's engine CLI (e.g. spawn
 * `node ../dist/cli.js resolve --finding -` and read a `Resolution` off stdout),
 * which internally does live-LLM triage/fix/test with cached-canonical as ITS
 * fallback. Until then this throws, and `runEngine` does not call it — the marked
 * one-line swap above is the only change needed to go live.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function resolveViaEngineCli(_finding: Finding): Promise<Resolution> {
  // e.g.:
  //   const { execFile } = await import("node:child_process");
  //   const { promisify } = await import("node:util");
  //   const { stdout } = await promisify(execFile)("node", [
  //     "../dist/cli.js", "resolve", "--finding-stdin",
  //   ], { input: JSON.stringify(_finding) });
  //   const res = JSON.parse(stdout) as Resolution;
  //   const { isResolution } = await import("@engine/contracts");
  //   if (!isResolution(res)) throw new Error("engine CLI returned a non-Resolution");
  //   return res;
  throw new Error(
    "runEngine: real engine CLI not wired yet (PR #6). Using cached-canonical fallback.",
  );
}
