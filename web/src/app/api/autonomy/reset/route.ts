// POST /api/autonomy/reset — reset the agent.
//
// Clears activity / memory / trends, DISABLES the checkout bug, and returns the
// agent to monitoring (the loop keeps running). Node runtime (the runner pulls in
// @engine/* + the server cart).
import { resetAutonomy } from "@/lib/autonomy-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST() {
  resetAutonomy();
  return Response.json({ ok: true });
}
