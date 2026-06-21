// GET /api/agent/status?runId=<id> — polls the current state of an agent run.
// Returns the AgentRun object or 404 if the runId is unknown.
import { getAgentRun } from "@/lib/agent-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const runId = searchParams.get("runId");

  if (!runId) {
    return Response.json({ error: "missing runId" }, { status: 400 });
  }

  const run = getAgentRun(runId);
  if (!run) {
    return Response.json({ error: "run not found" }, { status: 404 });
  }

  return Response.json(run);
}
