// GET /api/autonomy/status — the dashboard's poll endpoint.
//
// AUTO-RUN: calling this STARTS the autonomous loop on the first poll (idempotent),
// so the agent runs with no human click, then returns the full AutonomyState the
// dashboard drives off. Node runtime: the runner imports @engine/* (node:crypto /
// node-redis) + the server cart; force-dynamic so the poll is never cached.
import { getAutonomyState, startAutonomy } from "@/lib/autonomy-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET() {
  startAutonomy(); // idempotent — arms the loop if it isn't already running
  return Response.json(getAutonomyState());
}
