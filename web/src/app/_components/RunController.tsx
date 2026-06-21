"use client";

// RunController — the live, run-driven heart of the dashboard.
//
// Owns the run lifecycle and LIVE-DRIVES the loop:
//   • the "Run demo" button POSTs /api/run (seed → Finding → Resolution),
//   • then walks the returned phases on a timed cadence (each phase's dwellMs),
//   • feeding the run's progress into the loop stepper, the hero stats, and the
//     detail panels — which reveal progressively as the run reaches each beat.
//
// The state machine (lib/run-machine) maps progress → UI state, so the screen is
// a function of the run, not a static fixture. Before any run it shows the seeded
// idle preview (handed down from the server as serializable props), so the page
// is fully populated and polished on first paint.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Finding, Resolution } from "@engine/contracts";
import type { Trace } from "@/lib/demo-data";
import type { PhaseSpec } from "@/lib/scenario";
import {
  DONE_INDEX,
  IDLE_INDEX,
  livePhase,
  reached,
  statsForRun,
  stepsForRun,
  type RunPayload,
  type RunState,
} from "@/lib/run-machine";

import { Panel, Badge, Stat, Code } from "./ui";
import { LoopStepper } from "./LoopStepper";
import { TracePanel } from "./TracePanel";
import { DiffView } from "./DiffView";
import { MemoryPanel } from "./MemoryPanel";
import { SimilarPanel } from "./SimilarPanel";

export interface RunSeed {
  finding: Finding;
  resolution: Resolution; // idle preview (cached canonical) until a run produces one
  trace: Trace;
}

export function RunController({ seed }: { seed: RunSeed }) {
  const [runState, setRunState] = useState<RunState>("idle");
  const [phaseIndex, setPhaseIndex] = useState<number>(IDLE_INDEX);
  const [run, setRun] = useState<RunPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  // #5 Sentry-Triggered Run: provenance of the current run — set when a Sentry
  // webhook auto-launched it (rendered as the "Triggered by Sentry" badge).
  const [sentryTrigger, setSentryTrigger] = useState<{
    title: string;
    shortId: string | null;
  } | null>(null);

  // Track scheduled phase-advance timers so we can cancel on unmount / re-run.
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const clearTimers = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);

  // BUG-5 fix: guard overlapping runs from racing the phase state.
  //   • `runIdRef` is a monotonic generation; a stale in-flight POST that
  //     resolves AFTER a newer run started is ignored (its id != the current one).
  //   • `abortRef` aborts the prior in-flight fetch when a new run starts / on
  //     unmount, so two completions can never both call setRun/playPhases.
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // Mirror runState into a ref so the Sentry poll reads the live value without
  // re-subscribing the interval on every transition.
  const runStateRef = useRef(runState);
  useEffect(() => {
    runStateRef.current = runState;
  }, [runState]);
  useEffect(
    () => () => {
      clearTimers();
      abortRef.current?.abort();
    },
    [clearTimers],
  );

  // Walk the phases on their dwell cadence, advancing phaseIndex live.
  const playPhases = useCallback(
    (phases: PhaseSpec[]) => {
      clearTimers();
      setPhaseIndex(0);
      let elapsed = 0;
      phases.forEach((spec, i) => {
        elapsed += spec.dwellMs;
        const isLast = i === phases.length - 1;
        timers.current.push(
          setTimeout(() => {
            // After a phase's dwell, advance to the next phase (or to DONE).
            setPhaseIndex(isLast ? DONE_INDEX : i + 1);
            if (isLast) setRunState("complete");
          }, elapsed),
        );
      });
    },
    [clearTimers],
  );

  const handleRun = useCallback(async () => {
    if (runState === "running") return;
    // Start a new run generation; abort any prior in-flight POST so it can't
    // resolve into THIS run's state (race guard — see BUG-5 note above).
    abortRef.current?.abort();
    const myRunId = ++runIdRef.current;
    const controller = new AbortController();
    abortRef.current = controller;

    clearTimers();
    setError(null);
    setRun(null);
    setPhaseIndex(IDLE_INDEX);
    setRunState("running");
    try {
      const res = await fetch("/api/run", { method: "POST", signal: controller.signal });
      const data = (await res.json()) as RunPayload | { ok: false; error: string };
      // A newer run superseded this one while it was in flight — drop the result.
      if (runIdRef.current !== myRunId) return;
      if (!res.ok || data.ok !== true) {
        throw new Error("error" in data ? data.error : `run failed (${res.status})`);
      }
      setRun(data);
      playPhases(data.phases);
    } catch (err) {
      // Aborted (superseded) or stale completion → leave the current run alone.
      if (controller.signal.aborted || runIdRef.current !== myRunId) return;
      clearTimers();
      setRunState("error");
      setError(err instanceof Error ? err.message : "run failed");
      setPhaseIndex(IDLE_INDEX);
    }
  }, [runState, clearTimers, playPhases]);

  // #5 Sentry-Triggered Run: poll the webhook bridge. When Sentry pushed a
  // trigger (judge clicked "regress" in the Sentry UI → POST /api/sentry-webhook),
  // the GET consumes it and we auto-launch the loop with a provenance badge —
  // Sentry runs the loop itself. Offline (no webhook) the GET returns null and
  // nothing changes. The run goes through the same race-guarded handleRun path.
  useEffect(() => {
    const id = setInterval(async () => {
      if (runStateRef.current === "running") return; // never interrupt a run
      try {
        const res = await fetch("/api/sentry-webhook");
        if (!res.ok) return;
        const data = (await res.json()) as {
          trigger?: { title?: string; shortId?: string | null } | null;
        };
        if (data.trigger) {
          setSentryTrigger({
            title: data.trigger.title ?? "Sentry issue",
            shortId: data.trigger.shortId ?? null,
          });
          handleRun();
        }
      } catch {
        /* poll error — ignore, retry next tick */
      }
    }, 3000);
    return () => clearInterval(id);
  }, [handleRun]);

  // Active run data (live resolution once produced, else the seeded preview).
  const resolution = run?.resolution ?? seed.resolution;
  const finding = run?.finding ?? seed.finding;
  const trace = run?.trace ?? seed.trace;
  // "Open in Sentry" deep-link — only set when the run pulled a REAL live trace
  // (the seeded idle preview has none, so no link shows on a fixture trace).
  const traceUrl = run?.traceUrl ?? null;
  const regressionFlagged = run?.regressionFlagged ?? false;

  const steps = stepsForRun(phaseIndex, { regressionFlagged });
  const stats = statsForRun(phaseIndex, run ? resolution : null);
  const live = livePhase(phaseIndex);

  const showCaught = reached(phaseIndex, "caught");
  const showTrace = reached(phaseIndex, "trace");
  const showTriage = reached(phaseIndex, "triage");
  const showTest = reached(phaseIndex, "test");
  const idle = phaseIndex === IDLE_INDEX;

  return (
    <>
      {/* ── Hero stats (live) ───────────────────────────────────────────── */}
      <div className="mt-7 grid grid-cols-2 gap-3 sm:max-w-2xl sm:grid-cols-4">
        <Stat value={stats.oraclesActive} label="oracles active" tone="violet" />
        <Stat value={stats.bugsCaught} label="silent bugs caught" tone="crimson" />
        <Stat value={stats.testsManufactured} label="tests manufactured" tone="emerald" />
        <Stat
          value={<span className="capitalize">{stats.status.replace(/-/g, " ")}</span>}
          label="loop status"
          tone={runState === "complete" ? "emerald" : "violet"}
        />
      </div>

      {/* ── The loop + run control ──────────────────────────────────────── */}
      <section className="mt-12">
        <div className="mb-5 flex items-center gap-3">
          <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
            The loop · one seeded bug
          </h2>
          {sentryTrigger && (
            <Badge tone="violet">
              ⚡ Triggered by Sentry
              {sentryTrigger.shortId ? ` · ${sentryTrigger.shortId}` : ""}
            </Badge>
          )}
          <span className="h-px flex-1 bg-border" />
          <RunButton state={runState} onRun={handleRun} />
        </div>

        <div className="rounded-xl border border-border bg-panel/60 px-5 py-7 sm:px-8">
          <LoopStepper steps={steps} />
          <RunTicker state={runState} live={live} error={error} startedAt={run?.startedAt} />
        </div>
      </section>

      {/* ── Redis recall: the moment a bug is caught, memory says we've seen it ── */}
      <section className="mt-8">
        <Reveal shown={idle || showCaught} dim={idle}>
          <SimilarPanel active={idle || showCaught} />
        </Reveal>
      </section>

      {/* ── Detail grid (reveals as the run reaches each beat) ───────────── */}
      <section className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Invariant: expected vs observed */}
        <Reveal shown={idle || showCaught} dim={idle}>
          <Panel label={`Caught · ${finding.area}`} accent="crimson">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <Badge tone="crimson">observed ≠ expected</Badge>
              <Badge tone="neutral">source: {finding.source}</Badge>
              {finding.severityHint && (
                <Badge tone="amber">severity: {finding.severityHint}</Badge>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-emerald/25 bg-emerald/[0.05] p-4">
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-emerald">
                  Expected
                </div>
                <p className="mt-1.5 text-sm leading-snug text-foreground">
                  {finding.expected}
                </p>
              </div>
              <div className="rounded-lg border border-accent/30 bg-accent/[0.06] p-4">
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-accent">
                  Observed
                </div>
                <p className="mt-1.5 text-sm leading-snug text-foreground">
                  {finding.observed}
                </p>
              </div>
            </div>
            <div className="mt-4">
              <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                Repro steps
              </div>
              <ol className="space-y-1.5">
                {finding.reproSteps.map((step, i) => (
                  <li
                    key={i}
                    className="flex items-center gap-2.5 text-[13px] text-foreground/85"
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-panel-2 font-mono text-[10px] text-muted">
                      {i + 1}
                    </span>
                    {step}
                  </li>
                ))}
              </ol>
            </div>
          </Panel>
        </Reveal>

        {/* Sentry trace waterfall + the agent's root cause, pinned to the issue */}
        <Reveal shown={idle || showTrace} dim={idle}>
          <TracePanel
            trace={trace}
            traceUrl={traceUrl}
            rootCause={
              (idle || showTrace) && resolution.confirmed && resolution.rootCause
                ? { text: resolution.rootCause, pinned: !idle && Boolean(traceUrl) }
                : null
            }
          />
        </Reveal>

        {/* Root cause + fix diff */}
        <Reveal shown={idle || showTriage} dim={idle}>
          <Panel label="Triage · root cause + fix" accent="emerald">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge tone={resolution.confirmed ? "crimson" : "neutral"}>
                {resolution.confirmed ? "confirmed real" : "false positive"}
              </Badge>
              <Badge tone="violet">fix → finding {finding.id.slice(0, 18)}…</Badge>
            </div>
            <p className="mb-4 text-[13px] leading-relaxed text-foreground/85">
              {resolution.rootCause}
            </p>
            <DiffView diff={resolution.fixDiff} />
          </Panel>
        </Reveal>

        {/* Regression test + watch */}
        <Reveal shown={idle || showTest} dim={idle}>
          <Panel label="Regression · test + watch" accent="emerald">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
                  Manufactured test
                </div>
                <div className="mt-1.5">
                  <Code>{resolution.regressionTestPath}</Code>
                </div>
              </div>
              <Badge tone={showTest && resolution.verified ? "emerald" : "amber"}>
                {showTest && resolution.verified ? "✓ passing" : "pending"}
              </Badge>
            </div>

            <p className="mt-4 text-[13px] leading-relaxed text-muted">
              The fix lands and the test locks it in — the suite grows into the
              case nobody tested. The Sentry issue is marked{" "}
              <span className="text-emerald">resolved</span>; if the bug ever
              recurs, Sentry flags it{" "}
              <span className="text-amber">regressed</span> and it resurfaces here.
            </p>

            <div className="mt-5 grid grid-cols-3 gap-2">
              <MiniState label="confirmed" on={showTriage && resolution.confirmed} />
              <MiniState label="verified" on={showTest && resolution.verified} />
              <MiniState
                label={showTriage ? resolution.status : "pending"}
                on={showTest && resolution.status === "fixed"}
              />
            </div>
          </Panel>
        </Reveal>
      </section>

      {/* ── The regression beat: Sentry issue-state timeline (full width) ──── */}
      <section className="mt-8">
        <Reveal shown={idle || showTest} dim={idle}>
          <MemoryPanel active={showTest} />
        </Reveal>
      </section>
    </>
  );
}

/** The one-click run trigger; label + affordance reflect run state. */
function RunButton({ state, onRun }: { state: RunState; onRun: () => void }) {
  const running = state === "running";
  const label =
    state === "running"
      ? "Running…"
      : state === "complete"
        ? "Re-run demo"
        : state === "error"
          ? "Retry"
          : "Run demo";
  return (
    <button
      type="button"
      onClick={onRun}
      disabled={running}
      aria-busy={running}
      className={`group inline-flex items-center gap-2 rounded-full border px-4 py-1.5 font-mono text-[12px] font-medium transition-colors ${
        running
          ? "cursor-not-allowed border-violet/40 bg-violet/10 text-violet"
          : "border-accent/50 bg-accent/10 text-accent hover:border-accent hover:bg-accent/20"
      }`}
    >
      {running ? (
        <span className="bh-spin h-3 w-3 rounded-full border-[1.5px] border-violet/40 border-t-violet" />
      ) : (
        <PlayGlyph />
      )}
      {label}
    </button>
  );
}

/** Live status line under the stepper: the active phase, or run outcome. */
function RunTicker({
  state,
  live,
  error,
  startedAt,
}: {
  state: RunState;
  live: PhaseSpec | null;
  error: string | null;
  startedAt?: string;
}) {
  if (state === "error") {
    return (
      <p className="mt-6 border-t border-border pt-4 font-mono text-[12px] text-accent">
        ✗ run failed — {error}
      </p>
    );
  }
  if (state === "idle") {
    return (
      <p className="mt-6 border-t border-border pt-4 font-mono text-[12px] text-muted">
        Seeded checkout-total bug staged. Hit{" "}
        <span className="text-accent">Run demo</span> to play the full loop end to
        end.
      </p>
    );
  }
  if (state === "complete") {
    return (
      <p className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-4 font-mono text-[12px]">
        <span className="text-emerald">✓ loop complete</span>
        <span className="text-muted">
          — bug caught, root-caused, fixed, and locked behind a regression test.
          Sentry now watches for recurrence.
        </span>
      </p>
    );
  }
  // running
  return (
    <p className="mt-6 flex items-center gap-2 border-t border-border pt-4 font-mono text-[12px] text-foreground/80">
      <span className="bh-pulse h-1.5 w-1.5 rounded-full bg-violet" />
      <span className="text-violet">{live?.title ?? "running"}</span>
      <span className="text-muted">— {live?.caption}</span>
      {startedAt && (
        <span className="ml-auto hidden text-[10px] text-muted sm:inline">
          run · {new Date(startedAt).toLocaleTimeString()}
        </span>
      )}
    </p>
  );
}

/** Progressive reveal wrapper: fades a panel in once the run reaches its beat. */
function Reveal({
  shown,
  dim,
  children,
}: {
  shown: boolean;
  dim?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`transition-all duration-500 ${
        shown ? "opacity-100 translate-y-0" : "pointer-events-none translate-y-2 opacity-0"
      } ${dim ? "opacity-60" : ""}`}
      aria-hidden={!shown}
    >
      {children}
    </div>
  );
}

function MiniState({ label, on }: { label: string; on: boolean }) {
  return (
    <div
      className={`rounded-lg border px-3 py-2 transition-colors ${
        on ? "border-emerald/25 bg-emerald/[0.05]" : "border-border bg-panel-2"
      }`}
    >
      <div className="flex items-center gap-1.5">
        <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-emerald" : "bg-muted"}`} />
        <span
          className={`truncate font-mono text-[11px] capitalize ${
            on ? "text-emerald" : "text-muted"
          }`}
        >
          {label.replace(/-/g, " ")}
        </span>
      </div>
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
