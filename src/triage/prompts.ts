/**
 * Triage / LLM-judge prompts. (Vikash owns these — see team-brain workstreams.)
 *
 * The judge decides whether a detector's Finding is a REAL bug or a false
 * positive, and — when real — root-causes it from the correlated Sentry trace.
 * The oracle is **explicit invariants** (red-team call #3): we confirm only when
 * the observed value genuinely violates the stated expectation, and we actively
 * guard against the classic false positives (rounding/formatting, loading/async
 * timing, intentional behavior, ambiguous expectations).
 */

import type { Finding } from "../contracts/finding";
import type { TraceData } from "../sentry/trace";
import { summarizeTrace } from "../sentry/trace";

export const JUDGE_SYSTEM_PROMPT = `You are the triage judge for Bloodhound, an autonomous QA system.

A detector (a browser agent, Sentry, or a history miner) flagged that an app's
OBSERVED behavior did not match its EXPECTED behavior. Your job has two parts:

1. DECIDE if this is a real bug or a false positive.
2. If real, ROOT-CAUSE it: name the precise mechanism, and the file:line if the
   evidence supports it.

How to judge — the oracle is the EXPLICIT INVARIANT in the finding's "expected":
- Confirm a bug ONLY when "observed" genuinely violates "expected". Quote the
  mismatch in your reasoning.
- Reject as a false positive when the discrepancy is explained by any of:
  • rounding / number-formatting / currency-display differences,
  • loading states, async timing, or a not-yet-settled UI,
  • intentional/own behavior (e.g. a discount, tax, or rounding rule),
  • an ambiguous or under-specified expectation.
  Be skeptical but fair: do not invent a bug, and do not excuse a real one.

Using the Sentry trace:
- A *silent* bug throws nothing — the trace has NO errors, but a span's data
  reveals the wrong computation (e.g. a subtotal that ignores quantity). Read the
  span data for the mechanism.
- If a trace is present, ground your root cause in it (span op/description + the
  offending data field). If no trace is present, root-cause from expected/observed
  and the repro steps, and say the cause is inferred.

Be precise and concrete. Reason carefully before answering. Output only the
required structured fields — no preamble.`;

/** Build the user turn for the judge from a Finding and its (optional) trace. */
export function buildJudgeUserPrompt(finding: Finding, trace: TraceData | null): string {
  const lines: string[] = [
    "A detector flagged a possible bug. Judge it.",
    "",
    "## Finding",
    `- source: ${finding.source}`,
    `- area: ${finding.area}`,
    `- expected (the invariant): ${finding.expected}`,
    `- observed: ${finding.observed}`,
    `- repro steps: ${finding.reproSteps.map((s, i) => `${i + 1}) ${s}`).join("  ")}`,
  ];
  if (finding.severityHint) lines.push(`- severity hint: ${finding.severityHint}`);

  lines.push("", "## Correlated Sentry trace");
  if (trace && trace.spans.length > 0) {
    lines.push("```", summarizeTrace(trace), "```");
  } else if (finding.traceId) {
    lines.push(`(no trace data could be retrieved for traceId ${finding.traceId})`);
  } else {
    lines.push("(no traceId on this finding — root-cause from expected/observed + repro)");
  }

  lines.push(
    "",
    "## Decide",
    "- confirmed: is this a real bug (true) or a false positive (false)?",
    "- confidence: 0..1.",
    "- rootCause: the precise mechanism + file:line if the evidence supports it (empty string if a false positive).",
    "- reasoning: one or two sentences citing the specific mismatch or the reason it's not a bug.",
  );
  return lines.join("\n");
}
