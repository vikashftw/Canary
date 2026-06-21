/**
 * Integration — cheap, high-value engine invariants the demo leans on.
 *
 *  1. signature() is STABLE + DETECTION-TIME-ONLY — the dedup key must not move
 *     between runs and must NOT fold in triage-time fields (rootCause/status/fix…)
 *     or per-instance fields (id/timestamp/traceId). If it did, the cache would
 *     miss and dedup would either over- or under-collapse.
 *  2. Dedup is IDEMPOTENT end-to-end — re-feeding the same bug (even reworded
 *     within the normalized fields) through the engine yields `duplicate`, so a
 *     re-triggered finding never double-resolves.
 *
 * Deterministic + offline: no env, no network, no daemon.
 */
import { describe, it, expect } from "vitest";

import {
  type Finding,
  signature,
  InMemorySeenStore,
} from "../../src/contracts/index";
import { FakeTraceClient } from "../../src/sentry/index";
import { SEEDED_SIGNATURE, cachedEntryFor } from "../../src/cache/index";
import { triage, type TriageDeps } from "../../src/triage/engine";

const base: Finding = {
  id: "find_inv_1",
  timestamp: "2026-06-21T14:30:00Z",
  source: "browser-agent",
  traceId: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
  severityHint: "high",
};

/** Offline deps with NO live model → cached canonical path, empty trace store. */
function deps(seen = new InMemorySeenStore()): TriageDeps {
  return { traceClient: new FakeTraceClient(), llm: null, seen };
}

describe("signature() is stable and detection-time-only", () => {
  it("is stable across runs and matches the cache's frozen SEEDED_SIGNATURE", () => {
    // The cache is keyed on signature(); if the algorithm drifts, the seeded bug
    // stops hitting the fallback. Pin the seeded value to the cache constant.
    expect(signature(base)).toBe(signature({ ...base }));
    expect(signature(base)).toBe(SEEDED_SIGNATURE);
    expect(cachedEntryFor(base)).not.toBeNull();
  });

  it("ignores per-instance fields (id, timestamp, traceId, screenshot, severity)", () => {
    const other: Finding = {
      ...base,
      id: "find_inv_999",
      timestamp: "2030-01-01T00:00:00Z",
      traceId: "ffffffffffffffffffffffffffffffff",
      screenshotPath: "artifacts/other.png",
      severityHint: "low",
    };
    expect(signature(other)).toBe(signature(base));
  });

  it("does NOT fold in triage-time fields (rootCause / fixDiff / status / verified)", () => {
    // signature() runs at DETECTION time; hashing a triage output would be
    // circular (the red-team's contract fix #1). Adding those props is a no-op.
    const withTriage = {
      ...base,
      rootCause: "qty not multiplied",
      fixDiff: "--- a\n+++ b\n@@\n-x\n+y\n",
      regressionTestPath: "tests/x.spec.ts",
      verified: true,
      status: "fixed",
    } as Finding;
    expect(signature(withTriage)).toBe(signature(base));
  });

  it("changes when a real detection-time field changes (no false dedup)", () => {
    expect(signature({ ...base, observed: "Total shows $30" })).not.toBe(signature(base));
    expect(signature({ ...base, area: "search" })).not.toBe(signature(base));
    expect(
      signature({ ...base, reproSteps: ["open cart", "add item A", "add item A again"] }),
    ).not.toBe(signature(base)); // repro order is part of the bug
  });

  it("is a stable, namespaced, fixed-width id", () => {
    expect(signature(base)).toMatch(/^sig_[0-9a-f]{32}$/);
  });
});

describe("dedup is idempotent end-to-end through the engine", () => {
  it("the SAME finding triaged twice with a shared store → second is a duplicate", async () => {
    const seen = new InMemorySeenStore();
    const first = await triage(base, deps(seen));
    expect(first.kind).toBe("resolved");

    const second = await triage(base, deps(seen));
    expect(second.kind).toBe("duplicate");
    if (second.kind !== "duplicate") return;
    expect(second.signature).toBe(SEEDED_SIGNATURE);
    expect(second.findingId).toBe(base.id);
  });

  it("a reworded-but-equivalent finding (same normalized fields) also dedups", async () => {
    const seen = new InMemorySeenStore();
    await triage(base, deps(seen));
    // Different id + noisy casing/whitespace in the detection text → same signature.
    const reworded: Finding = {
      ...base,
      id: "find_inv_dupe",
      observed: "TOTAL   shows $10",
      reproSteps: ["Add item A", "add  item A again ", "OPEN CART"],
    };
    const r = await triage(reworded, deps(seen));
    expect(r.kind).toBe("duplicate");
  });

  it("a genuinely different finding is NOT deduped against the first", async () => {
    const seen = new InMemorySeenStore();
    await triage(base, deps(seen));
    const different: Finding = {
      ...base,
      id: "find_inv_diff",
      area: "search",
      expected: "Searching 'foo' shows matching results",
      observed: "Search returns an empty list",
      reproSteps: ["type foo", "press enter"],
    };
    const r = await triage(different, deps(seen));
    expect(r.kind).toBe("resolved"); // distinct bug → worked, not skipped
  });
});
