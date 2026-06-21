// POST /api/agent/start — spawns the Stagehand agent and returns a runId.
// The caller polls GET /api/agent/status?runId=<id> for live state updates.
import { startAgentRun } from "@/lib/agent-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const runId = startAgentRun();
  return Response.json({ runId });
}
