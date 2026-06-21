/**
 * Regression-test authoring — turn a confirmed Finding into a Playwright `.spec.ts`
 * that asserts the explicit invariant, so it fails on the bug and passes once fixed.
 * This is regression PREVENTION (Vikash, in code) — distinct from regression
 * DETECTION via Sentry issue states (Prajit). See team-brain decisions.
 *
 * Live (LLM-authored) path here; the cached canonical test lands in PR #5.
 */

import type { Finding } from "../contracts/finding";
import { signature } from "../contracts/signature";
import type { LLMClient } from "./llm";
import { REGRESSION_SYSTEM_PROMPT, buildRegressionUserPrompt } from "./prompts";

export interface RegressionTest {
  /** Repo-relative path, e.g. tests/regression/checkout_2f1c9a7e.spec.ts. */
  path: string;
  /** The Playwright test file contents. */
  content: string;
}

export class RegressionError extends Error {}

/** Deterministic, collision-resistant path derived from the dedup signature. */
export function defaultRegressionTestPath(finding: Finding): string {
  const area = finding.area.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "app";
  const sig8 = signature(finding).replace(/^sig_/, "").slice(0, 8);
  return `tests/regression/${area}_${sig8}.spec.ts`;
}

export interface RegressionOptions {
  maxTokens?: number;
}

/** Author a Playwright regression test for a confirmed finding via the LLM. */
export async function generateRegressionTest(
  finding: Finding,
  rootCause: string,
  llm: LLMClient,
  opts: RegressionOptions = {},
): Promise<RegressionTest> {
  const res = await llm.complete({
    system: REGRESSION_SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildRegressionUserPrompt(finding, rootCause) }],
    thinking: true,
    maxTokens: opts.maxTokens ?? 4096,
  });
  if (res.refusal) throw new RegressionError("LLM refused to author a regression test");

  const content = extractCode(res.text);
  if (!content) throw new RegressionError("LLM returned an empty regression test");
  return { path: defaultRegressionTestPath(finding), content };
}

/** Pull code out of a model response (strips a ```ts/```js fence if present). */
export function extractCode(text: string): string {
  if (!text) return "";
  const fence = text.match(/```(?:ts|tsx|typescript|js|jsx|javascript)?\s*([\s\S]*?)```/i);
  return (fence?.[1] ?? text).trim();
}
