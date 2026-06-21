import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import type { Finding } from "../src/contracts/index";
import { signature, isResolution } from "../src/contracts/index";
import { looksLikeUnifiedDiff } from "../src/triage/index";
import {
  SEEDED_SIGNATURE,
  cachedEntryFor,
  cachedRegressionTestFor,
  CachedFixStrategy,
} from "../src/cache/index";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

const seeded: Finding = {
  id: "find_seed",
  timestamp: "2026-06-21T14:30:00Z",
  source: "browser-agent",
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
  severityHint: "high",
};

describe("the cached diff is a real, applicable patch of the REAL checkout app", () => {
  // BUG-1 guard: the cached fix must patch the actual server-computed checkout
  // (web/src/app/api/checkout/_cart.ts) so "Bloodhound fixes the REAL code" holds.
  // If Shashank renames that file or changes the bug line, this goes red on purpose
  // — re-point the cached fix in src/cache/canonical.ts.
  const REAL_APP = "web/src/app/api/checkout/_cart.ts";

  it("targets the real app file, and its removed line exists there (so the fix applies)", () => {
    const entry = cachedEntryFor(seeded)!;
    expect(entry).not.toBeNull();
    expect(looksLikeUnifiedDiff(entry.fixDiff)).toBe(true);

    const target = entry.fixDiff.match(/^---\s+a\/(.+)$/m)?.[1]?.trim();
    expect(target).toBe(REAL_APP);

    const diffLines = entry.fixDiff.split("\n");
    const minus = diffLines.find((l) => l.startsWith("-") && !l.startsWith("---"))!.slice(1);
    const plus = diffLines.find((l) => l.startsWith("+") && !l.startsWith("+++"))!.slice(1);

    const realSrc = readFileSync(join(root, REAL_APP), "utf8");
    expect(realSrc).toContain(minus); // the buggy line really exists in the shipped app
    expect(realSrc).not.toContain(plus); // and the fix isn't already applied
  });

  it("matches the shipped dashboard fixture (sample-resolution.json) exactly", () => {
    const fixture = JSON.parse(readFileSync(join(root, "fixtures/sample-resolution.json"), "utf8"));
    expect(isResolution(fixture)).toBe(true);
    const entry = cachedEntryFor(seeded)!;
    expect(entry.fixDiff).toBe(fixture.fixDiff);
    // pin the path too, so the dashboard renders the same test location the engine emits
    expect(entry.regressionTestPath).toBe(fixture.regressionTestPath);
  });

  it("the cached entry is frozen (can't be mutated process-wide)", () => {
    expect(Object.isFrozen(cachedEntryFor(seeded))).toBe(true);
  });
});

describe("dedup keying", () => {
  it("a real seeded Finding hashes to SEEDED_SIGNATURE and hits the cache", () => {
    expect(signature(seeded)).toBe(SEEDED_SIGNATURE);
    expect(cachedEntryFor(seeded)).not.toBeNull();
  });

  it("hits for a noisy-but-equivalent finding", () => {
    expect(cachedEntryFor({ ...seeded, observed: "TOTAL   shows $10" })).not.toBeNull();
  });

  it("misses for an unrelated finding", () => {
    expect(cachedEntryFor({ ...seeded, area: "search", observed: "no results" })).toBeNull();
  });
});

describe("CachedFixStrategy", () => {
  it("proposes the cached fix for the seed and null otherwise", async () => {
    const s = new CachedFixStrategy();
    const fix = await s.propose({ finding: seeded, rootCause: "", trace: null });
    expect(fix).not.toBeNull();
    expect(fix!.strategy).toBe("cached-canonical");
    expect(fix!.fixDiff).toContain("line.lineTotal");
    expect(fix!.rootCause).toContain("quantity");

    const miss = await s.propose({ finding: { ...seeded, area: "search" }, rootCause: "", trace: null });
    expect(miss).toBeNull();
  });
});

describe("cachedRegressionTestFor", () => {
  it("returns a well-formed Playwright spec that asserts the invariant, not the bug", () => {
    const rt = cachedRegressionTestFor(seeded)!;
    expect(rt.path).toMatch(/\.spec\.ts$/);
    expect(rt.content).toContain("@playwright/test");
    expect(rt.content).toContain("toBe(52)"); // asserts the invariant ($52 = 2 × $26)
    expect(rt.content).not.toContain("toBe(26)"); // never the buggy value ($26)
  });

  it("drives the REAL /checkout testids, not the old placeholder UI", () => {
    // Guard for verify-lane #3: if this regresses to placeholder selectors the
    // verifier can never pass against the shipped app. Keep it pinned to the real
    // testids in web/src/app/checkout/_components.
    const rt = cachedRegressionTestFor(seeded)!;
    expect(rt.content).toContain("add-p1"); // Team Seat add button (ProductCard)
    expect(rt.content).toContain("cart-total"); // order-summary total (CartPanel)
    expect(rt.content).toContain("line-total");
    expect(rt.content).not.toContain("add item a"); // the removed placeholder
    expect(rt.content).not.toContain("open cart"); // (no such link in the real UI)
  });
});
