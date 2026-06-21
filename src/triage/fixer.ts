/**
 * Fix generation — strategy-pluggable so the Seer-overlap decision (see team-brain
 * [[active]]) is a config choice, not a code change.
 *
 *   - `live-llm`        : ask Claude for a minimal unified diff (this PR).
 *   - `cached-canonical`: the demo's guaranteed fallback (PR #5).
 *   - `seer-handoff`    : hand the confirmed finding to Sentry Seer (optional, later).
 *
 * A strategy returns `null` when it can't confidently produce a fix, so the engine
 * (PR #6) can fall through: live-llm → cached-canonical.
 */

import type { Finding } from "../contracts/finding";
import type { TraceData } from "../sentry/trace";
import type { LLMClient } from "./llm";
import { FIX_SYSTEM_PROMPT, buildFixUserPrompt } from "./prompts";

export type FixStrategyName = "live-llm" | "cached-canonical" | "seer-handoff";

export interface ProposedFix {
  rootCause: string;
  /** Unified-diff string (inline, per the artifact-location decision). */
  fixDiff: string;
  strategy: FixStrategyName;
  notes?: string;
}

export interface FixInput {
  finding: Finding;
  rootCause: string;
  trace: TraceData | null;
  /** Optional source context (path → contents) for the LLM to patch cleanly. */
  sources?: Record<string, string>;
}

export interface FixStrategy {
  readonly name: FixStrategyName;
  /** Returns a fix, or null if this strategy can't handle the input. */
  propose(input: FixInput): Promise<ProposedFix | null>;
}

export class FixError extends Error {}

/** Best-effort live fix via the LLM. Returns null if the output isn't a usable diff. */
export class LiveLLMFixStrategy implements FixStrategy {
  readonly name = "live-llm" as const;

  constructor(
    private readonly llm: LLMClient,
    private readonly opts: { maxTokens?: number } = {},
  ) {}

  async propose(input: FixInput): Promise<ProposedFix | null> {
    const res = await this.llm.complete({
      system: FIX_SYSTEM_PROMPT,
      messages: [
        { role: "user", content: buildFixUserPrompt(input.finding, input.rootCause, input.trace, input.sources) },
      ],
      thinking: true,
      maxTokens: this.opts.maxTokens ?? 4096,
    });
    if (res.refusal) throw new FixError("LLM refused to generate a fix");

    const diff = extractDiff(res.text);
    if (!diff || !looksLikeUnifiedDiff(diff)) return null; // → engine falls back to cached
    return { rootCause: input.rootCause, fixDiff: diff, strategy: this.name };
  }
}

/**
 * Pull a diff out of a model response. Prefers a labelled ```diff/```patch fence,
 * then the first fenced block that actually looks like a diff (so a lead-in code
 * block — e.g. a ```bash example — doesn't get mistaken for the patch), then the
 * raw text. Normalizes CRLF so the on-disk patch applies cleanly.
 */
export function extractDiff(text: string): string {
  if (!text) return "";
  const candidates: string[] = [];
  const labelled = text.match(/```(?:diff|patch)[^\n]*\n([\s\S]*?)```/i);
  if (labelled?.[1] !== undefined) candidates.push(labelled[1]);
  for (const m of text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) candidates.push(m[1] ?? "");
  if (candidates.length === 0) candidates.push(text);

  for (const c of candidates) {
    const body = normalizeEol(c).trim();
    if (looksLikeUnifiedDiff(body)) return body;
  }
  return normalizeEol(candidates[0] ?? text).trim();
}

/**
 * Heuristic: does this look like an APPLICABLE unified diff? Requires a real hunk
 * marker (`@@`) or a `diff --git` header — prose that merely contains stray
 * `---`/`+++` lines is NOT a diff and must not become a Resolution's fixDiff.
 */
export function looksLikeUnifiedDiff(s: string): boolean {
  if (!s) return false;
  return /(^|\n)@@[ \n]/.test(s) || /(^|\n)diff --git /.test(s);
}

function normalizeEol(s: string): string {
  return s.replace(/\r\n?/g, "\n");
}
