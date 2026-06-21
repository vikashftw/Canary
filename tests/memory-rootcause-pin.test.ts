import { describe, it, expect } from "vitest";

import type { Finding } from "../src/contracts";
import {
  FakeFindingStore,
  SentryFindingStore,
  type RootCausePin,
} from "../src/memory/index";

function finding(over: Partial<Finding> = {}): Finding {
  return {
    id: "find_test_1",
    timestamp: "2026-06-21T10:00:00Z",
    source: "browser-agent",
    area: "checkout",
    expected: "Total for 2x $10 item == $20",
    observed: "Total shows $10",
    reproSteps: ["add item A", "add item A again", "open cart"],
    ...over,
  };
}

const makeRes = (status: number, body: unknown): Response =>
  ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }) as unknown as Response;

describe("FakeFindingStore.pinRootCause", () => {
  it("records the pin once the finding has an issue", async () => {
    const store = new FakeFindingStore();
    const f = finding();
    await store.recordFinding(f);
    const pin: RootCausePin = {
      findingId: f.id,
      rootCause: "qty not multiplied into line total in _cart.ts",
    };
    await store.pinRootCause(pin);
    expect(store.rootCausePin(f.id)?.rootCause).toContain("_cart.ts");
  });

  it("no-ops when no issue exists for the finding (nothing to pin onto)", async () => {
    const store = new FakeFindingStore();
    await store.pinRootCause({ findingId: "find_unknown", rootCause: "x" });
    expect(store.rootCausePin("find_unknown")).toBeNull();
  });
});

describe("SentryFindingStore.pinRootCause (injected fetch, no network)", () => {
  it("finds the issue by findingId, then POSTs the diagnosis as an issue note", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const fetchImpl = (async (u: string | URL | Request, init?: RequestInit) => {
      const url = String(u);
      const method = String(init?.method ?? "GET");
      calls.push({ url, method, body: init?.body ? String(init.body) : undefined });
      if (method === "GET") return makeRes(200, [{ id: "778899" }]); // findIssueByFindingId
      return makeRes(201, { id: "note_1" }); // comment POST
    }) as unknown as typeof fetch;

    const store = new SentryFindingStore({
      authToken: "tok",
      org: "prajit",
      project: "javascript-nextjs",
      fetchImpl,
    });
    await store.pinRootCause({
      findingId: "find_test_1",
      rootCause: "total reused the first item's price in _cart.ts",
      confidence: 0.9,
    });

    // Two calls: 1) issue lookup by findingId tag, 2) the note POST onto it.
    expect(calls).toHaveLength(2);
    const post = calls[1]!;
    expect(post.method).toBe("POST");
    expect(post.url).toContain("/issues/778899/comments/");
    const body = JSON.parse(post.body!) as { text: string };
    expect(body.text).toContain("total reused the first item's price");
    expect(body.text).toContain("90%"); // confidence rendered into the note
  });

  it("does NOT post a note when the issue can't be found (best-effort no-op)", async () => {
    const methods: string[] = [];
    const fetchImpl = (async (_u: string | URL | Request, init?: RequestInit) => {
      methods.push(String(init?.method ?? "GET"));
      return makeRes(200, []); // search finds nothing
    }) as unknown as typeof fetch;
    const store = new SentryFindingStore({
      authToken: "t",
      org: "o",
      project: "p",
      fetchImpl,
    });
    await store.pinRootCause({ findingId: "nope", rootCause: "x" });
    expect(methods).toEqual(["GET"]); // only the lookup, no POST
  });
});
