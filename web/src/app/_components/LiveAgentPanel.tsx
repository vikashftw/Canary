"use client";

// LiveAgentPanel — Slice 3: "Run live agent" + Browserbase Live View.
//
// On click, POSTs /api/agent/start, receives a runId, then polls
// GET /api/agent/status?runId every ~1500 ms. Once the agent emits
// LIVE_VIEW_URL, the Browserbase devtools iframe is embedded so the audience
// watches the agent drive checkout in real time. When TRIGGER_TRIAGE fires,
// a CAUGHT banner surfaces the discrepancy ($26 ≠ $52) plus the replayUrl.
//
// REACT 19 HOOK SAFETY: state updates inside the useEffect body are NEVER
// called synchronously. The polling async function is launched with void,
// state is updated only inside async .then/.catch continuations or inside
// the setInterval callback — never at the top level of the effect body.
// This matches the pattern established by MemoryPanel and SimilarPanel.
import { useCallback, useEffect, useRef, useState } from "react";
import { Panel, Badge } from "./ui";

type AgentStatus = "starting" | "live" | "caught" | "clean" | "error";

interface AgentRun {
  runId: string;
  status: AgentStatus;
  sessionId?: string;
  liveViewUrl?: string;
  replayUrl?: string;
  expected?: string;
  observed?: string;
  traceId?: string;
  findingId?: string;
  error?: string;
  startedAt: string;
  log: string[];
}

/** Terminal statuses — polling stops once reached. */
const TERMINAL: Set<AgentStatus> = new Set(["caught", "clean", "error"]);

export function LiveAgentPanel() {
  const [runId, setRunId] = useState<string | null>(null);
  const [agentRun, setAgentRun] = useState<AgentRun | null>(null);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Abort controller for the polling interval cleanup.
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Stop the polling interval and any in-flight fetch.
  const stopPolling = useCallback(() => {
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    abortRef.current?.abort();
  }, []);

  useEffect(() => () => stopPolling(), [stopPolling]);

  // Start polling once we have a runId. Uses setInterval so the async fetch
  // body never runs synchronously inside the effect body — state is updated
  // only inside the async continuation, matching MemoryPanel's pattern.
  useEffect(() => {
    if (!runId) return;

    stopPolling();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const poll = () => {
      void fetch(`/api/agent/status?runId=${runId}`, { signal: ctrl.signal })
        .then((r) => r.json() as Promise<AgentRun>)
        .then((data) => {
          if (ctrl.signal.aborted) return;
          setAgentRun(data);
          if (TERMINAL.has(data.status)) stopPolling();
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          // Non-abort errors: leave existing state in place, keep polling.
          console.error("[LiveAgentPanel] poll error", err);
        });
    };

    // Fire immediately, then every 1500 ms.
    poll();
    intervalRef.current = setInterval(poll, 1500);

    return () => stopPolling();
  }, [runId, stopPolling]);

  const handleStart = useCallback(async () => {
    if (launching) return;
    setLaunching(true);
    setLaunchError(null);
    setAgentRun(null);
    setRunId(null);
    stopPolling();
    try {
      const res = await fetch("/api/agent/start", { method: "POST" });
      const data = (await res.json()) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) {
        throw new Error(data.error ?? `start failed (${res.status})`);
      }
      setRunId(data.runId);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : "failed to start agent");
    } finally {
      setLaunching(false);
    }
  }, [launching, stopPolling]);

  const status = agentRun?.status ?? null;
  const caught = status === "caught";
  const clean = status === "clean";
  const errored = status === "error" || !!launchError;
  const isRunning =
    launching || status === "starting" || status === "live";

  return (
    <Panel label="Live agent · Stagehand + Browserbase" accent="violet">
      {/* Header row: status badge + launch button */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusBadge
          launching={launching}
          status={status}
          launchError={launchError}
        />
        <span className="h-px flex-1 bg-border" />
        <LaunchButton isRunning={isRunning} onClick={handleStart} />
      </div>

      {/* Live View iframe — shown as soon as liveViewUrl is available */}
      {agentRun?.liveViewUrl && (
        <div className="mb-4 overflow-hidden rounded-lg border border-border">
          <iframe
            src={agentRun.liveViewUrl}
            title="Browserbase live view"
            allow="fullscreen"
            allowFullScreen
            className="block h-0 w-full"
            style={{ aspectRatio: "16/9", height: "unset" }}
          />
        </div>
      )}

      {/* CAUGHT banner */}
      {caught && (
        <CaughtBanner
          expected={agentRun?.expected}
          observed={agentRun?.observed}
          findingId={agentRun?.findingId}
          replayUrl={agentRun?.replayUrl}
        />
      )}

      {/* CLEAN outcome */}
      {clean && (
        <div className="rounded-lg border border-emerald/30 bg-emerald/[0.06] px-4 py-3">
          <p className="font-mono text-[13px] text-emerald">
            INVARIANT HOLDS — cart total matches line items. No bug detected this
            run.
          </p>
        </div>
      )}

      {/* Error state */}
      {errored && (
        <div className="rounded-lg border border-accent/30 bg-accent/[0.06] px-4 py-3">
          <p className="font-mono text-[12px] text-accent">
            {launchError ?? agentRun?.error ?? "agent error"}
          </p>
        </div>
      )}

      {/* Live status ticker */}
      {!caught && !clean && !errored && (
        <AgentTicker status={status} launching={launching} run={agentRun} />
      )}

      {/* Rolling log (collapsed to last ~5 lines while running, all when done) */}
      {agentRun && agentRun.log.length > 0 && (
        <LogTail
          lines={agentRun.log}
          done={TERMINAL.has(agentRun.status)}
        />
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function LaunchButton({
  isRunning,
  onClick,
}: {
  isRunning: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isRunning}
      aria-busy={isRunning}
      className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 font-mono text-[12px] font-medium transition-colors ${
        isRunning
          ? "cursor-not-allowed border-violet/40 bg-violet/10 text-violet"
          : "border-accent/50 bg-accent/10 text-accent hover:border-accent hover:bg-accent/20"
      }`}
    >
      {isRunning ? (
        <span className="bh-spin h-3 w-3 rounded-full border-[1.5px] border-violet/40 border-t-violet" />
      ) : (
        <PlayGlyph />
      )}
      {isRunning ? "Running…" : "Run live agent"}
    </button>
  );
}

function StatusBadge({
  launching,
  status,
  launchError,
}: {
  launching: boolean;
  status: AgentStatus | null;
  launchError: string | null;
}) {
  if (launchError) return <Badge tone="crimson">launch error</Badge>;
  if (launching) return <Badge tone="violet">launching…</Badge>;
  if (!status) {
    return (
      <Badge tone="neutral">
        <span className="bh-pulse mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-violet align-middle" />
        idle
      </Badge>
    );
  }
  switch (status) {
    case "starting":
      return <Badge tone="violet">starting…</Badge>;
    case "live":
      return (
        <Badge tone="violet">
          <span className="bh-pulse mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-violet align-middle" />
          live
        </Badge>
      );
    case "caught":
      return <Badge tone="crimson">CAUGHT</Badge>;
    case "clean":
      return <Badge tone="emerald">clean</Badge>;
    case "error":
      return <Badge tone="crimson">error</Badge>;
  }
}

function AgentTicker({
  status,
  launching,
  run,
}: {
  status: AgentStatus | null;
  launching: boolean;
  run: AgentRun | null;
}) {
  if (!status && !launching) {
    return (
      <p className="border-t border-border pt-3 font-mono text-[12px] text-muted">
        Click <span className="text-accent">Run live agent</span> to spawn the
        Stagehand agent. You&apos;ll watch it drive checkout in the iframe above.
      </p>
    );
  }
  const caption =
    status === "starting"
      ? "Agent is booting up…"
      : status === "live"
        ? "Agent is driving the checkout flow live."
        : launching
          ? "Spawning agent process…"
          : "";
  return (
    <p className="flex items-center gap-2 border-t border-border pt-3 font-mono text-[12px] text-foreground/80">
      <span className="bh-pulse h-1.5 w-1.5 rounded-full bg-violet" />
      <span className="text-violet">{caption}</span>
      {run?.startedAt && (
        <span className="ml-auto hidden text-[10px] text-muted sm:inline">
          started · {new Date(run.startedAt).toLocaleTimeString()}
        </span>
      )}
    </p>
  );
}

function CaughtBanner({
  expected,
  observed,
  findingId,
  replayUrl,
}: {
  expected?: string;
  observed?: string;
  findingId?: string;
  replayUrl?: string;
}) {
  return (
    <div className="mb-4 rounded-lg border border-accent/40 bg-accent/[0.08] px-4 py-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-accent">
          BUG CAUGHT
        </span>
        <Badge tone="crimson">order total ≠ line items sum</Badge>
      </div>
      <p className="text-[13px] leading-snug text-foreground/90">
        Order total{" "}
        <span className="font-mono font-semibold text-accent">
          ${observed ?? "26"}
        </span>{" "}
        but line items sum to{" "}
        <span className="font-mono font-semibold text-emerald">
          ${expected ?? "52"}
        </span>
        {" "}— the checkout silently under-charges by{" "}
        <span className="font-mono text-accent">
          ${expected && observed
            ? String(Number(expected) - Number(observed))
            : "26"}
        </span>
        .
      </p>
      {findingId && (
        <p className="mt-2 font-mono text-[11px] text-muted">
          findingId: <span className="text-foreground/80">{findingId}</span>
        </p>
      )}
      {replayUrl && (
        <a
          href={replayUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-accent/50 bg-accent/10 px-3 py-1.5 font-mono text-[11px] font-medium text-accent transition-colors hover:border-accent hover:bg-accent/20"
        >
          Watch replay
          <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" aria-hidden>
            <path
              d="M6 3h7v7M13 3 7 9M9 4H4a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V7"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </a>
      )}
    </div>
  );
}

function LogTail({ lines, done }: { lines: string[]; done: boolean }) {
  const display = done ? lines : lines.slice(-5);
  return (
    <div className="mt-3 rounded-lg border border-border bg-panel-2/60 px-3 py-2.5">
      <div className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
        agent log {done ? `(${lines.length} lines)` : "(last 5 lines)"}
      </div>
      <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-foreground/70">
        {display.join("\n")}
      </pre>
    </div>
  );
}

function PlayGlyph() {
  return (
    <svg viewBox="0 0 20 20" className="h-3 w-3" fill="currentColor" aria-hidden>
      <path d="M6 4.5l9 5.5-9 5.5z" />
    </svg>
  );
}
