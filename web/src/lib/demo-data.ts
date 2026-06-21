// Typed demo data for the Bloodhound dashboard.
//
// CONTRACT TYPES come from Vikash's engine (root `src/contracts`) via the
// `@engine/*` tsconfig path alias — imported with `import type` so we consume
// the FROZEN shapes without redefining them (single source of truth).
//
// SAMPLE DATA comes from the real fixtures in `21/fixtures/`. Those are JSON, so
// they are mirrored into `./fixtures/*.json` (lowest-friction approach that
// builds cleanly from inside the Next.js project root). The repo-root
// `21/fixtures/` remains the SOURCE OF TRUTH — re-sync if it changes.
import type { Finding, Resolution } from "@engine/contracts";

import findingJson from "./fixtures/sample-finding.json";
import resolutionJson from "./fixtures/sample-resolution.json";
import traceJson from "./fixtures/trace.json";

// `as Finding` / `as Resolution`: JSON literals are validated against the
// frozen contract types at compile time (assert the imported shape matches).
export const finding: Finding = findingJson as Finding;
export const resolution: Resolution = resolutionJson as Resolution;

// ---- Sentry trace (correlated backend transaction) ---------------------------
// Minimal local view of the trace fixture; the engine doesn't export a trace
// type, so this is a dashboard-side shape over `fixtures/traces/<traceId>.json`.
export interface TraceSpan {
  spanId: string;
  parentSpanId: string | null;
  op: string;
  description: string;
  transaction: string;
  projectSlug: string;
  status: string;
  startTimestamp: number;
  endTimestamp: number;
  tags?: Record<string, string>;
  data?: Record<string, string | number | boolean>;
}

export interface Trace {
  traceId: string;
  spans: TraceSpan[];
  errors: unknown[];
}

// Cast through `unknown`: the JSON-inferred span union has per-member `data`
// shapes that don't structurally overlap our index-signature type, so TS wants
// the explicit two-step. The runtime data matches `Trace`.
export const trace: Trace = traceJson as unknown as Trace;

/** Duration of a span in milliseconds, for the trace waterfall. */
export function spanDurationMs(span: TraceSpan): number {
  return Math.round((span.endTimestamp - span.startTimestamp) * 1000);
}

// ---- The loop the dashboard renders -----------------------------------------
// Each phase is one beat of Bloodhound's autonomous loop. `status` drives the
// stepper UI; keep this data-driven so it can later be fed live from Sentry.
export type StepStatus = "done" | "active" | "pending" | "alert";

export interface LoopStep {
  /** Stable key + ordinal label. */
  key: string;
  /** Short title shown on the stepper node. */
  title: string;
  /** One-line description of what happened in this phase. */
  caption: string;
  status: StepStatus;
}

/**
 * The seeded-bug loop, in order:
 *   green → broken → CAUGHT → Sentry trace → fix → regression test ✓ → regressed
 * Driven by the fixture data above so the panels and the stepper never drift.
 */
export const loopSteps: LoopStep[] = [
  {
    key: "green",
    title: "Tests green",
    caption: "CI passing. Sentry quiet. The app looks healthy.",
    status: "done",
  },
  {
    key: "explore",
    title: "Explore",
    caption: "Browser agent drives checkout as a chaos-user, asserting invariants.",
    status: "done",
  },
  {
    key: "caught",
    title: "Caught",
    caption: `Silent bug: ${finding.observed} (expected ${finding.expected}).`,
    status: "alert",
  },
  {
    key: "trace",
    title: "Sentry trace",
    caption: `Correlated backend transaction pulled by traceId ${shortTrace(finding.traceId)}.`,
    status: "done",
  },
  {
    key: "triage",
    title: "Triage + fix",
    caption: resolution.rootCause,
    status: "done",
  },
  {
    key: "test",
    title: "Regression test",
    caption: `${resolution.regressionTestPath} written and ${resolution.verified ? "passing" : "pending"}.`,
    status: resolution.verified ? "done" : "active",
  },
  {
    key: "regressed",
    title: "Regression watch",
    caption: "Issue resolved on fix. If it recurs, Sentry flags it regressed.",
    status: "pending",
  },
];

/** First 12 chars of a trace id for compact display. */
export function shortTrace(id: string | undefined): string {
  if (!id) return "—";
  return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

// ---- Derived headline numbers for the hero ----------------------------------
export const stats = {
  oraclesActive: 2, // Sentry (throws) + browser agent (silent)
  bugsCaught: 1,
  testsManufactured: resolution.verified ? 1 : 0,
  status: resolution.status, // "fixed" | "rejected-false-positive" | "needs-human"
} as const;
