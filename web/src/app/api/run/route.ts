// POST /api/run — the one-click "Run demo" trigger AND the detector intake.
//
// Plays the full loop on a REAL Finding, server-side:
//   resolve Finding (POST body → findings/ drop → seed)
//     → runEngine(finding)  (REAL `triage()`: dedup → trace → judge → fix → test)
//     → Resolution
// and returns the complete run payload the dashboard drives its state machine
// from (finding, the correlated Sentry trace, the resolution + its fix diff, and
// the ordered phase script). The CLIENT walks the phases on a timed cadence so
// the loop animates green → broken → CAUGHT → trace → fix → test ✓ → regressed.
//
// REAL vs offline: every engine dep is env-gated and degrades to a Fake/cache
// when its env is unset (see `runEngine`), so this route is 200 offline on the
// cache path AND does a real Sentry trace pull + real Redis seen() dedup when
// SENTRY_AUTH_TOKEN+SENTRY_ORG / REDIS_URL are present.
//
// Node runtime: `runEngine` → `@engine/*` use `node:crypto` / `node-redis`. POST
// handlers are not cached by Next, so every "Run demo" click re-plays cleanly.
import { runEngine } from "@/lib/engine";
import { resolveFinding } from "@/lib/intake";
import { seedTrace, RUN_PHASES, PHASE_SPECS } from "@/lib/scenario";
import type { Trace } from "@/lib/demo-data";
import { isResolution } from "@engine/contracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    // 1. Resolve the Finding to triage: POSTed body (isFinding) → newest
    //    findings/find_*.json (Shashank's explorer) → seeded fallback.
    const body = await readJsonBody(request);
    const { finding, via, path } = resolveFinding(body);

    // 2. Drive the REAL engine: Finding → Resolution. Env-gated deps degrade to
    //    cache/Fake when unset, so this is offline-safe.
    const { resolution, liveness } = await runEngine(finding);

    // Defensive: the engine seam must return a valid Resolution before we drive
    // the dashboard through "fixed". (`isResolution` guards a live-engine swap.)
    if (!isResolution(resolution)) {
      return Response.json(
        { ok: false, error: "engine returned a non-Resolution" },
        { status: 502 },
      );
    }

    // 3. Trace for the dashboard panel. When Sentry is live, pull the REAL trace
    //    by the finding's traceId for display; otherwise use the seeded fixture.
    const trace = await traceForDisplay(finding.traceId, liveness.trace);

    // A regression is "flagged" for the watch beat only when the fix is real and
    // verified (resolved issue → armed for Sentry's resolved→regressed signal).
    const regressionFlagged = resolution.status === "fixed" && resolution.verified;

    // 4. Return the full run payload — the client state machine drives off this.
    //    `intake` + `liveness` tell the operator how REAL this run was.
    return Response.json({
      ok: true,
      finding,
      resolution,
      trace,
      phases: RUN_PHASES.map((key) => PHASE_SPECS[key]),
      regressionFlagged,
      intake: { via, ...(path ? { path } : {}) },
      liveness,
      startedAt: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown run error";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}

/** Parse the request JSON body, tolerating an empty/absent/invalid body. */
async function readJsonBody(request: Request): Promise<unknown> {
  try {
    const text = await request.text();
    if (!text.trim()) return undefined;
    return JSON.parse(text) as unknown;
  } catch {
    return undefined; // empty / non-JSON body → no posted Finding, fall through.
  }
}

/**
 * The trace to show in the dashboard panel. When Sentry is live, do a REAL
 * events-trace pull by traceId and map it into the dashboard `Trace` shape; on
 * any miss/failure (or offline) fall back to the seeded fixture trace so the
 * panel always renders. This is the user-visible proof of the real trace pull.
 */
async function traceForDisplay(
  traceId: string | undefined,
  traceLiveness: "live" | "fixture",
): Promise<Trace> {
  if (traceLiveness !== "live" || !traceId) return seedTrace;
  try {
    const { createTraceClient } = await import("@engine/sentry");
    const client = createTraceClient({ env: process.env });
    const data = await client.getTrace(traceId);
    if (data && data.spans.length > 0) {
      // Engine `TraceData` → dashboard `Trace` (structurally compatible: traceId,
      // spans[], errors[]). The cast bridges the engine span type to the UI one.
      return data as unknown as Trace;
    }
  } catch {
    // Sentry unreachable / trace not ingested → fall back to the fixture.
  }
  return seedTrace;
}
