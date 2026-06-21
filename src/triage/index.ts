/**
 * Triage engine (Vikash) — Finding → judge → root-cause → fix → regression test
 * → Resolution. This barrel grows per PR; today: the LLM client + the judge.
 */
export type { LLMClient, LLMMessage, LLMRequest, LLMResponse, AnthropicOptions } from "./llm";
export {
  DEFAULT_MODEL,
  FakeLLMClient,
  AnthropicLLMClient,
  createLLMClient,
} from "./llm";

export {
  JUDGE_SYSTEM_PROMPT,
  buildJudgeUserPrompt,
  FIX_SYSTEM_PROMPT,
  buildFixUserPrompt,
  REGRESSION_SYSTEM_PROMPT,
  buildRegressionUserPrompt,
} from "./prompts";

export type { Judgment, JudgeOptions } from "./judge";
export { judge, JudgeError, JUDGMENT_SCHEMA, parseJsonObject } from "./judge";

export type { FixStrategy, FixStrategyName, ProposedFix, FixInput } from "./fixer";
export { LiveLLMFixStrategy, FixError, extractDiff, looksLikeUnifiedDiff } from "./fixer";

export type { RegressionTest, RegressionOptions } from "./regression";
export { generateRegressionTest, defaultRegressionTestPath, RegressionError, extractCode } from "./regression";

export type {
  Verifier,
  VerifyContext,
  VerifyOutcome,
  RunResult,
  RunFn,
  CommandVerifierOptions,
  CreateVerifierOptions,
} from "./verifier";
export {
  FakeVerifier,
  CommandVerifier,
  defaultRunFn,
  toVerifierHook,
  truncateOutput,
  createVerifier,
} from "./verifier";

export type { SeerHandoffOptions } from "./seer";
export { SeerHandoffStrategy, DEFAULT_SEER_HANDOFF_NOTE } from "./seer";

export type { TriageDeps, TriageResult } from "./engine";
export { triage } from "./engine";
