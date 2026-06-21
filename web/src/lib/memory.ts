// Sentry MEMORY wiring for the run path — "Sentry as the history DB" made real.
//
// SERVER-ONLY (imported only by the `/api/run` route; pulls in `@engine/memory`,
// which uses `node:fs`/`fetch`). This is Rec 2 from `lanes/sentry-usage.md`:
//
//   • on intake      → `recordFinding(finding)`  — files a REAL Sentry issue with
//                      `fingerprint:[signature(finding)]` (all recurrences of one
//                      logical bug collapse onto ONE issue, armed for regression).
//   • after resolve  → `recordResolution(resolution)` — on a verified fix, PUTs
//                      `status:"resolved"` on that issue, arming Sentry's native
//                      resolved→regressed detection for the next recurrence.
//
// LIVE iff `SENTRY_AUTH_TOKEN` + `SENTRY_ORG` + a project (slug) are set; otherwise
// `createFindingStore` returns the in-memory `FakeFindingStore`, so this is a
// no-op offline and never reaches the network.
//
// CRITICAL — never block the HTTP response on Sentry latency. The route calls
// `recordFindingBestEffort` (fire-and-forget) BEFORE the engine runs, and
// `recordResolutionBestEffort` AFTER it returns. Both swallow every error and are
// bounded by the store's own 10s `AbortSignal.timeout`, so `/api/run` stays fast
// and the offline path stays a guaranteed 200.
import type { Finding, Resolution } from "@engine/contracts";

/** True when the live Sentry FindingStore would activate (token + org + project). */
export function findingStoreIsLive(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.SENTRY_AUTH_TOKEN && env.SENTRY_ORG && (env.SENTRY_PROJECT_SLUG ?? env.SENTRY_PROJECT));
}

/**
 * Build the env-gated FindingStore (live SentryFindingStore iff configured, else
 * Fake). Dynamic import keeps `@engine/memory` (and its `node:fs`) off any
 * non-Node bundle and out of the module graph until a run actually fires.
 */
async function buildStore() {
  const { createFindingStore } = await import("@engine/memory");
  // No `fixtureFindingPath`: offline we just want a no-op Fake, not a seeded one
  // (the dashboard's history view is separate; this path is write-only).
  return createFindingStore({ env: process.env });
}

/**
 * File the Finding as a Sentry issue (fingerprint = signature) — best-effort.
 * Returns the issue id (stable, derived from the signature) so the caller can log
 * it; resolves to null on any failure. NEVER throws — the run must not depend on
 * Sentry being reachable.
 */
export async function recordFindingBestEffort(finding: Finding): Promise<string | null> {
  try {
    const store = await buildStore();
    const { issueId } = await store.recordFinding(finding);
    return issueId;
  } catch {
    return null; // ingest hiccup / offline — degrade silently, run is unaffected.
  }
}

/**
 * Record the Resolution — best-effort. On `status:"fixed" && verified` this PUTs
 * `status:"resolved"` on the issue (arming resolved→regressed). For ANY confirmed
 * resolution it ALSO PINS the judged root cause onto the same Sentry issue as an
 * activity note (Root-Cause Pin) — so the diagnosis lives on the issue, not just
 * in our dashboard. Both are no-ops inside the Fake / offline. NEVER throws.
 */
export async function recordResolutionBestEffort(resolution: Resolution): Promise<void> {
  try {
    const store = await buildStore();
    await store.recordResolution(resolution);
    // Pin the diagnosis onto the issue (REST note — never re-opens it).
    if (resolution.confirmed && resolution.rootCause.trim()) {
      await store.pinRootCause({
        findingId: resolution.findingId,
        rootCause: resolution.rootCause,
      });
    }
  } catch {
    /* resolve / pin hiccup / offline — degrade silently. */
  }
}
