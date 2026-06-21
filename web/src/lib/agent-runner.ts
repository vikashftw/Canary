// agent-runner.ts — SERVER-ONLY module. Spawns the Stagehand agent process,
// parses its structured stdout markers, and exposes the run state via a
// module-global Map so the status route can poll it without re-spawning.
//
// NEVER import this from a client component; it uses node:child_process.

import { spawn } from "node:child_process";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sentryTraceUrl } from "./sentry-link";

export type AgentStatus =
  | "starting"
  | "live"
  | "caught"
  | "clean"
  | "error";

export interface AgentRun {
  runId: string;
  status: AgentStatus;
  sessionId?: string;
  liveViewUrl?: string;
  replayUrl?: string;
  expected?: string;
  observed?: string;
  traceId?: string;
  sentryUrl?: string;
  findingId?: string;
  error?: string;
  startedAt: string;
  log: string[];
}

// ---------------------------------------------------------------------------
// Module-global singleton — same pattern as web/src/app/api/checkout/_cart.ts
// ---------------------------------------------------------------------------
const RUNS: Map<string, AgentRun> = ((
  globalThis as { __bhAgentRuns?: Map<string, AgentRun> }
).__bhAgentRuns ??= new Map());

export function getAgentRun(runId: string): AgentRun | undefined {
  return RUNS.get(runId);
}

// ---------------------------------------------------------------------------
// startAgentRun — spawns the agent synchronously, wires stdout/stderr parsing,
// and returns the runId immediately. The run state is updated asynchronously
// as the child emits structured stdout lines.
// ---------------------------------------------------------------------------
export function startAgentRun(): string {
  const runId = randomUUID();
  const now = new Date().toISOString();

  const run: AgentRun = {
    runId,
    status: "starting",
    startedAt: now,
    log: [],
  };
  RUNS.set(runId, run);

  // PUBLIC_APP_URL must be a tunnel the cloud browser can reach (localhost is
  // unreachable from Browserbase). If missing, we fail fast with a clear error.
  const publicUrl = process.env.PUBLIC_APP_URL;
  if (!publicUrl) {
    run.status = "error";
    run.error =
      "Set PUBLIC_APP_URL to the public tunnel URL (the cloud browser cannot reach localhost).";
    return runId;
  }

  // explorer/ lives one directory above web/ (the Next.js app).
  const explorerDir = path.resolve(process.cwd(), "..", "explorer");

  const child = spawn("npm", ["run", "agent"], {
    cwd: explorerDir,
    env: { ...process.env, APP_URL: publicUrl },
    stdio: ["ignore", "pipe", "pipe"],
  });

  // Line-buffer for partial lines arriving across multiple data chunks.
  let stdoutBuf = "";
  let stderrBuf = "";
  const lastStderr: string[] = [];

  function pushLog(line: string): void {
    run.log.push(line);
    // Cap the rolling log at the last 200 lines.
    if (run.log.length > 200) run.log.splice(0, run.log.length - 200);
  }

  function parseLine(line: string): void {
    pushLog(line);

    if (line.startsWith("SESSION_ID ")) {
      run.sessionId = line.slice("SESSION_ID ".length).trim();
      // Mark live as soon as we have the session id.
      if (run.status === "starting") run.status = "live";
      return;
    }

    if (line.startsWith("REPLAY_URL ")) {
      run.replayUrl = line.slice("REPLAY_URL ".length).trim();
      return;
    }

    if (line.startsWith("LIVE_VIEW_URL ")) {
      run.liveViewUrl = line.slice("LIVE_VIEW_URL ".length).trim();
      // Definitely live once we have an embeddable url.
      run.status = "live";
      return;
    }

    // [agent] expected (sum of lineTotals) = 52, observed (cart.total) = 26, traceId = <hex>
    const mismatchMatch = line.match(
      /expected \(sum of lineTotals\) = (\d+), observed \(cart\.total\) = (\d+), traceId = (\S+)/,
    );
    if (mismatchMatch) {
      run.expected = mismatchMatch[1];
      run.observed = mismatchMatch[2];
      run.traceId = mismatchMatch[3];
      run.sentryUrl = sentryTraceUrl(run.traceId) ?? undefined;
      return;
    }

    if (line.startsWith("TRIGGER_TRIAGE ")) {
      run.findingId = line.slice("TRIGGER_TRIAGE ".length).trim();
      run.status = "caught";
      return;
    }

    if (line.includes("INVARIANT HOLDS")) {
      run.status = "clean";
    }
  }

  child.stdout.on("data", (chunk: Buffer) => {
    stdoutBuf += chunk.toString("utf8");
    const lines = stdoutBuf.split("\n");
    // Keep the last, possibly-incomplete fragment in the buffer.
    stdoutBuf = lines.pop() ?? "";
    for (const line of lines) {
      if (line) parseLine(line);
    }
  });

  child.stderr.on("data", (chunk: Buffer) => {
    stderrBuf += chunk.toString("utf8");
    const lines = stderrBuf.split("\n");
    stderrBuf = lines.pop() ?? "";
    for (const line of lines) {
      if (line) {
        pushLog(`[stderr] ${line}`);
        lastStderr.push(line);
        if (lastStderr.length > 20) lastStderr.shift();
      }
    }
  });

  child.on("exit", (code) => {
    // Flush any remaining buffered output.
    if (stdoutBuf) parseLine(stdoutBuf);
    if (stderrBuf) {
      pushLog(`[stderr] ${stderrBuf}`);
      lastStderr.push(stderrBuf);
    }

    // Only record an error if the process failed and we haven't already
    // resolved the run as caught or clean.
    if (code !== 0 && run.status !== "caught" && run.status !== "clean") {
      run.status = "error";
      run.error = lastStderr.length
        ? lastStderr[lastStderr.length - 1]
        : `agent exited with code ${String(code)}`;
    }
  });

  return runId;
}
