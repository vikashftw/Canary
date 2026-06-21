// POST /api/autonomy/start — explicitly arm the autonomous loop.
//
// Idempotent: the status poll also auto-starts it, so this is just an explicit
// kick. Node runtime (the runner pulls in @engine/* + the server cart).
import { startAutonomy } from "@/lib/autonomy-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST() {
  startAutonomy();
  return Response.json({ ok: true });
}
