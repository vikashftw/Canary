/**
 * The triage judge: Finding (+ correlated trace) → Judgment.
 *
 * Step 2 of the engine (after dedup, after the trace is pulled): decide whether
 * the Finding is a real bug or a false positive, and root-cause it. Uses the LLM
 * (Claude) with the prompts in ./prompts and a structured-output schema so the
 * response is guaranteed-parseable; parsing is still defensive for fakes / older
 * models that return fenced or prose-wrapped JSON.
 */

import type { Finding } from "../contracts/finding";
import type { TraceData } from "../sentry/trace";
import type { LLMClient } from "./llm";
import { JUDGE_SYSTEM_PROMPT, buildJudgeUserPrompt } from "./prompts";

export interface Judgment {
  /** Is this a real bug? */
  confirmed: boolean;
  /** Convenience inverse of `confirmed`. */
  isFalsePositive: boolean;
  /** 0..1 (clamped). */
  confidence: number;
  /** Precise mechanism + file:line when supported by evidence; "" if false positive. */
  rootCause: string;
  /** One- or two-sentence justification. */
  reasoning: string;
}

export class JudgeError extends Error {}

/** Structured-output JSON Schema for the judge's response (Messages API output_config.format). */
export const JUDGMENT_SCHEMA = {
  type: "object",
  properties: {
    confirmed: { type: "boolean", description: "true = real bug, false = false positive" },
    confidence: { type: "number", description: "confidence from 0 to 1" },
    rootCause: { type: "string", description: "precise mechanism + file:line if known; empty if false positive" },
    reasoning: { type: "string", description: "one or two sentences citing the specific mismatch" },
  },
  required: ["confirmed", "confidence", "rootCause", "reasoning"],
  additionalProperties: false,
} as const;

export interface JudgeOptions {
  /** Enable adaptive thinking for a harder call (default true). */
  thinking?: boolean;
  maxTokens?: number;
}

/** Run the judge. Throws JudgeError on refusal or unparseable output. */
export async function judge(
  finding: Finding,
  trace: TraceData | null,
  llm: LLMClient,
  opts: JudgeOptions = {},
): Promise<Judgment> {
  const res = await llm.complete({
    system: JUDGE_SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildJudgeUserPrompt(finding, trace) }],
    thinking: opts.thinking ?? true,
    maxTokens: opts.maxTokens ?? 2048,
    jsonSchema: JUDGMENT_SCHEMA as unknown as Record<string, unknown>,
  });

  if (res.refusal) throw new JudgeError("LLM refused to judge the finding");

  const parsed = parseJsonObject(res.text);
  if (!parsed) throw new JudgeError(`judge returned unparseable output: ${res.text.slice(0, 200)}`);

  const confirmed = parsed.confirmed === true;
  const rootCause = typeof parsed.rootCause === "string" ? parsed.rootCause : "";
  let confidence = clamp01(typeof parsed.confidence === "number" ? parsed.confidence : 0);
  // A confirmed bug with no stated cause is a weak/incoherent judgment — cap
  // confidence so the engine's threshold routes it to the cached fix or human
  // review rather than handing the fixer an empty root cause.
  if (confirmed && rootCause.trim() === "") confidence = Math.min(confidence, 0.4);

  return {
    confirmed,
    isFalsePositive: !confirmed,
    confidence,
    rootCause,
    reasoning: typeof parsed.reasoning === "string" ? parsed.reasoning : "",
  };
}

/* ------------------------------------------------------------------ */

function clamp01(n: number): number {
  if (Number.isNaN(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/**
 * Parse the first JSON object out of a model response. Handles: clean JSON,
 * ```json fenced blocks, and JSON embedded in prose. Returns null if none found.
 */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  if (!text) return null;
  const trimmed = text.trim();

  // 1) Strip a ```json / ``` fence if present.
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence?.[1]?.trim() ?? trimmed;

  // 2) Direct parse.
  const direct = tryParse(candidate);
  if (direct) return direct;

  // 3) Scan for the first *balanced* {...} object (handles nested braces and
  //    trailing prose, which a naive first-{/last-} slice would mangle).
  const sliced = extractFirstJsonObject(candidate);
  return sliced ? tryParse(sliced) : null;
}

/** Return the first brace-balanced object substring, respecting string literals. */
function extractFirstJsonObject(s: string): string | null {
  const start = s.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < s.length; i++) {
    const ch = s.charAt(i);
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return s.slice(start, i + 1);
  }
  return null;
}

function tryParse(s: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(s) as unknown;
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
