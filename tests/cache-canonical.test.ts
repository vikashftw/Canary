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

import { computeSubtotal as buggy } from "../reference-app/cart";
import { computeSubtotal as fixed } from "../reference-app/cart.fixed";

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

describe("seeded bug reproduces and the cached fix corrects it", () => {
  it("buggy computeSubtotal ignores quantity; fixed honors it", () => {
    const lines = [{ name: "A", price: 10, qty: 2 }];
    expect(buggy(lines)).toBe(10); // bug: 2x $10 = $10
    expect(fixed(lines)).toBe(20); // invariant: 2x $10 = $20
  });

  it("holds across multiple lines", () => {
    const lines = [
      { name: "A", price: 10, qty: 2 },
      { name: "B", price: 5, qty: 3 },
    ];
    expect(buggy(lines)).toBe(15); // 10 + 5
    expect(fixed(lines)).toBe(35); // 20 + 15
  });
});

describe("the cached diff is a real, applicable patch of the source", () => {
  it("its removed/added lines match the buggy/fixed source files", () => {
    const entry = cachedEntryFor(seeded)!;
    expect(entry).not.toBeNull();
    expect(looksLikeUnifiedDiff(entry.fixDiff)).toBe(true);

    const diffLines = entry.fixDiff.split("\n");
    const minus = diffLines.find((l) => l.startsWith("-") && !l.startsWith("---"))!.slice(1);
    const plus = diffLines.find((l) => l.startsWith("+") && !l.startsWith("+++"))!.slice(1);

    const cartSrc = readFileSync(join(root, "reference-app/cart.ts"), "utf8");
    const fixedSrc = readFileSync(join(root, "reference-app/cart.fixed.ts"), "utf8");

    expect(cartSrc).toContain(minus); // the buggy line exists in cart.ts
    expect(cartSrc).not.toContain(plus);
    expect(fixedSrc).toContain(plus); // the fixed line exists in cart.fixed.ts
    expect(fixedSrc).not.toContain(minus);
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
    expect(fix!.fixDiff).toContain("item.price * item.qty");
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
    expect(rt.content).toContain("toBe(20)"); // asserts the invariant
    expect(rt.content).not.toContain("toBe(10)"); // never the buggy value
  });
});
