// The seeded demo scenario — the single bug the whole loop runs on.
//
// CLIENT-SAFE by design: this module is imported by both the server (the
// `/api/run` route + `runEngine`) AND the client run-controller, so it must NOT
// import anything Node-only (no `node:crypto`, no `@engine/cache`). It re-uses
// the SAME fixture JSON the static dashboard already reads, so the seeded
// Finding/trace never drift from `21/fixtures` (the source of truth).
//
// `runEngine` (server) turns the seeded Finding into a Resolution. The cached
// canonical fix in `@engine/cache` is keyed on `signature(finding)`, so the
// seeded Finding below must keep the detection fields (area/expected/observed/
// reproSteps) byte-identical to the cache's `SEED_DETECTION` — that match is
// what guarantees the demo fallback hits. (Asserted by `engine.ts` at runtime.)
import type { Finding } from "@engine/contracts";

import findingJson from "./fixtures/sample-finding.json";
import traceJson from "./fixtures/trace.json";
import type { Trace } from "./demo-data";

/** The seeded Finding the browser-agent oracle "discovers" when the run starts. */
export const seedFinding: Finding = findingJson as Finding;

/** The correlated Sentry trace triage pulls by `seedFinding.traceId`. */
export const seedTrace: Trace = traceJson as unknown as Trace;

// ---- The run script: the ordered phases of one loop ------------------------
// The dashboard's loop stepper is driven by walking this list. Each phase is one
// beat of Bloodhound's autonomous loop; `phaseFor` (run-machine) maps a phase to
// a per-step status so the UI advances live as the run progresses.
//
// IMPORTANT: keys + order mirror `loopSteps` in demo-data.ts (the static view),
// so swapping the static stepper for the live one is a drop-in.
export type PhaseKey =
  | "idle"
  | "green"
  | "explore"
  | "caught"
  | "trace"
  | "triage"
  | "test"
  | "regressed"
  | "done";

/** The phases that make up an actual run (excludes the synthetic `idle`/`done`). */
export type RunPhaseKey = Exclude<PhaseKey, "idle" | "done">;

/** Ordered phases the run walks through (excludes the synthetic `idle`/`done`). */
export const RUN_PHASES: RunPhaseKey[] = [
  "green",
  "explore",
  "caught",
  "trace",
  "triage",
  "test",
  "regressed",
];

/** One beat of the loop, as shown on the stepper. */
export interface PhaseSpec {
  key: PhaseKey;
  title: string;
  /** Caption while this phase is the live/active one. */
  caption: string;
  /** Dwell time (ms) the run lingers on this phase before advancing. */
  dwellMs: number;
}

/**
 * The seeded-bug loop, in order:
 *   green → broken (explore) → CAUGHT → Sentry trace → fix → regression test ✓
 *   → regression-detected.
 * Captions reference the seeded Finding so the script and the panels never drift.
 */
export const PHASE_SPECS: Record<RunPhaseKey, PhaseSpec> = {
  green: {
    key: "green",
    title: "Tests green",
    caption: "CI passing. Sentry quiet. The app looks healthy.",
    dwellMs: 900,
  },
  explore: {
    key: "explore",
    title: "Explore",
    caption: "Browser agent drives checkout as a chaos-user, asserting invariants.",
    dwellMs: 1500,
  },
  caught: {
    key: "caught",
    title: "Caught",
    caption: `Silent bug: ${seedFinding.observed} (expected ${seedFinding.expected}).`,
    dwellMs: 1600,
  },
  trace: {
    key: "trace",
    title: "Sentry trace",
    caption: "Correlated backend transaction pulled by traceId — the smoking gun.",
    dwellMs: 1600,
  },
  triage: {
    key: "triage",
    title: "Triage + fix",
    caption: "Root cause found; engine emits a minimal unified diff.",
    dwellMs: 1700,
  },
  test: {
    key: "test",
    title: "Regression test",
    caption: "Playwright test written, run, and passing — the fix is locked in.",
    dwellMs: 1600,
  },
  regressed: {
    key: "regressed",
    title: "Regression watch",
    caption: "Issue resolved on fix. If it recurs, Sentry flags it regressed.",
    dwellMs: 1200,
  },
};
