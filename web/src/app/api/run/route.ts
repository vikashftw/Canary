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
import {
  findingStoreIsLive,
  recordFindingBestEffort,
  recordResolutionBestEffort,
} from "@/lib/memory";
import { seedTrace, RUN_PHASES, PHASE_SPECS } from "@/lib/scenario";
import { sentryTraceUrl } from "@/lib/sentry-link";
import type { Trace } from "@/lib/demo-data";
import { isResolution } from "@engine/contracts";
import type { Finding, Resolution } from "@engine/contracts";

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

    // 2b. Sentry "history DB" (Rec 2). File the Finding as a real Sentry issue
    //     (fingerprint = signature → recurrences collapse onto ONE issue) and,
    //     on a verified fix, resolve it (arms native resolved→regressed). This is
    //     FIRE-AND-FORGET so Sentry's latency never slows /api/run or breaks the
    //     offline 200 — see `recordFindingAndResolution`. Live iff token+org+proj.
    const memoryLive = findingStoreIsLive();
    recordFindingAndResolution(finding, resolution); // detached, never awaited

    // 3. Trace for the dashboard panel. When Sentry is live, pull the REAL trace
    //    by the finding's traceId for display; otherwise use the seeded fixture.
    //    `source:"live"` ONLY when a real non-empty Sentry trace actually came
    //    back (not when we fell back to the fixture for a non-ingested id).
    const { trace, source: traceSource } = await traceForDisplay(
      finding.traceId,
      liveness.trace,
    );

    // A regression is "flagged" for the watch beat only when the fix is real and
    // verified (resolved issue → armed for Sentry's resolved→regressed signal).
    const regressionFlagged = resolution.status === "fixed" && resolution.verified;

    // 3b. "Open in Sentry" deep-link (Rec 3) — present ONLY when the panel is
    //     showing a REAL Sentry trace (`traceSource === "live"`), never the
    //     fixture, so a judge who clicks it always lands on a real trace
    //     waterfall, not a dead link for a synthetic fixture id.
    const traceUrl =
      traceSource === "live" && finding.traceId
        ? sentryTraceUrl(finding.traceId)
        : null;

    // 4. Return the full run payload — the client state machine drives off this.
    //    `intake` + `liveness` tell the operator how REAL this run was.
    return Response.json({
      ok: true,
      finding,
      resolution,
      trace,
      traceUrl,
      phases: RUN_PHASES.map((key) => PHASE_SPECS[key]),
      regressionFlagged,
      intake: { via, ...(path ? { path } : {}) },
      liveness: { ...liveness, memory: memoryLive ? "sentry" : "fake" },
      startedAt: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown run error";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * Detached Sentry-memory write (Rec 2): file the Finding as an issue, then — once
 * that capture has landed — record the Resolution (resolving the issue on a
 * verified fix). Ordered (record → resolve) because `recordResolution` locates
 * the issue by the `findingId` tag set at capture time. Fully best-effort: every
 * error is swallowed inside the helpers, and we never await this from the request
 * handler, so `/api/run` returns immediately and the offline path stays 200.
 */
function recordFindingAndResolution(finding: Finding, resolution: Resolution): void {
  void recordFindingBestEffort(finding)
    .then(() => recordResolutionBestEffort(resolution))
    .catch(() => {
      /* unreachable (helpers never reject) — belt-and-suspenders. */
    });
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
 * The trace to show in the dashboard panel, plus whether it is a REAL Sentry
 * pull. When Sentry is live, do a real events-trace pull by traceId and map it
 * into the dashboard `Trace` shape; on any miss/failure (or offline) fall back to
 * the seeded fixture trace so the panel always renders.
 *
 * `source` distinguishes the two: `"live"` ONLY when a non-empty real trace came
 * back (the "Open in Sentry" link is gated on this — a fixture-fallback trace has
 * no live Sentry artifact to link to). This is the user-visible proof of the pull.
 */
async function traceForDisplay(
  traceId: string | undefined,
  traceLiveness: "live" | "fixture",
): Promise<{ trace: Trace; source: "live" | "fixture" }> {
  if (traceLiveness !== "live" || !traceId) return { trace: seedTrace, source: "fixture" };
  try {
    const { createTraceClient } = await import("@engine/sentry");
    const client = createTraceClient({ env: process.env });
    const data = await client.getTrace(traceId);
    if (data && data.spans.length > 0) {
      // Engine `TraceData` → dashboard `Trace` (structurally compatible: traceId,
      // spans[], errors[]). The cast bridges the engine span type to the UI one.
      return { trace: data as unknown as Trace, source: "live" };
    }
  } catch {
    // Sentry unreachable / trace not ingested → fall back to the fixture.
  }
  return { trace: seedTrace, source: "fixture" };
}
