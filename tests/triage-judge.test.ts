import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import type { Finding } from "../src/contracts/index";
import { FakeTraceClient } from "../src/sentry/index";
import {
  type LLMRequest,
  FakeLLMClient,
  AnthropicLLMClient,
  createLLMClient,
  judge,
  JudgeError,
  parseJsonObject,
  buildJudgeUserPrompt,
} from "../src/triage/index";

const here = dirname(fileURLToPath(import.meta.url));
const tracesDir = join(here, "..", "fixtures", "traces");
const SEED_TRACE = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

const seedFinding: Finding = {
  id: "find_seed",
  timestamp: "2026-06-21T14:30:00Z",
  source: "browser-agent",
  traceId: SEED_TRACE,
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
  severityHint: "high",
};

describe("buildJudgeUserPrompt", () => {
  it("includes the invariant, observed, repro, and the trace summary", async () => {
    const trace = await FakeTraceClient.fromFixturesDir(tracesDir).getTrace(SEED_TRACE);
    const prompt = buildJudgeUserPrompt(seedFinding, trace);
    expect(prompt).toContain("Total for 2x $10 item == $20");
    expect(prompt).toContain("Total shows $10");
    expect(prompt).toContain("add item A again");
    expect(prompt).toContain("computeCartTotal");
    expect(prompt).toContain("cart.subtotal = 10");
  });

  it("notes when no trace is available", () => {
    const prompt = buildJudgeUserPrompt({ ...seedFinding, traceId: undefined }, null);
    expect(prompt).toContain("no traceId");
  });
});

describe("judge()", () => {
  it("confirms the seeded silent bug and surfaces the root cause", async () => {
    const trace = await FakeTraceClient.fromFixturesDir(tracesDir).getTrace(SEED_TRACE);
    const llm = new FakeLLMClient((req: LLMRequest) => {
      // sanity: the judge passes the system prompt + a user turn with the trace
      expect(req.system).toContain("triage judge");
      expect(req.messages[0]!.content).toContain("computeCartTotal");
      return JSON.stringify({
        confirmed: true,
        confidence: 0.95,
        rootCause: "qty not multiplied into line total in cart.ts",
        reasoning: "Trace shows total_quantity=2 @ unit_price=10 but subtotal=10 — qty dropped.",
      });
    });

    const j = await judge(seedFinding, trace, llm);
    expect(j.confirmed).toBe(true);
    expect(j.isFalsePositive).toBe(false);
    expect(j.confidence).toBe(0.95);
    expect(j.rootCause).toContain("qty");
  });

  it("rejects a false positive", async () => {
    const llm = new FakeLLMClient(() =>
      JSON.stringify({
        confirmed: false,
        confidence: 0.8,
        rootCause: "",
        reasoning: "Difference is a rounding artifact, not a logic error.",
      }),
    );
    const j = await judge(seedFinding, null, llm);
    expect(j.confirmed).toBe(false);
    expect(j.isFalsePositive).toBe(true);
    expect(j.rootCause).toBe("");
  });

  it("parses fenced JSON and clamps out-of-range confidence", async () => {
    const llm = new FakeLLMClient(
      () => "```json\n{\"confirmed\":true,\"confidence\":4.2,\"rootCause\":\"x\",\"reasoning\":\"y\"}\n```",
    );
    const j = await judge(seedFinding, null, llm);
    expect(j.confidence).toBe(1); // clamped from 4.2
  });

  it("caps confidence when a confirmed bug has no root cause", async () => {
    const llm = new FakeLLMClient(() =>
      JSON.stringify({ confirmed: true, confidence: 0.99, rootCause: "  ", reasoning: "vague" }),
    );
    const j = await judge(seedFinding, null, llm);
    expect(j.confirmed).toBe(true);
    expect(j.confidence).toBeLessThanOrEqual(0.4);
  });

  it("throws JudgeError on an LLM refusal", async () => {
    const llm = new FakeLLMClient(() => ({ text: "", refusal: true, stopReason: "refusal" }));
    await expect(judge(seedFinding, null, llm)).rejects.toThrow(JudgeError);
  });

  it("throws JudgeError on unparseable output", async () => {
    const llm = new FakeLLMClient(() => "not json at all");
    await expect(judge(seedFinding, null, llm)).rejects.toThrow(JudgeError);
  });
});

describe("parseJsonObject", () => {
  it("handles clean, fenced, and prose-wrapped JSON", () => {
    expect(parseJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonObject("```json\n{\"a\":1}\n```")).toEqual({ a: 1 });
    expect(parseJsonObject('Here you go: {"a":1} — done')).toEqual({ a: 1 });
  });
  it("handles nested braces with trailing prose and string-literal braces", () => {
    expect(parseJsonObject('Here: {"a":{"b":1}} then {junk')).toEqual({ a: { b: 1 } });
    expect(parseJsonObject('{"s":"a } b","n":2} trailing')).toEqual({ s: "a } b", n: 2 });
  });
  it("returns null for non-objects and junk", () => {
    expect(parseJsonObject("")).toBeNull();
    expect(parseJsonObject("[1,2,3]")).toBeNull();
    expect(parseJsonObject("nope")).toBeNull();
  });
});

describe("AnthropicLLMClient (injected fetch, no network)", () => {
  const makeRes = (status: number, body: unknown): Response =>
    ({
      status,
      ok: status >= 200 && status < 300,
      json: async () => body,
      text: async () => JSON.stringify(body),
    }) as unknown as Response;

  it("posts to /v1/messages with required headers and an Opus-4.8-safe body", async () => {
    let url = "";
    let init: RequestInit | undefined;
    const fetchImpl = (async (u: string | URL | Request, i?: RequestInit) => {
      url = String(u);
      init = i;
      return makeRes(200, {
        stop_reason: "end_turn",
        content: [{ type: "text", text: '{"ok":true}' }],
      });
    }) as unknown as typeof fetch;

    const client = new AnthropicLLMClient({ apiKey: "sk-test", fetchImpl });
    const res = await client.complete({
      system: "sys",
      messages: [{ role: "user", content: "hi" }],
      jsonSchema: { type: "object" },
    });

    expect(url).toBe("https://api.anthropic.com/v1/messages");
    const headers = init!.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("sk-test");
    expect(headers["anthropic-version"]).toBe("2023-06-01");

    const body = JSON.parse(String(init!.body));
    expect(body.model).toBe("claude-opus-4-8");
    // Opus 4.8 rejects these — they must never be sent.
    expect(body.temperature).toBeUndefined();
    expect(body.top_p).toBeUndefined();
    expect(body).not.toHaveProperty("budget_tokens");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(res.text).toBe('{"ok":true}');
    expect(res.refusal).toBe(false);
  });

  it("maps stop_reason refusal to refusal=true", async () => {
    const fetchImpl = (async () =>
      makeRes(200, { stop_reason: "refusal", content: [] })) as unknown as typeof fetch;
    const client = new AnthropicLLMClient({ apiKey: "sk", fetchImpl });
    const res = await client.complete({ messages: [{ role: "user", content: "x" }] });
    expect(res.refusal).toBe(true);
  });

  it("throws on a non-2xx without leaking the API key", async () => {
    const fetchImpl = (async () =>
      makeRes(401, { error: "bad key" })) as unknown as typeof fetch;
    const client = new AnthropicLLMClient({ apiKey: "sk-secret", fetchImpl });
    await expect(
      client.complete({ messages: [{ role: "user", content: "x" }] }),
    ).rejects.toThrow(/401/);
    await expect(
      client.complete({ messages: [{ role: "user", content: "x" }] }),
    ).rejects.not.toThrow(/sk-secret/);
  });
});

describe("createLLMClient factory", () => {
  it("returns null when ANTHROPIC_API_KEY is absent (engine uses cached fallback)", () => {
    expect(createLLMClient({ env: {} })).toBeNull();
  });
  it("returns a live client when ANTHROPIC_API_KEY is set", () => {
    const client = createLLMClient({ env: { ANTHROPIC_API_KEY: "sk" } as NodeJS.ProcessEnv });
    expect(client).toBeInstanceOf(AnthropicLLMClient);
  });
});
