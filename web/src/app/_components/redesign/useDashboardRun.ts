"use client";

// useDashboardRun — the choreographed loop state machine, ported 1:1 from the
// Claude Design prototype's DCLogic class (`Bloodhound Dashboard.dc.html`).
//
// It owns runState / phaseIndex / memoryRegressed / flash and walks the 7 phases
// on their dwell cadence, deriving a fully-typed `DashboardView` for the panels.
//
// LIVE SEAM (fail-soft): when `liveAgent` is enabled, `run()` ALSO starts the real
// Stagehand + Browserbase agent (/api/agent/start) and polls /api/agent/status for
// a `liveViewUrl`, which BrowserPlayback slots into the chrome frame. The
// choreography runs on its own timers regardless, so visuals are guaranteed even
// if the agent is unconfigured or errors — the static checkout simply stays.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AuditTone,
  AuditVM,
  DashboardActions,
  DashboardView,
  IssueState,
  PhaseKey,
  StepStatus,
  StepVM,
  TimelineStageVM,
} from "./types";

interface PhaseSpec {
  key: PhaseKey;
  title: string;
  caption: string;
  dwellMs: number;
}

const PHASES: PhaseSpec[] = [
  { key: "green", title: "Tests green", caption: "CI passing · Sentry quiet", dwellMs: 900 },
  { key: "explore", title: "Explore", caption: "Agent drives checkout", dwellMs: 1500 },
  { key: "caught", title: "Caught", caption: "Silent bug surfaced", dwellMs: 1600 },
  { key: "trace", title: "Sentry trace", caption: "Correlated transaction", dwellMs: 1600 },
  { key: "triage", title: "Triage + fix", caption: "Root cause · diff", dwellMs: 1700 },
  { key: "test", title: "Regression test", caption: "Written · passing", dwellMs: 1600 },
  { key: "regressed", title: "Regression watch", caption: "Sentry armed", dwellMs: 1200 },
];
const ORDER: PhaseKey[] = PHASES.map((p) => p.key);

interface AuditDef {
  at: number;
  lead: string;
  detail: string;
  tone: AuditTone;
  caught?: boolean;
}
const AUDIT: AuditDef[] = [
  { at: 0, lead: "Tests green · Sentry quiet", detail: "the app looks perfectly healthy", tone: "muted" },
  { at: 1, lead: "Declared an invariant", detail: "cart total must equal the sum of line items", tone: "ink" },
  { at: 1, lead: "Drove checkout as a chaos-user", detail: "added the same $10 item twice", tone: "ink" },
  { at: 2, lead: "Caught a silent bug", detail: "total shows $10 — expected $20", tone: "clay", caught: true },
  { at: 3, lead: "Pulled the correlated Sentry trace", detail: "the only durable evidence of the bug", tone: "ink" },
  { at: 3, lead: "computeCartTotal logged the smoking gun", detail: "total_quantity = 2 yet subtotal = $10", tone: "ink" },
  { at: 4, lead: "Root cause found", detail: "computeTotal never multiplies by quantity", tone: "ink" },
  { at: 4, lead: "Emitted a minimal fix", detail: "one-line unified diff", tone: "green" },
  { at: 5, lead: "Wrote a regression test", detail: "ran it — passing ✓", tone: "green" },
  { at: 6, lead: "Marked the Sentry issue resolved", detail: "now watching for recurrence", tone: "green" },
];

const LIVE_CAPTION: Record<PhaseKey, string> = {
  green: "CI passing. Sentry quiet. The app looks healthy.",
  explore: "Browser agent drives checkout as a chaos-user, asserting invariants.",
  caught: "Silent bug: total shows $10 (expected $20).",
  trace: "Correlated backend transaction pulled by traceId — the smoking gun.",
  triage: "Root cause found; engine emits a minimal unified diff.",
  test: "Playwright test written, run, and passing — the fix is locked in.",
  regressed: "Issue resolved on fix. If it recurs, Sentry flags it regressed.",
};

export type RunSpeed = "slow" | "normal" | "fast";

export interface UseDashboardRunOpts {
  autoPlay?: boolean;
  runSpeed?: RunSpeed;
  /** Start the real Stagehand/Browserbase agent on Run (fail-soft). Default true. */
  liveAgent?: boolean;
}

const TERMINAL_AGENT = new Set(["caught", "clean", "error"]);

export function useDashboardRun(opts: UseDashboardRunOpts = {}): {
  view: DashboardView;
  actions: DashboardActions;
} {
  const { autoPlay = false, runSpeed = "normal", liveAgent = true } = opts;

  const [runState, setRunState] = useState<"idle" | "running" | "complete" | "error">("idle");
  const [phaseIndex, setPhaseIndex] = useState<number>(-1);
  const [memoryRegressed, setMemoryRegressed] = useState(false);
  const [flash, setFlash] = useState(false);
  const [liveViewUrl, setLiveViewUrl] = useState<string | null>(null);

  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const agentPoll = useRef<ReturnType<typeof setInterval> | null>(null);
  const agentAbort = useRef<AbortController | null>(null);

  const clearTimers = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);
  const stopAgentPoll = useCallback(() => {
    if (agentPoll.current !== null) {
      clearInterval(agentPoll.current);
      agentPoll.current = null;
    }
    agentAbort.current?.abort();
    agentAbort.current = null;
  }, []);

  const speedMul = runSpeed === "slow" ? 1.5 : runSpeed === "fast" ? 0.6 : 1;

  // ── live agent seam (fail-soft) ──────────────────────────────────────────
  const startLiveAgent = useCallback(() => {
    if (!liveAgent) return;
    stopAgentPoll();
    setLiveViewUrl(null);
    const ctrl = new AbortController();
    agentAbort.current = ctrl;
    void (async () => {
      try {
        await fetch("/api/checkout/bug", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: true }),
          signal: ctrl.signal,
        }).catch(() => {});
        const res = await fetch("/api/agent/start", { method: "POST", signal: ctrl.signal });
        const data = (await res.json()) as { runId?: string; error?: string };
        if (!res.ok || !data.runId) return; // unconfigured → stay choreographed
        const runId = data.runId;
        const poll = () => {
          void fetch(`/api/agent/status?runId=${runId}`, { signal: ctrl.signal })
            .then((r) => r.json() as Promise<{ status?: string; liveViewUrl?: string }>)
            .then((s) => {
              if (ctrl.signal.aborted) return;
              if (s.liveViewUrl) setLiveViewUrl(s.liveViewUrl);
              if (s.status && TERMINAL_AGENT.has(s.status)) stopAgentPoll();
            })
            .catch(() => {});
        };
        poll();
        agentPoll.current = setInterval(poll, 1500);
      } catch {
        /* fail-soft — choreography continues */
      }
    })();
  }, [liveAgent, stopAgentPoll]);

  const run = useCallback(
    (viaSentry: boolean) => {
      void viaSentry; // provenance not surfaced in this layout; kept for parity
      clearTimers();
      setRunState("running");
      setPhaseIndex(0);
      setMemoryRegressed(false);
      setFlash(false);

      let elapsed = 0;
      PHASES.forEach((spec, i) => {
        elapsed += spec.dwellMs * speedMul;
        const isLast = i === PHASES.length - 1;
        const at = elapsed;
        timers.current.push(
          setTimeout(() => {
            setPhaseIndex(isLast ? 7 : i + 1);
            setRunState(isLast ? "complete" : "running");
          }, at),
        );
      });
      // caught-beat flash when phase 2 (caught) becomes live
      const caughtAt = (PHASES[0].dwellMs + PHASES[1].dwellMs) * speedMul;
      timers.current.push(
        setTimeout(() => {
          setFlash(true);
          timers.current.push(setTimeout(() => setFlash(false), 700));
        }, caughtAt),
      );

      startLiveAgent();
    },
    [clearTimers, speedMul, startLiveAgent],
  );

  const refire = useCallback(() => setMemoryRegressed(true), []);

  useEffect(() => {
    if (autoPlay) {
      const t = setTimeout(() => run(false), 600);
      return () => clearTimeout(t);
    }
  }, [autoPlay, run]);

  useEffect(
    () => () => {
      clearTimers();
      stopAgentPoll();
    },
    [clearTimers, stopAgentPoll],
  );

  // ── derive the view ──────────────────────────────────────────────────────
  const view = useMemo<DashboardView>(() => {
    const pi = phaseIndex;
    const idle = pi === -1;
    const done = pi >= 7;
    const running = runState === "running";
    const reached = (k: PhaseKey): boolean => {
      if (pi >= 7) return true;
      if (pi < 0) return false;
      return pi >= ORDER.indexOf(k);
    };

    // audit
    const visible = AUDIT.filter((e) => (done ? true : idle ? false : e.at <= pi));
    const audit: AuditVM[] = visible.map((e, i) => ({
      id: `a${i}`,
      lead: e.lead,
      detail: e.detail,
      tone: e.tone,
      caught: !!e.caught,
    }));
    if (memoryRegressed) {
      audit.push({
        id: "a-refire",
        lead: "Re-fired the explorer",
        detail: "Sentry re-opened the issue as regressed",
        tone: "clay",
        caught: true,
      });
    }

    // steps
    const steps: StepVM[] = ORDER.map((key, i) => {
      let status: StepStatus;
      if (idle) status = key === "green" ? "done" : "pending";
      else if (done) status = key === "regressed" && memoryRegressed ? "alert" : "done";
      else if (i < pi) status = "done";
      else if (i === pi) status = key === "caught" ? "alert" : "active";
      else status = "pending";
      return {
        key,
        num: i + 1,
        title: PHASES[i].title,
        caption: PHASES[i].caption,
        status,
        notLast: i < 6,
      };
    });

    // ticker
    const live = !idle && !done ? PHASES[pi] : null;
    let tickerLead: string, tickerBody: string;
    if (runState === "error") {
      tickerLead = "✗ run failed";
      tickerBody = "the run hit an error — retry.";
    } else if (idle) {
      tickerLead = "Seeded checkout-total bug staged.";
      tickerBody = "Hit Run demo to play the full loop end to end.";
    } else if (done) {
      tickerLead = "✓ loop complete";
      tickerBody =
        "bug caught, root-caused, fixed, and locked behind a regression test. Sentry now watches for recurrence.";
    } else {
      tickerLead = live!.title;
      tickerBody = "— " + LIVE_CAPTION[live!.key];
    }

    // regression
    const testPassing = reached("test");
    const miniStates = [
      { label: "confirmed", on: reached("triage") },
      { label: "verified", on: reached("test") },
      { label: reached("triage") ? "fixed" : "pending", on: reached("test") },
    ];

    // memory timeline
    const armed = reached("test");
    const displayState: IssueState = memoryRegressed ? "regressed" : armed ? "resolved" : "unresolved";
    const reachedIdx = { unresolved: 0, resolved: 1, regressed: 2 }[displayState];
    const stageDefs: { state: IssueState; title: string; caption: string }[] = [
      { state: "unresolved", title: "Unresolved", caption: "Filed as a Sentry issue, fingerprinted by signature." },
      { state: "resolved", title: "Resolved", caption: "Fix verified — issue marked resolved, regression-armed." },
      { state: "regressed", title: "Regressed", caption: "Same signature re-fired — Sentry re-opens it itself." },
    ];
    const timelineStages: TimelineStageVM[] = stageDefs.map((st, i) => ({
      state: st.state,
      title: st.title,
      caption: st.caption,
      reached: i <= reachedIdx,
      current: i === reachedIdx,
    }));
    const memoryNarrative = memoryRegressed
      ? "The same fingerprint sig_4abca42… re-fired — Sentry re-opened the resolved issue as regressed, all on its own. The QA loop closes inside Sentry."
      : "One logical bug → one Sentry issue (fingerprint sig_4abca42…). Resolved on the verified fix. Re-fire the explorer to watch Sentry catch the recurrence itself.";

    return {
      runState,
      phaseIndex: pi,
      idle,
      done,
      running,

      runLabel:
        runState === "running"
          ? "Running…"
          : runState === "complete"
            ? "Re-run demo"
            : runState === "error"
              ? "Retry"
              : "Run demo",
      showTrigger: idle || done || runState === "error",

      browserStatus: idle ? "IDLE" : "LIVE",
      liveDotIdle: idle,
      caught: reached("caught"),
      flash,
      liveViewUrl,

      audit,
      steps,
      ticker: { lead: tickerLead, body: tickerBody, state: runState },

      revealTriage: { shown: idle || reached("triage"), dim: idle },
      revealTest: { shown: idle || reached("test"), dim: idle },
      revealMemory: { shown: idle || reached("test"), dim: idle },
      revealRecall: { shown: idle || reached("caught"), dim: idle },

      testPassing,
      miniStates,

      memoryRegressed,
      memoryArmed: armed,
      timelineStages,
      memoryBadgeLabel: memoryRegressed ? "regression detected" : "regression-armed",
      memoryNarrative,
      memoryAccentClay: memoryRegressed,
      refireEnabled: armed && !memoryRegressed && !idle,
      refireDone: memoryRegressed,
      refireLabel: memoryRegressed ? "Regressed ✓" : "Re-fire explorer",

      similarMatches: [
        { percent: "95%", observed: "Cart total ignores quantity", state: "resolved", barWidth: "95%" },
        { percent: "71%", observed: "Tax applied before discount", state: "regressed", barWidth: "71%" },
        { percent: "58%", observed: "Shipping doubled on coupon", state: "resolved", barWidth: "58%" },
      ],
    };
  }, [phaseIndex, runState, memoryRegressed, flash, liveViewUrl]);

  const actions = useMemo<DashboardActions>(
    () => ({
      run: () => {
        if (runState !== "running") run(false);
      },
      sentryRun: () => {
        if (runState !== "running") run(true);
      },
      refire: () => {
        if (view.refireEnabled) refire();
      },
    }),
    [run, refire, runState, view.refireEnabled],
  );

  return { view, actions };
}
