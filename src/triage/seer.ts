/**
 * The `seer-handoff` fix strategy (Vikash, PR #7) — "feed Seer, don't fight it"
 * (team-brain [[decisions]]) realized as a pluggable strategy.
 *
 * Bloodhound's edge is detecting the SILENT bugs Sentry Seer can't see (nothing
 * throws → no issue → Seer never fires). Once we've CONFIRMED such a bug, we don't
 * always want to carry the patch ourselves — sometimes the right move is to hand
 * the confirmed finding (root cause + a failing regression test as the repro) to
 * Seer and let it author the fix. This strategy is that hand-off.
 *
 * OPT-IN: never in the engine's default chain (`[live-llm?, cached-canonical]`).
 * A caller wires it in explicitly via `TriageDeps.fixStrategies`. When it wins,
 * the engine maps the Resolution to `needs-human` (a human / Seer owns the patch),
 * still attaches the regression test, folds this note into the root cause, and
 * skips local verification (there is no diff of ours to run).
 */

import type { FixStrategy, FixInput, ProposedFix } from "./fixer";

export interface SeerHandoffOptions {
  /** Hand-off note recorded on the fix + folded into the Resolution's root cause. */
  note?: string;
}

/** Default hand-off note when a caller doesn't supply one. */
export const DEFAULT_SEER_HANDOFF_NOTE =
  "Handed off to Sentry Seer: a confirmed silent bug this engine is not auto-fixing. " +
  "Seer receives the root cause and the failing regression test as the reproduction.";

/**
 * Delegates the patch to Sentry Seer instead of producing a diff here. Always
 * proposes (never returns `null`): reaching this strategy means triage has already
 * confirmed the bug, so the hand-off itself IS the resolution. Returns an empty
 * `fixDiff` — there is no local patch — and carries the hand-off note.
 */
export class SeerHandoffStrategy implements FixStrategy {
  readonly name = "seer-handoff" as const;
  private readonly note: string;

  constructor(opts: SeerHandoffOptions = {}) {
    this.note = opts.note?.trim() || DEFAULT_SEER_HANDOFF_NOTE;
  }

  async propose(input: FixInput): Promise<ProposedFix | null> {
    return {
      rootCause: input.rootCause,
      fixDiff: "", // no local patch — Seer owns the fix
      strategy: this.name,
      notes: this.note,
    };
  }
}
