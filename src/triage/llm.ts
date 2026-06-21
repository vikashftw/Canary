/**
 * LLM client for triage. Claude is the brain of the judge/root-cause/fix steps.
 *
 * Offline `FakeLLMClient` (tests + demo determinism) + live `AnthropicLLMClient`
 * (Messages API). Selected via `createLLMClient()`, which returns a live client
 * only when ANTHROPIC_API_KEY is set — otherwise null, so the engine falls back
 * to the cached canonical fix (live best-effort, cached guaranteed).
 */

/** Latest Opus — the brain of every agent (team default). */
export const DEFAULT_MODEL = "claude-opus-4-8";

export interface LLMMessage {
  role: "user" | "assistant";
  content: string;
}

export interface LLMRequest {
  system?: string;
  messages: LLMMessage[];
  /** Default 4096. */
  maxTokens?: number;
  /** Enable adaptive thinking (Opus 4.8) for harder judgments. */
  thinking?: boolean;
  /**
   * JSON Schema for a structured (guaranteed-parseable) response. Maps to the
   * Messages API `output_config.format`. The first text block is valid JSON.
   */
  jsonSchema?: Record<string, unknown>;
}

export interface LLMResponse {
  text: string;
  /** true if Claude declined for safety reasons (stop_reason === "refusal"). */
  refusal: boolean;
  stopReason?: string;
}

export interface LLMClient {
  complete(req: LLMRequest): Promise<LLMResponse>;
}

/* ------------------------------------------------------------------ *
 * Fake — offline, deterministic. Tests/demo script responses.
 * ------------------------------------------------------------------ */

export type FakeHandler = (req: LLMRequest) => string | LLMResponse;

export class FakeLLMClient implements LLMClient {
  constructor(private readonly handler: FakeHandler) {}

  async complete(req: LLMRequest): Promise<LLMResponse> {
    const out = this.handler(req);
    return typeof out === "string" ? { text: out, refusal: false } : out;
  }
}

/* ------------------------------------------------------------------ *
 * Live — Anthropic Messages API (raw fetch, no SDK dep).
 * ------------------------------------------------------------------ */

export interface AnthropicOptions {
  apiKey: string;
  /** Defaults to claude-opus-4-8. */
  model?: string;
  /** Defaults to https://api.anthropic.com */
  baseUrl?: string;
  /** Abort the request after this many ms (default 60000). */
  timeoutMs?: number;
  /** Injectable for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export class AnthropicLLMClient implements LLMClient {
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: AnthropicOptions) {
    this.baseUrl = (opts.baseUrl ?? "https://api.anthropic.com").replace(/\/$/, "");
    this.model = opts.model ?? DEFAULT_MODEL;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async complete(req: LLMRequest): Promise<LLMResponse> {
    // NOTE: Opus 4.8 rejects temperature/top_p/top_k and budget_tokens (400).
    // We never send them; thinking is adaptive-only.
    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: req.maxTokens ?? 4096,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    };
    if (req.system) body.system = req.system;
    if (req.thinking) body.thinking = { type: "adaptive" };
    if (req.jsonSchema) {
      body.output_config = { format: { type: "json_schema", schema: req.jsonSchema } };
    }

    const res = await this.fetchImpl(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": this.opts.apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 60_000),
    });

    if (!res.ok) {
      // Never include the API key in the error.
      const detail = await res.text().catch(() => "");
      throw new Error(`Anthropic messages ${res.status}: ${detail.slice(0, 400)}`);
    }

    const data = (await res.json()) as {
      stop_reason?: string;
      content?: Array<{ type: string; text?: string }>;
    };

    if (data.stop_reason === "refusal") {
      return { text: "", refusal: true, stopReason: "refusal" };
    }

    const textBlock = (data.content ?? []).find((b) => b.type === "text" && typeof b.text === "string");
    return {
      text: textBlock?.text ?? "",
      refusal: false,
      stopReason: data.stop_reason,
    };
  }
}

/* ------------------------------------------------------------------ *
 * Factory — live when ANTHROPIC_API_KEY is set, else null.
 * ------------------------------------------------------------------ */

export interface CreateLLMOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

/**
 * Returns a live Anthropic client iff ANTHROPIC_API_KEY is set; otherwise null.
 * A null client signals the engine to skip the live judge/fix and use the cached
 * canonical fix (the demo's guaranteed fallback).
 */
export function createLLMClient(opts: CreateLLMOptions = {}): LLMClient | null {
  const env = opts.env ?? process.env;
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  return new AnthropicLLMClient({
    apiKey,
    model: env.ANTHROPIC_MODEL,
    baseUrl: env.ANTHROPIC_BASE_URL,
    fetchImpl: opts.fetchImpl,
  });
}
