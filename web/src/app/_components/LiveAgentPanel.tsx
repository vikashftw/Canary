"use client";

// LiveAgentPanel — Slice 4: Two-phase demo finale.
//
// PHASE 1 ("Run live agent"): enables the bug (POST /api/checkout/bug {enabled:true}),
//   starts run #1, polls, shows iframe #1 + CAUGHT banner.
// PHASE 2 ("Verify fix in a fresh sandbox"): enabled after run #1 is "caught".
//   Disables the bug (POST /api/checkout/bug {enabled:false}), starts run #2,
//   polls, shows iframe #2, then shows the SUCCESS banner when status is "clean".
//
// REACT 19 HOOK SAFETY: state updates inside useEffect bodies are NEVER called
// synchronously. The polling async function is launched with void inside a
// setInterval callback — state is updated only inside the async .then/.catch
// continuations, never at the top level of the effect body. This matches the
// pattern established by MemoryPanel and SimilarPanel, extended to two runs.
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
  // --- Run 1 state ---
  const [run1Id, setRun1Id] = useState<string | null>(null);
  const [run1, setRun1] = useState<AgentRun | null>(null);
  const [launching1, setLaunching1] = useState(false);
  const [launchError1, setLaunchError1] = useState<string | null>(null);

  // --- Run 2 state ---
  const [run2Id, setRun2Id] = useState<string | null>(null);
  const [run2, setRun2] = useState<AgentRun | null>(null);
  const [launching2, setLaunching2] = useState(false);
  const [launchError2, setLaunchError2] = useState<string | null>(null);

  // Each run gets its own interval ref + abort ref, matching the original
  // single-run pattern exactly (two independent ref pairs).
  const interval1Ref = useRef<ReturnType<typeof setInterval> | null>(null);
  const abort1Ref = useRef<AbortController | null>(null);

  const interval2Ref = useRef<ReturnType<typeof setInterval> | null>(null);
  const abort2Ref = useRef<AbortController | null>(null);

  const stopPolling1 = useCallback(() => {
    if (interval1Ref.current !== null) {
      clearInterval(interval1Ref.current);
      interval1Ref.current = null;
    }
    abort1Ref.current?.abort();
  }, []);

  const stopPolling2 = useCallback(() => {
    if (interval2Ref.current !== null) {
      clearInterval(interval2Ref.current);
      interval2Ref.current = null;
    }
    abort2Ref.current?.abort();
  }, []);

  // Cleanup both on unmount.
  useEffect(
    () => () => {
      stopPolling1();
      stopPolling2();
    },
    [stopPolling1, stopPolling2],
  );

  // --- Polling effect for run 1 ---
  // Safe pattern: interval fires the async fetch; state is set only inside
  // the async .then/.catch — never synchronously in the effect body itself.
  useEffect(() => {
    if (!run1Id) return;

    stopPolling1();
    const ctrl = new AbortController();
    abort1Ref.current = ctrl;

    const poll = () => {
      void fetch(`/api/agent/status?runId=${run1Id}`, { signal: ctrl.signal })
        .then((r) => r.json() as Promise<AgentRun>)
        .then((data) => {
          if (ctrl.signal.aborted) return;
          setRun1(data);
          if (TERMINAL.has(data.status)) stopPolling1();
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          console.error("[LiveAgentPanel] run1 poll error", err);
        });
    };

    poll();
    interval1Ref.current = setInterval(poll, 1500);

    return () => stopPolling1();
  }, [run1Id, stopPolling1]);

  // --- Polling effect for run 2 ---
  useEffect(() => {
    if (!run2Id) return;

    stopPolling2();
    const ctrl = new AbortController();
    abort2Ref.current = ctrl;

    const poll = () => {
      void fetch(`/api/agent/status?runId=${run2Id}`, { signal: ctrl.signal })
        .then((r) => r.json() as Promise<AgentRun>)
        .then((data) => {
          if (ctrl.signal.aborted) return;
          setRun2(data);
          if (TERMINAL.has(data.status)) stopPolling2();
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          console.error("[LiveAgentPanel] run2 poll error", err);
        });
    };

    poll();
    interval2Ref.current = setInterval(poll, 1500);

    return () => stopPolling2();
  }, [run2Id, stopPolling2]);

  // --- Phase 1: enable bug, then start run #1 ---
  const handleStartRun1 = useCallback(async () => {
    if (launching1) return;
    setLaunching1(true);
    setLaunchError1(null);
    setRun1(null);
    setRun1Id(null);
    stopPolling1();
    // Reset run 2 as well so a full re-demo starts clean.
    setRun2(null);
    setRun2Id(null);
    stopPolling2();
    try {
      // Ensure bug is ON so the demo is always repeatable.
      await fetch("/api/checkout/bug", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      });
      const res = await fetch("/api/agent/start", { method: "POST" });
      const data = (await res.json()) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) {
        throw new Error(data.error ?? `start failed (${res.status})`);
      }
      setRun1Id(data.runId);
    } catch (err) {
      setLaunchError1(
        err instanceof Error ? err.message : "failed to start agent",
      );
    } finally {
      setLaunching1(false);
    }
  }, [launching1, stopPolling1, stopPolling2]);

  // --- Phase 2: disable bug (apply fix), then start run #2 ---
  const handleStartRun2 = useCallback(async () => {
    if (launching2) return;
    setLaunching2(true);
    setLaunchError2(null);
    setRun2(null);
    setRun2Id(null);
    stopPolling2();
    try {
      // Apply the fix — bug OFF means the correct total ($52) is returned.
      await fetch("/api/checkout/bug", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      });
      const res = await fetch("/api/agent/start", { method: "POST" });
      const data = (await res.json()) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) {
        throw new Error(data.error ?? `start failed (${res.status})`);
      }
      setRun2Id(data.runId);
    } catch (err) {
      setLaunchError2(
        err instanceof Error ? err.message : "failed to start verification",
      );
    } finally {
      setLaunching2(false);
    }
  }, [launching2, stopPolling2]);

  // --- Derived state ---
  const status1 = run1?.status ?? null;
  const status2 = run2?.status ?? null;

  const run1Caught = status1 === "caught";
  const run1Errored = status1 === "error" || !!launchError1;
  const run1Running = launching1 || status1 === "starting" || status1 === "live";

  const run2Clean = status2 === "clean";
  const run2Errored = status2 === "error" || !!launchError2;
  const run2Running = launching2 || status2 === "starting" || status2 === "live";

  // Phase 2 button is enabled only once run #1 has reached "caught".
  const canStartRun2 = run1Caught && !run2Running && !run2Clean && !run2Errored;
  const phase2Started = !!run2Id || launching2;

  return (
    <Panel label="Live agent · Stagehand + Browserbase" accent="violet">
      {/* ------------------------------------------------------------------ */}
      {/* PHASE 1 — bug detection                                             */}
      {/* ------------------------------------------------------------------ */}
      <div className="mb-5">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <PhaseLabel index={1} label="Detect the bug" />
          <StatusBadge
            launching={launching1}
            status={status1}
            launchError={launchError1}
          />
          <span className="h-px flex-1 bg-border" />
          <LaunchButton
            isRunning={run1Running}
            onClick={handleStartRun1}
            label="Run live agent"
          />
        </div>

        {/* Run 1 live-view iframe */}
        {run1?.liveViewUrl && (
          <RunIframe
            src={run1.liveViewUrl}
            title="Run 1 — bug detection · Browserbase live view"
            runLabel="1 · catching the bug"
            accent="crimson"
          />
        )}

        {/* CAUGHT banner */}
        {run1Caught && (
          <CaughtBanner
            expected={run1?.expected}
            observed={run1?.observed}
            findingId={run1?.findingId}
            replayUrl={run1?.replayUrl}
          />
        )}

        {/* Error state for run 1 */}
        {run1Errored && (
          <div className="rounded-lg border border-accent/30 bg-accent/[0.06] px-4 py-3">
            <p className="font-mono text-[12px] text-accent">
              {launchError1 ?? run1?.error ?? "agent error"}
            </p>
          </div>
        )}

        {/* Live status ticker for run 1 */}
        {!run1Caught && !run1Errored && (
          <AgentTicker
            status={status1}
            launching={launching1}
            run={run1}
            idleHint={
              <>
                Click <span className="text-accent">Run live agent</span> to
                spawn the Stagehand agent. You&apos;ll watch it drive checkout
                in the iframe above.
              </>
            }
          />
        )}

        {/* Run 1 rolling log */}
        {run1 && run1.log.length > 0 && (
          <LogTail lines={run1.log} done={TERMINAL.has(run1.status)} />
        )}
      </div>

      {/* Divider between phases */}
      <div className="relative my-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-border" />
        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
          then
        </span>
        <span className="h-px flex-1 bg-border" />
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* PHASE 2 — fix verification                                          */}
      {/* ------------------------------------------------------------------ */}
      <div>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <PhaseLabel index={2} label="Verify the fix" />
          {phase2Started && (
            <StatusBadge
              launching={launching2}
              status={status2}
              launchError={launchError2}
            />
          )}
          <span className="h-px flex-1 bg-border" />
          <VerifyButton
            isRunning={run2Running}
            enabled={canStartRun2}
            onClick={handleStartRun2}
          />
        </div>

        {/* Hint when waiting for phase 1 to complete */}
        {!phase2Started && !run1Caught && (
          <p className="font-mono text-[12px] text-muted">
            Complete Phase 1 (catch the bug) to unlock this step.
          </p>
        )}

        {/* Run 2 live-view iframe */}
        {run2?.liveViewUrl && (
          <RunIframe
            src={run2.liveViewUrl}
            title="Run 2 — fix verification · Browserbase live view"
            runLabel="2 · fix verified"
            accent="emerald"
          />
        )}

        {/* SUCCESS banner */}
        {run2Clean && (
          <SuccessBanner
            expected={run2?.expected}
            observed={run2?.observed}
            replayUrl={run2?.replayUrl}
          />
        )}

        {/* Error state for run 2 */}
        {run2Errored && (
          <div className="rounded-lg border border-accent/30 bg-accent/[0.06] px-4 py-3">
            <p className="font-mono text-[12px] text-accent">
              {launchError2 ?? run2?.error ?? "agent error"}
            </p>
          </div>
        )}

        {/* Live status ticker for run 2 */}
        {phase2Started && !run2Clean && !run2Errored && (
          <AgentTicker
            status={status2}
            launching={launching2}
            run={run2}
            idleHint={
              <>
                Agent starting — verifying the fix in a fresh Browserbase
                sandbox.
              </>
            }
          />
        )}

        {/* Run 2 rolling log */}
        {run2 && run2.log.length > 0 && (
          <LogTail lines={run2.log} done={TERMINAL.has(run2.status)} />
        )}
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function PhaseLabel({ index, label }: { index: number; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-violet/20 font-mono text-[10px] font-bold text-violet">
        {index}
      </span>
      <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
        {label}
      </span>
    </span>
  );
}

function LaunchButton({
  isRunning,
  onClick,
  label,
}: {
  isRunning: boolean;
  onClick: () => void;
  label: string;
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
      {isRunning ? "Running…" : label}
    </button>
  );
}

function VerifyButton({
  isRunning,
  enabled,
  onClick,
}: {
  isRunning: boolean;
  enabled: boolean;
  onClick: () => void;
}) {
  const active = enabled && !isRunning;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!active}
      aria-busy={isRunning}
      className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 font-mono text-[12px] font-medium transition-colors ${
        isRunning
          ? "cursor-not-allowed border-emerald/40 bg-emerald/10 text-emerald"
          : active
            ? "border-emerald/50 bg-emerald/10 text-emerald hover:border-emerald hover:bg-emerald/20"
            : "cursor-not-allowed border-border bg-panel-2/40 text-muted opacity-50"
      }`}
    >
      {isRunning ? (
        <span className="bh-spin h-3 w-3 rounded-full border-[1.5px] border-emerald/40 border-t-emerald" />
      ) : (
        <ShieldGlyph />
      )}
      {isRunning ? "Verifying…" : "Verify fix in a fresh sandbox"}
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

function RunIframe({
  src,
  title,
  runLabel,
  accent,
}: {
  src: string;
  title: string;
  runLabel: string;
  accent: "crimson" | "emerald";
}) {
  const borderColor =
    accent === "emerald" ? "border-emerald/30" : "border-accent/30";
  const labelColor = accent === "emerald" ? "text-emerald" : "text-accent";
  const dotColor = accent === "emerald" ? "bg-emerald" : "bg-accent";
  return (
    <div className={`mb-4 overflow-hidden rounded-lg border ${borderColor}`}>
      <div
        className={`flex items-center gap-2 border-b ${borderColor} bg-panel-2/40 px-3 py-1.5`}
      >
        <span className={`inline-block h-1.5 w-1.5 rounded-full ${dotColor}`} />
        <span
          className={`font-mono text-[10px] uppercase tracking-[0.14em] ${labelColor}`}
        >
          run {runLabel}
        </span>
      </div>
      <iframe
        src={src}
        title={title}
        allow="fullscreen"
        allowFullScreen
        className="block h-0 w-full"
        style={{ aspectRatio: "16/9", height: "unset" }}
      />
    </div>
  );
}

function AgentTicker({
  status,
  launching,
  run,
  idleHint,
}: {
  status: AgentStatus | null;
  launching: boolean;
  run: AgentRun | null;
  idleHint: React.ReactNode;
}) {
  if (!status && !launching) {
    return (
      <p className="border-t border-border pt-3 font-mono text-[12px] text-muted">
        {idleHint}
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
          <ExternalLinkGlyph />
        </a>
      )}
    </div>
  );
}

function SuccessBanner({
  expected,
  observed,
  replayUrl,
}: {
  expected?: string;
  observed?: string;
  replayUrl?: string;
}) {
  const total = observed ?? "52";
  const line = expected ?? "52";
  return (
    <div className="mb-4 rounded-lg border border-emerald/40 bg-emerald/[0.08] px-4 py-5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="font-mono text-[13px] font-bold uppercase tracking-[0.18em] text-emerald">
          FIX VERIFIED
        </span>
        <Badge tone="emerald">invariant holds</Badge>
      </div>
      <p className="text-[14px] leading-snug text-foreground/90">
        FIX VERIFIED — order total{" "}
        <span className="font-mono font-semibold text-emerald">${total}</span>{" "}
        matches the line items{" "}
        <span className="font-mono font-semibold text-emerald">${line}</span>,
        in a fresh Browserbase sandbox.
      </p>
      {replayUrl && (
        <a
          href={replayUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-emerald/50 bg-emerald/10 px-3 py-1.5 font-mono text-[11px] font-medium text-emerald transition-colors hover:border-emerald hover:bg-emerald/20"
        >
          Watch verification replay
          <ExternalLinkGlyph />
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
    <svg
      viewBox="0 0 20 20"
      className="h-3 w-3"
      fill="currentColor"
      aria-hidden
    >
      <path d="M6 4.5l9 5.5-9 5.5z" />
    </svg>
  );
}

function ShieldGlyph() {
  return (
    <svg
      viewBox="0 0 20 20"
      className="h-3 w-3"
      fill="none"
      aria-hidden
    >
      <path
        d="M10 2 3 5.5v5C3 14 6.5 17.5 10 18.5 13.5 17.5 17 14 17 10.5v-5L10 2z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M7 10l2 2 4-4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ExternalLinkGlyph() {
  return (
    <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" aria-hidden>
      <path
        d="M6 3h7v7M13 3 7 9M9 4H4a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V7"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
