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

// ---- Loop-step types the stepper renders ------------------------------------
// One beat of Bloodhound's autonomous loop. `status` drives the stepper UI.
//
// NOTE: the loop is now LIVE-DRIVEN by the run — see `lib/scenario` (the phase
// script + the seeded Finding/trace) and `lib/run-machine` (progress → step
// status). These TYPES plus the seed exports above (`finding`/`resolution`/
// `trace`) are what the run-controller consumes. The previous *static*
// `loopSteps`/`stats` arrays were removed so the dashboard has a single source of
// truth for loop state (the run, not a duplicated fixture).
export type StepStatus = "done" | "active" | "pending" | "alert";

export interface LoopStep {
  /** Stable key. */
  key: string;
  /** Short title shown on the stepper node. */
  title: string;
  /** One-line description of what happened in this phase. */
  caption: string;
  status: StepStatus;
}
