import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  type Finding,
  isFinding,
  isResolution,
  signature,
  InMemorySeenStore,
  checkSeen,
} from "../src/contracts/index";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");

function loadJson(rel: string): unknown {
  return JSON.parse(readFileSync(join(repoRoot, rel), "utf8"));
}

const baseFinding: Finding = {
  id: "find_test",
  timestamp: "2026-06-21T14:30:00Z",
  source: "browser-agent",
  traceId: "abc123",
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
  severityHint: "high",
};

describe("signature()", () => {
  it("is deterministic for the same Finding", () => {
    expect(signature(baseFinding)).toBe(signature({ ...baseFinding }));
  });

  it("ignores case + whitespace in detection-time fields", () => {
    const noisy: Finding = {
      ...baseFinding,
      area: "  Checkout ",
      expected: "Total  for 2x $10 item   == $20",
      observed: "TOTAL shows $10",
      reproSteps: ["Add item A", "add  item A again ", "OPEN CART"],
    };
    expect(signature(noisy)).toBe(signature(baseFinding));
  });

  it("does NOT depend on rootCause / triage-time fields (not circular)", () => {
    // signature only reads detection-time fields; adding unrelated props is a no-op.
    const withExtra = { ...baseFinding, rootCause: "anything", screenshotPath: "x.png" } as Finding;
    expect(signature(withExtra)).toBe(signature(baseFinding));
  });

  it("changes when a detection-time field changes", () => {
    expect(signature({ ...baseFinding, observed: "Total shows $20" })).not.toBe(
      signature(baseFinding),
    );
    expect(signature({ ...baseFinding, area: "search" })).not.toBe(signature(baseFinding));
  });

  it("is order-sensitive on reproSteps (order is part of the bug)", () => {
    expect(
      signature({ ...baseFinding, reproSteps: ["open cart", "add item A", "add item A again"] }),
    ).not.toBe(signature(baseFinding));
  });

  it("emits a stable, namespaced, fixed-length id", () => {
    const sig = signature(baseFinding);
    expect(sig).toMatch(/^sig_[0-9a-f]{32}$/);
  });
});

describe("InMemorySeenStore + checkSeen", () => {
  it("reports unseen, then seen after remember()", async () => {
    const store = new InMemorySeenStore();
    const first = await checkSeen(store, baseFinding);
    expect(first.seen).toBe(false);

    await store.remember(first.sig);

    const second = await checkSeen(store, baseFinding);
    expect(second.seen).toBe(true);
    expect(second.sig).toBe(first.sig);
  });

  it("dedups noisy-but-equivalent findings to the same signature", async () => {
    const store = new InMemorySeenStore();
    const a = await checkSeen(store, baseFinding);
    await store.remember(a.sig);
    const b = await checkSeen(store, { ...baseFinding, observed: "TOTAL   shows $10" });
    expect(b.seen).toBe(true);
  });

  it("treats a genuinely different finding as unseen", async () => {
    const store = new InMemorySeenStore();
    const a = await checkSeen(store, baseFinding);
    await store.remember(a.sig);
    const b = await checkSeen(store, { ...baseFinding, observed: "Total shows $30" });
    expect(b.seen).toBe(false);
  });
});

describe("type guards", () => {
  it("isFinding accepts valid + rejects malformed", () => {
    expect(isFinding(baseFinding)).toBe(true);
    expect(isFinding({ ...baseFinding, source: "nope" })).toBe(false);
    expect(isFinding({ ...baseFinding, reproSteps: "not-array" })).toBe(false);
    expect(isFinding(null)).toBe(false);
    expect(isFinding({})).toBe(false);
  });

  it("isResolution accepts valid + rejects malformed", () => {
    const res = {
      findingId: "find_x",
      confirmed: true,
      rootCause: "x",
      fixDiff: "diff",
      regressionTestPath: "tests/x.spec.ts",
      verified: true,
      status: "fixed",
    };
    expect(isResolution(res)).toBe(true);
    expect(isResolution({ ...res, status: "wat" })).toBe(false);
    expect(isResolution({ ...res, verified: "yes" })).toBe(false);
  });
});

describe("shipped fixtures satisfy the contracts", () => {
  it("sample-finding.json is a valid Finding", () => {
    expect(isFinding(loadJson("fixtures/sample-finding.json"))).toBe(true);
  });
  it("sample-resolution.json is a valid Resolution", () => {
    expect(isResolution(loadJson("fixtures/sample-resolution.json"))).toBe(true);
  });
  it("the sample Finding and Resolution refer to the same id", () => {
    const f = loadJson("fixtures/sample-finding.json") as Finding;
    const r = loadJson("fixtures/sample-resolution.json") as { findingId: string };
    expect(r.findingId).toBe(f.id);
  });
});
