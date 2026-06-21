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

/* ------------------------------------------------------------------ *
 * Fix generation.
 * ------------------------------------------------------------------ */

export const FIX_SYSTEM_PROMPT = `You are the fix generator for Bloodhound.

Given a CONFIRMED bug, its root cause, and (optionally) the relevant source, produce
the MINIMAL change that fixes it, as a unified diff.

Rules:
- Output a git-style unified diff: "--- a/<path>", "+++ b/<path>", and "@@" hunks.
- Change ONLY what the root cause requires. No refactoring, no renames, no unrelated
  edits. Edit existing files IN PLACE — do not create or delete files.
- If source is provided, patch it against the EXACT lines shown (so the diff applies
  cleanly). If no source is provided, target the file named in the root cause and
  produce a best-effort diff.
- Output ONLY the diff, inside a single \`\`\`diff fence. No prose.`;

export function buildFixUserPrompt(
  finding: Finding,
  rootCause: string,
  trace: TraceData | null,
  sources?: Record<string, string>,
): string {
  const lines: string[] = [
    "Generate the minimal fix for this confirmed bug.",
    "",
    "## Bug",
    `- area: ${finding.area}`,
    `- expected (invariant): ${finding.expected}`,
    `- observed: ${finding.observed}`,
    `- root cause: ${rootCause}`,
  ];
  if (trace && trace.spans.length > 0) {
    lines.push("", "## Trace (for context)", "```", summarizeTrace(trace), "```");
  }
  const paths = sources ? Object.keys(sources) : [];
  if (paths.length > 0) {
    lines.push("", "## Source to patch");
    for (const p of paths) {
      lines.push(`### ${p}`, "```", sources![p] ?? "", "```");
    }
  } else {
    lines.push("", "(no source provided — produce a best-effort diff against the file in the root cause)");
  }
  lines.push("", "Output ONLY the unified diff in a ```diff fence.");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ *
 * Regression-test authoring.
 * ------------------------------------------------------------------ */

export const REGRESSION_SYSTEM_PROMPT = `You are the regression-test author for Bloodhound.

Write ONE Playwright test (TypeScript, using @playwright/test) that reproduces the
repro steps and asserts the EXPLICIT INVARIANT from "expected", so the test FAILS on
the buggy app and PASSES once the bug is fixed.

Rules:
- Minimal, deterministic, self-describing: put the invariant in the test title and a
  single clear expect() for it.
- Read the base URL from process.env.BASE_URL, defaulting to http://localhost:3000.
- Do not hard-code the buggy value as "correct" — assert the invariant, not the bug.
- Output ONLY the test file, inside a single \`\`\`ts fence. No prose.`;

export function buildRegressionUserPrompt(finding: Finding, rootCause: string): string {
  return [
    "Write the Playwright regression test.",
    "",
    `- area: ${finding.area}`,
    `- expected (the invariant to assert): ${finding.expected}`,
    `- observed (the bug, must NOT be asserted as correct): ${finding.observed}`,
    `- repro steps: ${finding.reproSteps.map((s, i) => `${i + 1}) ${s}`).join("  ")}`,
    `- root cause (for context): ${rootCause}`,
    "",
    "Output ONLY the test file in a ```ts fence.",
  ].join("\n");
}
