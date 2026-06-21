/**
 * The triage engine — the end-to-end loop (Vikash's Must):
 *
 *   Finding → seen() dedup → pull Sentry trace → judge (confirm real / root-cause)
 *           → produce fix (live best-effort → cached fallback) → write a Playwright
 *             regression test → Resolution.
 *
 * Pure + dependency-injected: no disk, no network of its own. The CLI/caller does
 * IO and selects live-vs-fake clients. "Live best-effort, cached guaranteed" — if
 * the LLM is absent or its fix deviates, the chain falls back to the cached
 * canonical fix so the demo spine never depends on a live model.
 */

import type { Finding } from "../contracts/finding";
import type { Resolution } from "../contracts/resolution";
import { signature } from "../contracts/signature";
import type { SeenStore } from "../contracts/seen";
import type { TraceClient, TraceData } from "../sentry/index";
import type { LLMClient } from "./llm";
import { judge, type Judgment } from "./judge";
import { LiveLLMFixStrategy, type FixStrategy, type FixStrategyName, type ProposedFix } from "./fixer";
import { generateRegressionTest, type RegressionTest } from "./regression";
import type { VerifyContext } from "./verifier";
import { CachedFixStrategy, cachedEntryFor, cachedRegressionTestFor } from "../cache/index";

export interface TriageDeps {
  traceClient: TraceClient;
  /** null => no live model; the engine uses the cached canonical fix. */
  llm: LLMClient | null;
  seen: SeenStore;
  /** Override the fix-strategy chain. Default: [live-llm (if llm), cached-canonical]. */
  fixStrategies?: FixStrategy[];
  /** Min judge confidence to act on a live confirmation (default 0.5); below it,
   *  we fall back to the cached fix or needs-human rather than auto-fixing. */
  confidenceThreshold?: number;
  /**
   * Optional verification hook (PR #7): run the regression test and return whether
   * it passes → flips `Resolution.verified`. `toVerifierHook(verifier)` adapts a
   * `Verifier` to this shape. Skipped for a `seer-handoff` win (no local diff to run).
   */
  verifier?: (input: VerifyContext) => Promise<boolean>;
}

export type TriageResult =
  | { kind: "duplicate"; findingId: string; signature: string }
  | {
      kind: "resolved";
      resolution: Resolution;
      /** The regression test to persist (null if none was produced). */
      regressionTest: RegressionTest | null;
      /** Which fix strategy won, if any. */
      appliedStrategy: FixStrategyName | null;
    };

/** Run the full triage loop for one Finding. */
export async function triage(finding: Finding, deps: TriageDeps): Promise<TriageResult> {
  const sig = signature(finding);
  if (await deps.seen.seen(sig)) {
    return { kind: "duplicate", findingId: finding.id, signature: sig };
  }

  const trace = finding.traceId ? await safeTrace(deps.traceClient, finding.traceId) : null;

  // Judge (confirm real / root-cause) when a live model is available.
  let judgment: Judgment | null = null;
  if (deps.llm) {
    try {
      judgment = await judge(finding, trace, deps.llm);
    } catch {
      judgment = null; // judge refusal/parse-failure → fall back to cache-implied confirmation
    }
  }

  const cached = cachedEntryFor(finding);
  const threshold = deps.confidenceThreshold ?? 0.5;
  // Act on a live confirmation only if it's confident enough; a shaky confirm
  // (low confidence) is not trusted on its own — it falls through to cached/human.
  const judgeConfirms = judgment?.confirmed === true && judgment.confidence >= threshold;

  // False positive — but a cached entry is a curated known-bug, so it overrides.
  if (judgment?.isFalsePositive && !cached) {
    return finalize(deps, sig, {
      findingId: finding.id,
      confirmed: false,
      rootCause: judgment.reasoning || "judged a false positive",
      fixDiff: "",
      regressionTestPath: "",
      verified: false,
      status: "rejected-false-positive",
    });
  }

  const confirmed = judgeConfirms || cached !== null;
  const baseRootCause = (judgeConfirms ? (judgment?.rootCause ?? "") : "") || cached?.rootCause || "";

  if (!confirmed) {
    // No confident LLM judgment and no cached entry — can't safely auto-fix.
    return finalize(deps, sig, {
      findingId: finding.id,
      confirmed: false,
      rootCause: "could not confirm — no confident LLM judgment and no cached entry for this finding",
      fixDiff: "",
      regressionTestPath: "",
      verified: false,
      status: "needs-human",
    });
  }

  // Produce a fix: live best-effort, then cached fallback.
  const strategies = deps.fixStrategies ?? defaultStrategies(deps.llm);
  const fix = await firstFix(strategies, { finding, rootCause: baseRootCause, trace });
  if (!fix) {
    return finalize(
      deps,
      sig,
      {
        findingId: finding.id,
        confirmed: true,
        rootCause: baseRootCause,
        fixDiff: "",
        regressionTestPath: "",
        verified: false,
        status: "needs-human",
      },
      null,
      null,
    );
  }

  // Regression test, paired with the winning fix strategy.
  const regressionTest = await resolveRegressionTest(finding, fix, deps);
  const rootCause = fix.rootCause || baseRootCause;

  // Seer hand-off (opt-in strategy): we deliberately carry no patch — Sentry Seer
  // owns the fix. Map to needs-human, attach the regression test as the repro Seer/
  // a human runs, fold the hand-off note into the root cause, and skip our verifier
  // (there is no diff of ours to verify). Sits before the no-test guard so the note
  // survives even when no regression test could be produced.
  if (fix.strategy === "seer-handoff") {
    const note = fix.notes ? `\n\nSeer hand-off: ${fix.notes}` : "";
    return finalize(
      deps,
      sig,
      {
        findingId: finding.id,
        confirmed: true,
        rootCause: rootCause + note,
        fixDiff: "",
        regressionTestPath: regressionTest?.path ?? "",
        verified: false,
        status: "needs-human",
      },
      regressionTest,
      fix.strategy,
    );
  }

  if (!regressionTest) {
    return finalize(
      deps,
      sig,
      { findingId: finding.id, confirmed: true, rootCause, fixDiff: fix.fixDiff, regressionTestPath: "", verified: false, status: "needs-human" },
      null,
      fix.strategy,
    );
  }

  // Optional verification (PR #7 runs the test; default: not yet verified).
  const draft: Resolution = {
    findingId: finding.id,
    confirmed: true,
    rootCause,
    fixDiff: fix.fixDiff,
    regressionTestPath: regressionTest.path,
    verified: false,
    status: "fixed",
  };
  let verified = false;
  if (deps.verifier) {
    try {
      verified = await deps.verifier({ resolution: draft, regressionTest });
    } catch {
      verified = false;
    }
  }

  return finalize(deps, sig, { ...draft, verified }, regressionTest, fix.strategy);
}

/* ------------------------------------------------------------------ */

async function finalize(
  deps: TriageDeps,
  sig: string,
  resolution: Resolution,
  regressionTest: RegressionTest | null = null,
  appliedStrategy: FixStrategyName | null = null,
): Promise<TriageResult> {
  await deps.seen.remember(sig); // record so re-runs dedup
  return { kind: "resolved", resolution, regressionTest, appliedStrategy };
}

function defaultStrategies(llm: LLMClient | null): FixStrategy[] {
  return [...(llm ? [new LiveLLMFixStrategy(llm)] : []), new CachedFixStrategy()];
}

async function firstFix(
  strategies: FixStrategy[],
  input: { finding: Finding; rootCause: string; trace: TraceData | null },
): Promise<ProposedFix | null> {
  for (const s of strategies) {
    try {
      const proposed = await s.propose(input);
      if (proposed) return proposed;
    } catch {
      // a strategy hard-erroring (e.g. LLM refusal) → try the next one
    }
  }
  return null;
}

async function resolveRegressionTest(
  finding: Finding,
  fix: ProposedFix,
  deps: TriageDeps,
): Promise<RegressionTest | null> {
  if (fix.strategy === "cached-canonical") return cachedRegressionTestFor(finding);
  if (deps.llm) {
    try {
      return await generateRegressionTest(finding, fix.rootCause, deps.llm);
    } catch {
      return cachedRegressionTestFor(finding); // live author failed → cached test if any
    }
  }
  return cachedRegressionTestFor(finding);
}

async function safeTrace(client: TraceClient, traceId: string): Promise<TraceData | null> {
  try {
    return await client.getTrace(traceId);
  } catch {
    return null; // trace unavailable (e.g. Sentry down) — triage continues from the finding
  }
}
