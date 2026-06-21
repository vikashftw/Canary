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

export { JUDGE_SYSTEM_PROMPT, buildJudgeUserPrompt } from "./prompts";

export type { Judgment, JudgeOptions } from "./judge";
export { judge, JudgeError, JUDGMENT_SCHEMA, parseJsonObject } from "./judge";
