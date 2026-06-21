/**
 * Cached canonical fixes — the demo's GUARANTEED fallback.
 *
 * "Cache the canonical fix + test for the seeded bug" (Vikash's Must, see
 * team-brain workstreams). When the live LLM fix deviates or there's no API key,
 * the engine (PR #6) falls back to a pre-verified fix + regression test, keyed by
 * the Finding's dedup `signature()`. The fix here is proven correct offline (see
 * tests/cache-canonical.test.ts), so the spine never depends on a live model.
 */

import type { Finding } from "../contracts/finding";
import { signature } from "../contracts/signature";
import type { FixStrategy, FixInput, ProposedFix } from "../triage/fixer";
import type { RegressionTest } from "../triage/regression";

export interface CachedEntry {
  rootCause: string;
  /** Unified-diff string (inline, per the artifact-location decision). */
  fixDiff: string;
  regressionTestPath: string;
  regressionTestContent: string;
  /** High by construction — this is the verified canonical fix. */
  confidence: number;
}

/* ---- The seeded checkout-total bug -------------------------------- */

// Detection-time fields of the seeded Finding (match fixtures/sample-finding.json).
// signature() reads only these, so the cache hits for any equivalent Finding.
// `satisfies` compiler-enforces the detection field set against the Finding type
// (so a typo/drift is a build error); the cast adapts it to signature()'s param.
const SEED_DETECTION = {
  area: "checkout",
  expected: "Total for 2x $10 item == $20",
  observed: "Total shows $10",
  reproSteps: ["add item A", "add item A again", "open cart"],
} satisfies Pick<Finding, "area" | "expected" | "observed" | "reproSteps">;

/** The dedup signature that the cache is keyed on. Exported for tests/engine. */
export const SEEDED_SIGNATURE = signature(SEED_DETECTION as Finding);

const CHECKOUT_TOTAL_FIX: CachedEntry = {
  rootCause:
    "Line total ignores quantity: computeSubtotal sums the unit price once per line " +
    "instead of price * qty (reference-app/cart.ts).",
  // NB: bare `@@` (no line offsets) — kept identical to the shipped fixture and
  // robust to source drift. The engine's on-disk applier (PR #6) must match by
  // line content (not `git apply`, which needs real `@@ -n,m +n,m @@` offsets).
  fixDiff:
    "--- a/reference-app/cart.ts\n" +
    "+++ b/reference-app/cart.ts\n" +
    "@@\n" +
    "-    subtotal += item.price;\n" +
    "+    subtotal += item.price * item.qty;\n",
  regressionTestPath: "tests/regression/checkout_total.spec.ts",
  regressionTestContent: `import { test, expect } from "@playwright/test";

// Regression test for the seeded checkout-total bug.
// Invariant: cart total === sum of line items (price * qty). Asserts the
// invariant (20), never the buggy value (10), so it fails on the bug and
// passes once the fix lands.
test("checkout total equals the sum of line items (2x $10 == $20)", async ({ page }) => {
  const base = process.env.BASE_URL ?? "http://localhost:3000";
  await page.goto(\`\${base}/checkout\`);
  await page.getByRole("button", { name: /add item a/i }).click();
  await page.getByRole("button", { name: /add item a/i }).click();
  await page.getByRole("link", { name: /open cart/i }).click();
  const raw = (await page.getByTestId("cart-total").textContent()) ?? "";
  const total = Number(raw.replace(/[^0-9.]/g, ""));
  expect(total).toBe(20);
});
`,
  confidence: 0.99,
};
// Freeze the singleton so a caller can't poison the process-wide fallback.
Object.freeze(CHECKOUT_TOTAL_FIX);

/** signature → cached entry. */
const CANONICAL_FIXES: Record<string, CachedEntry> = {
  [SEEDED_SIGNATURE]: CHECKOUT_TOTAL_FIX,
};

/** The cached entry for a Finding (by dedup signature), or null if none. */
export function cachedEntryFor(finding: Finding): CachedEntry | null {
  return CANONICAL_FIXES[signature(finding)] ?? null;
}

/** The cached regression test for a Finding, or null if none. */
export function cachedRegressionTestFor(finding: Finding): RegressionTest | null {
  const entry = cachedEntryFor(finding);
  return entry ? { path: entry.regressionTestPath, content: entry.regressionTestContent } : null;
}

/**
 * The cached-canonical fix strategy. Plugs into the engine's strategy chain so
 * `live-llm` → `cached-canonical` fallback is a config choice. Returns null when
 * there's no cached fix for the finding.
 */
export class CachedFixStrategy implements FixStrategy {
  readonly name = "cached-canonical" as const;

  async propose(input: FixInput): Promise<ProposedFix | null> {
    const entry = cachedEntryFor(input.finding);
    if (!entry) return null;
    return {
      rootCause: entry.rootCause,
      fixDiff: entry.fixDiff,
      strategy: this.name,
      notes: "cached canonical fix (pre-verified fallback)",
    };
  }
}
