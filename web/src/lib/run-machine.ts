// The run state machine that LIVE-DRIVES the dashboard.
//
// Pure + client-safe: given how far the run has progressed (`phaseIndex` into
// `RUN_PHASES`), it derives the per-step stepper statuses and which detail panels
// are "live" yet. The run-controller owns the timer that advances `phaseIndex`;
// this module owns the *mapping* from progress → UI state, so the visual loop is
// a function of the run's progress, not a static fixture.
import type { LoopStep, StepStatus, Trace } from "./demo-data";
import {
  PHASE_SPECS,
  RUN_PHASES,
  type PhaseKey,
  type PhaseSpec,
} from "./scenario";
// (RunPhaseKey is the element type of RUN_PHASES; PHASE_SPECS is keyed by it.)
import type { Finding, Resolution } from "@engine/contracts";

/** Lifecycle of a run, surfaced to the UI for the button + status chrome. */
export type RunState = "idle" | "running" | "complete" | "error";

/** How a run's Finding was sourced + how REAL the engine deps were (diagnostic). */
export interface RunIntake {
  via: "posted" | "findings-dir" | "seed";
  path?: string;
}
export interface RunLiveness {
  trace: "live" | "fixture";
  llm: "live" | "cached";
  seen: "redis" | "memory";
  source: "engine" | "cached-fallback";
  duplicate?: boolean;
  /** "sentry" => Finding filed as a real Sentry issue; "fake" => in-memory store. */
  memory?: "sentry" | "fake";
}

/** The payload `POST /api/run` returns — the client state machine drives off it. */
export interface RunPayload {
  ok: true;
  finding: Finding;
  resolution: Resolution;
  trace: Trace;
  /**
   * Deep-link to the REAL Sentry trace waterfall (Rec 3). Present only when the
   * trace was a live Sentry pull; null/absent for the fixture trace.
   */
  traceUrl?: string | null;
  phases: PhaseSpec[];
  regressionFlagged: boolean;
  /** Present from the real seam: how the Finding was sourced. */
  intake?: RunIntake;
  /** Present from the real seam: per-stage liveness of this run. */
  liveness?: RunLiveness;
  startedAt: string;
}

/**
 * `phaseIndex` semantics:
 *   -1                       → idle (nothing run yet; steps preview as pending).
 *   0 .. RUN_PHASES.length-1 → that phase is the LIVE one (active/alert).
 *   >= RUN_PHASES.length     → run complete (every phase done).
 */
export const IDLE_INDEX = -1;
export const DONE_INDEX = RUN_PHASES.length;

/** Phases that represent a *problem* surfacing — rendered as `alert`, not `active`. */
const ALERT_PHASES: ReadonlySet<PhaseKey> = new Set<PhaseKey>(["caught"]);

/** The live phase spec for a given index, or null when idle/done. */
export function livePhase(phaseIndex: number): PhaseSpec | null {
  if (phaseIndex < 0 || phaseIndex >= RUN_PHASES.length) return null;
  return PHASE_SPECS[RUN_PHASES[phaseIndex]];
}

/**
 * Derive the stepper steps for the current run progress.
 *
 * - phases BEFORE the live one  → `done`
 * - the live phase              → `alert` (for `caught`) else `active`
 * - phases AFTER the live one   → `pending`
 * - when idle (-1): `green` previews as `done` (the app starts healthy), the
 *   rest `pending`.
 * - when complete: every step `done`, except a regression is surfaced as `alert`
 *   when the run reports one (resolution-driven, see `regressionFlagged`).
 */
export function stepsForRun(
  phaseIndex: number,
  opts: { regressionFlagged?: boolean } = {},
): LoopStep[] {
  return RUN_PHASES.map((key, i) => {
    const spec = PHASE_SPECS[key];
    let status: StepStatus;

    if (phaseIndex === IDLE_INDEX) {
      status = key === "green" ? "done" : "pending";
    } else if (phaseIndex >= DONE_INDEX) {
      // Complete: everything done. The regression-watch beat goes `alert` only
      // if the run actually flagged a regression; otherwise it rests `done`.
      status =
        key === "regressed" && opts.regressionFlagged ? "alert" : "done";
    } else if (i < phaseIndex) {
      status = "done";
    } else if (i === phaseIndex) {
      status = ALERT_PHASES.has(key) ? "alert" : "active";
    } else {
      status = "pending";
    }

    return { key, title: spec.title, caption: spec.caption, status };
  });
}

/** Has the run reached/passed a given phase? Used to progressively reveal panels. */
export function reached(phaseIndex: number, key: PhaseKey): boolean {
  if (phaseIndex >= DONE_INDEX) return true;
  if (phaseIndex === IDLE_INDEX) return false;
  // `key` may be a synthetic phase (idle/done) not in RUN_PHASES → indexOf -1.
  const target = (RUN_PHASES as readonly PhaseKey[]).indexOf(key);
  return target >= 0 && phaseIndex >= target;
}

/** Live headline stats, derived from run progress + the resolution it produced. */
export function statsForRun(
  phaseIndex: number,
  resolution: Resolution | null,
): {
  oraclesActive: number;
  bugsCaught: number;
  testsManufactured: number;
  status: string;
} {
  const caught = reached(phaseIndex, "caught");
  const tested = reached(phaseIndex, "test") && (resolution?.verified ?? false);
  return {
    oraclesActive: 2, // Sentry (throws) + browser agent (silent)
    bugsCaught: caught ? 1 : 0,
    testsManufactured: tested ? 1 : 0,
    status:
      phaseIndex === IDLE_INDEX
        ? "idle"
        : phaseIndex >= DONE_INDEX
          ? (resolution?.status ?? "fixed")
          : "hunting",
  };
}
