// POST /api/run — the one-click "Run demo" trigger.
//
// Plays the full loop on the seeded bug, server-side:
//   seed scenario → Finding → runEngine(finding) → Resolution
// and returns the complete run payload the dashboard drives its state machine
// from (finding, the correlated Sentry trace, the resolution + its fix diff, and
// the ordered phase script). The CLIENT walks the phases on a timed cadence so
// the loop animates green → broken → CAUGHT → trace → fix → test ✓ → regressed.
//
// Node runtime: `runEngine` → `@engine/cache` uses `node:crypto`. POST handlers
// are not cached by Next, so every "Run demo" click re-plays cleanly.
import { runEngine } from "@/lib/engine";
import { seedFinding, seedTrace, RUN_PHASES, PHASE_SPECS } from "@/lib/scenario";
import { isResolution } from "@engine/contracts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    // 1. Seed the scenario → the Finding the browser-agent oracle "discovers".
    const finding = seedFinding;

    // 2. Drive the engine: Finding → Resolution (cached-canonical today; the
    //    real engine CLI when PR #6 lands — one-line swap in `runEngine`).
    const resolution = await runEngine(finding);

    // Defensive: the engine seam must return a valid Resolution before we drive
    // the dashboard through "fixed". (Guards a future live-engine swap.)
    if (!isResolution(resolution)) {
      return Response.json(
        { ok: false, error: "engine returned a non-Resolution" },
        { status: 502 },
      );
    }

    // A regression is "flagged" for the watch beat only when the fix is real and
    // verified (resolved issue → armed for Sentry's resolved→regressed signal).
    const regressionFlagged = resolution.status === "fixed" && resolution.verified;

    // 3. Return the full run payload — the client state machine drives off this.
    return Response.json({
      ok: true,
      finding,
      resolution,
      trace: seedTrace,
      phases: RUN_PHASES.map((key) => PHASE_SPECS[key]),
      regressionFlagged,
      startedAt: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown run error";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
