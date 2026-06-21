/**
 * `Resolution` — the triage → dashboard hand-off shape.
 *
 * FROZEN CONTRACT. Mirrors team-brain `reference/api-contracts.md` #2.
 * Change only with all-three sign-off (log in team-brain `context/decisions.md`).
 *
 * Produced by triage (Vikash) for every Finding it works.
 */

/**
 * Terminal triage outcome:
 *  - `fixed`                    — confirmed real, patch + passing regression test produced.
 *  - `rejected-false-positive`  — triage judged the Finding not a real bug.
 *  - `needs-human`              — real, but triage could not safely auto-fix.
 */
export type ResolutionStatus =
  | "fixed"
  | "rejected-false-positive"
  | "needs-human";

export interface Resolution {
  /** The Finding this resolves — `find_<uuid>`. */
  findingId: string;
  /** false => the Finding was a false positive. */
  confirmed: boolean;
  /** Root cause in human terms, e.g. "qty not multiplied into line total in cart.js:42". */
  rootCause: string;
  /**
   * The fix as a unified-diff string (preferred) OR a path to one.
   * ARTIFACT-LOCATION DECISION (Vikash, hour 0): the diff travels INLINE in this
   * field so the dashboard + Sentry payload both have it without a disk read;
   * the same diff is also applied to the working tree on disk. See decisions.md.
   */
  fixDiff: string;
  /** Path to the Playwright regression test that locks the fix in, e.g. "tests/checkout_total.spec.ts". */
  regressionTestPath: string;
  /** true once the regression test has been run and passes. */
  verified: boolean;
  status: ResolutionStatus;
}

/** Runtime guard — useful at the seam between triage and dashboard. */
export function isResolution(value: unknown): value is Resolution {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.findingId === "string" &&
    typeof r.confirmed === "boolean" &&
    typeof r.rootCause === "string" &&
    typeof r.fixDiff === "string" &&
    typeof r.regressionTestPath === "string" &&
    typeof r.verified === "boolean" &&
    (r.status === "fixed" ||
      r.status === "rejected-false-positive" ||
      r.status === "needs-human")
  );
}
