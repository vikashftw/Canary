/**
 * `Finding` — the detection → triage hand-off shape.
 *
 * FROZEN CONTRACT. Mirrors team-brain `reference/api-contracts.md` #1.
 * Change only with all-three sign-off (log in team-brain `context/decisions.md`).
 *
 * Emitted when:
 *  - the browser agent sees observed ≠ expected (silent logic/UI bug),
 *  - Sentry fires an error, or
 *  - the long-horizon miner flags an extreme outlier.
 *
 * All three sources emit this same shape into the one triage path (Vikash).
 */

/** Where a Finding came from. */
export type FindingSource =
  | "browser-agent"
  | "sentry"
  | "sentry-pattern-miner";

/** Triage-relevant urgency hint from the detector (not authoritative). */
export type SeverityHint = "low" | "medium" | "high";

export interface Finding {
  /** `find_<uuid>` — unique per detection. */
  id: string;
  /** ISO-8601 UTC, e.g. "2026-06-21T14:30:00Z". */
  timestamp: string;
  source: FindingSource;
  /**
   * Sentry trace id for this interaction, if any. Triage pulls the trace by
   * this id to correlate browser symptom → backend cause. Miner-sourced
   * Findings may omit it.
   */
  traceId?: string;
  /** Functional area, e.g. "checkout". Used in the dedup signature. */
  area: string;
  /** What should have happened, e.g. "Total for 2x $10 item ~= $20". */
  expected: string;
  /** What actually happened, e.g. "Total shows $10". */
  observed: string;
  /** Ordered steps to reproduce. Used in the dedup signature. */
  reproSteps: string[];
  /**
   * Path to a screenshot artifact (browser-agent findings). Miner-sourced
   * findings have no screenshot — use expected/observed to describe the outlier.
   */
  screenshotPath?: string;
  severityHint?: SeverityHint;
}

/** Runtime guard — useful at the seam between detection and triage. */
export function isFinding(value: unknown): value is Finding {
  if (typeof value !== "object" || value === null) return false;
  const f = value as Record<string, unknown>;
  return (
    typeof f.id === "string" &&
    typeof f.timestamp === "string" &&
    (f.source === "browser-agent" ||
      f.source === "sentry" ||
      f.source === "sentry-pattern-miner") &&
    typeof f.area === "string" &&
    typeof f.expected === "string" &&
    typeof f.observed === "string" &&
    Array.isArray(f.reproSteps) &&
    f.reproSteps.every((s) => typeof s === "string")
  );
}
