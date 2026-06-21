// POST /api/autonomy/inject — inject the anomaly.
//
// Turns ON the REAL checkout bug (the cart module's runtime toggle) and flags the
// trend engine anomalous, so the agent reacts on its next tick. Re-injecting the
// same signature is the SECOND-inject demo beat (the agent recalls it → SKIPS).
// Node runtime (the runner pulls in @engine/* + the server cart).
import { injectAnomaly } from "@/lib/autonomy-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  await injectAnomaly();
  return Response.json({ ok: true });
}
