import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  type TraceData,
  FakeTraceClient,
  SentryApiTraceClient,
  mapSentryTraceResponse,
  createTraceClient,
  traceHasErrors,
  findSpansByKeyword,
  summarizeTrace,
} from "../src/sentry/index";

const here = dirname(fileURLToPath(import.meta.url));
const tracesDir = join(here, "..", "fixtures", "traces");
const SEED_TRACE = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

describe("FakeTraceClient", () => {
  it("loads the seeded silent-bug trace from fixtures and returns it by id", async () => {
    const client = FakeTraceClient.fromFixturesDir(tracesDir);
    const trace = await client.getTrace(SEED_TRACE);
    expect(trace).not.toBeNull();
    expect(trace!.traceId).toBe(SEED_TRACE);
    // Silent bug: a real trace exists, but nothing threw.
    expect(traceHasErrors(trace!)).toBe(false);
    // The computeCartTotal span exposes the wrong math: qty=2, unit=10, subtotal=10.
    const [compute] = findSpansByKeyword(trace!, "computeCartTotal");
    expect(compute).toBeDefined();
    expect(compute!.data!["cart.total_quantity"]).toBe(2);
    expect(compute!.data!["cart.unit_price"]).toBe(10);
    expect(compute!.data!["cart.subtotal"]).toBe(10);
  });

  it("returns null for an unknown trace id", async () => {
    const client = FakeTraceClient.fromFixturesDir(tracesDir);
    expect(await client.getTrace("deadbeef")).toBeNull();
  });

  it("accepts traces via constructor + set()", async () => {
    const t: TraceData = { traceId: "t1", spans: [], errors: [] };
    const client = new FakeTraceClient([t]);
    expect(await client.getTrace("t1")).toEqual(t);
    client.set({ traceId: "t2", spans: [], errors: [] });
    expect(await client.getTrace("t2")).not.toBeNull();
  });
});

describe("summarizeTrace", () => {
  it("produces a deterministic, judge-friendly summary with the bug data", () => {
    const client = FakeTraceClient.fromFixturesDir(tracesDir);
    return client.getTrace(SEED_TRACE).then((trace) => {
      const summary = summarizeTrace(trace!);
      expect(summary).toContain("computeCartTotal");
      expect(summary).toContain("cart.subtotal = 10");
      expect(summary).toContain("cart.total_quantity = 2");
      // deterministic: same input → same output
      expect(summarizeTrace(trace!)).toBe(summary);
    });
  });
});

describe("mapSentryTraceResponse (raw Sentry shape → TraceData)", () => {
  it("flattens the children tree and merges measurements into data", () => {
    const raw = [
      {
        span_id: "root",
        parent_span_id: null,
        op: "http.server",
        transaction: "POST /api/cart",
        project_slug: "checkout-web",
        "start_timestamp": 1781274600,
        timestamp: 1781274600.1,
        tags: [{ key: "http.method", value: "POST" }],
        errors: [],
        children: [
          {
            span_id: "child",
            parent_span_id: "root",
            op: "function",
            description: "computeCartTotal",
            data: { "cart.subtotal": 10 },
            measurements: { "cart.qty": { value: 2 } },
            children: [],
          },
        ],
      },
    ];
    const trace = mapSentryTraceResponse("trace-xyz", raw);
    expect(trace.traceId).toBe("trace-xyz");
    expect(trace.spans).toHaveLength(2);
    const child = trace.spans.find((s) => s.spanId === "child")!;
    expect(child.description).toBe("computeCartTotal");
    expect(child.data).toMatchObject({ "cart.subtotal": 10, "cart.qty": 2 });
    const root = trace.spans.find((s) => s.spanId === "root")!;
    expect(root.tags).toEqual({ "http.method": "POST" });
  });

  it("collects errors across the tree", () => {
    const raw = [
      {
        span_id: "root",
        op: "http.server",
        errors: [{ type: "TypeError", value: "boom", level: "error" }],
        children: [],
      },
    ];
    const trace = mapSentryTraceResponse("t", raw);
    expect(traceHasErrors(trace)).toBe(true);
    expect(trace.errors[0]).toMatchObject({ type: "TypeError", value: "boom" });
  });

  it("collects orphan_errors (errors not attached to a transaction)", () => {
    const raw = {
      transactions: [{ span_id: "a", op: "x", children: [] }],
      orphan_errors: [{ type: "ReferenceError", value: "x is not defined", level: "error" }],
    };
    const trace = mapSentryTraceResponse("t", raw);
    expect(trace.spans).toHaveLength(1);
    expect(traceHasErrors(trace)).toBe(true);
    expect(trace.errors[0]).toMatchObject({ type: "ReferenceError" });
  });

  it("tolerates wrapped shapes ({transactions:[...]}) and odd values", () => {
    const raw = { transactions: [{ span_id: "a", op: "x", children: [] }] };
    const trace = mapSentryTraceResponse("t", raw);
    expect(trace.spans).toHaveLength(1);
    expect(trace.spans[0]!.spanId).toBe("a");
  });
});

describe("SentryApiTraceClient (injected fetch, no network)", () => {
  const makeRes = (status: number, body: unknown): Response =>
    ({
      status,
      ok: status >= 200 && status < 300,
      json: async () => body,
      text: async () => JSON.stringify(body),
    }) as unknown as Response;

  it("hits the events-trace endpoint with auth + maps the response", async () => {
    let calledUrl = "";
    let authHeader = "";
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calledUrl = String(url);
      authHeader = String((init?.headers as Record<string, string>)?.Authorization ?? "");
      return makeRes(200, [{ span_id: "root", op: "http.server", children: [] }]);
    }) as unknown as typeof fetch;

    const client = new SentryApiTraceClient({
      authToken: "tok_123",
      org: "my-org",
      fetchImpl,
    });
    const trace = await client.getTrace(SEED_TRACE);
    expect(calledUrl).toContain("/api/0/organizations/my-org/events-trace/" + SEED_TRACE + "/");
    expect(authHeader).toBe("Bearer tok_123");
    expect(trace!.spans).toHaveLength(1);
  });

  it("returns null on 404 (trace not yet ingested)", async () => {
    const fetchImpl = (async () => makeRes(404, {})) as unknown as typeof fetch;
    const client = new SentryApiTraceClient({ authToken: "t", org: "o", fetchImpl });
    expect(await client.getTrace("x")).toBeNull();
  });

  it("throws on auth failure", async () => {
    const fetchImpl = (async () => makeRes(401, { detail: "nope" })) as unknown as typeof fetch;
    const client = new SentryApiTraceClient({ authToken: "t", org: "o", fetchImpl });
    await expect(client.getTrace("x")).rejects.toThrow(/401/);
  });
});

describe("createTraceClient factory", () => {
  it("returns the fake when no Sentry env is set", () => {
    const client = createTraceClient({ env: {}, fixturesDir: tracesDir });
    expect(client).toBeInstanceOf(FakeTraceClient);
  });

  it("returns the live client when SENTRY_AUTH_TOKEN + SENTRY_ORG are set", () => {
    const client = createTraceClient({
      env: { SENTRY_AUTH_TOKEN: "t", SENTRY_ORG: "o" } as NodeJS.ProcessEnv,
    });
    expect(client).toBeInstanceOf(SentryApiTraceClient);
  });
});
