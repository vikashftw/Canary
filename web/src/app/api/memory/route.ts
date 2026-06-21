// /api/memory — the regression beat's data endpoint ("Sentry as the memory").
//
//   GET  → the current memory snapshot: the pre-seeded issue's state timeline
//          (`unresolved → resolved → regressed`) read live from Sentry by id, plus
//          the bloodhound issue history. Offline → the Fake-modeled timeline.
//   POST → { action: "refire" }: re-post the SAME Finding/fingerprint so Sentry's
//          native state machine flips the resolved issue to `regressed`, then
//          return the updated snapshot (with the regression reflected immediately).
//
// Both verbs are env-gated + offline-safe (see `memory-timeline`): a guaranteed
// 200 with the modeled timeline when no token/network, a REAL Sentry read/capture
// when SENTRY_AUTH_TOKEN + SENTRY_ORG + a project are present.
//
// Node runtime: `memory-timeline` dynamically imports `@engine/memory` (node:fs /
// node-redis). POST handlers are not cached, so each "Re-fire" re-plays cleanly.
import {
  fireRegression,
  memoryIsLive,
  readSnapshot,
} from "@/lib/memory-timeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Read-only snapshot for the MemoryPanel's initial + polled state. */
export async function GET() {
  try {
    const snapshot = await readSnapshot();
    return Response.json({ ok: true, ...snapshot, live: memoryIsLive() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "memory read failed";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * Re-fire the explorer: re-post the same signature → Sentry flips the pre-seeded
 * resolved issue to `regressed`. The capture is best-effort (never throws), and we
 * read the snapshot back with `regressedHint` so the panel shows `regressed`
 * immediately rather than racing Sentry's ingest of the just-filed event.
 */
export async function POST(request: Request) {
  try {
    const action = await readAction(request);
    if (action !== "refire") {
      return Response.json(
        { ok: false, error: `unknown action: ${action ?? "(none)"}` },
        { status: 400 },
      );
    }
    const { fired } = await fireRegression();
    // Reflect the regression on read: live capture flips the issue server-side, but
    // the by-id read-back can lag ingest — `regressedHint` surfaces the converged
    // state now. Offline, the Fake models the same regressed transition.
    const snapshot = await readSnapshot({ regressedHint: true });
    return Response.json({ ok: true, fired, ...snapshot, live: memoryIsLive() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "re-fire failed";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}

/** Parse `{ action }` from the request body, tolerating an empty/invalid body. */
async function readAction(request: Request): Promise<string | undefined> {
  try {
    const text = await request.text();
    if (!text.trim()) return undefined;
    const body = JSON.parse(text) as unknown;
    if (body && typeof body === "object" && "action" in body) {
      return String((body as { action: unknown }).action);
    }
  } catch {
    // empty / non-JSON body → no action.
  }
  return undefined;
}
