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
    "Order total ignores quantity: computeTotal sums each line's unitPrice once " +
    "instead of the full line cost (lineTotal = unitPrice * qty) in " +
    "web/src/app/api/checkout/_cart.ts.",
  // BUG-1 (2026-06-21): this diff targets the REAL merged checkout app
  // (`web/src/app/api/checkout/_cart.ts`), so the demo shows a fix against the file
  // the audience actually sees. tests/cache-canonical verifies the removed line
  // exists in that real file (the "fixes real code" guard). NB: bare `@@` (no line
  // offsets) — robust to source drift; the engine's on-disk applier matches by line
  // CONTENT, not `git apply` (which needs real offsets).
  fixDiff:
    "--- a/web/src/app/api/checkout/_cart.ts\n" +
    "+++ b/web/src/app/api/checkout/_cart.ts\n" +
    "@@\n" +
    "-    total += line.unitPrice;\n" +
    "+    total += line.lineTotal;\n",
  regressionTestPath: "tests/regression/checkout_total.spec.ts",
  // verify-lane #3 / BUG-1 fast-follow (2026-06-21): this Playwright test now
  // drives the REAL /checkout app (web/src/app/checkout) via its real testids
  // (add-p1 = Team Seat $26, line-total, cart-total) and the live catalog — no
  // more placeholder "add item a"/$10 UI. It asserts the invariant (order total
  // === sum of line totals), so it FAILS on the seeded bug (computeTotal sums
  // unitPrice once → $26 for 2× Team Seat) and PASSES once _cart.ts uses
  // lineTotal ($52). NB: the seed Finding's wording ($10/$20) stays fictional —
  // it only feeds signature(); re-basing it onto the real catalog is the separate,
  // coordinated #2 cutover (out of scope here — the signature is unchanged so the
  // cache still fires).
  regressionTestContent: `import { test, expect } from "@playwright/test";

// Regression test for the seeded checkout-total bug, against the REAL checkout
// app (web/src/app/checkout). Invariant: the order total equals the sum of the
// line totals (unitPrice * qty). The seeded bug sums unitPrice once per line,
// ignoring qty, so two Team Seats ($26) total $26 instead of $52. We assert the
// invariant (and the concrete $52) — never the buggy $26 — so it fails on the
// bug and passes once the fix lands.
const money = (s: string | null): number => Number((s ?? "").replace(/[^0-9.]/g, ""));

test("checkout order total equals the sum of line totals (2x Team Seat = $52)", async ({ page }) => {
  const base = process.env.BASE_URL ?? "http://localhost:3000";
  await page.goto(\`\${base}/checkout\`);

  // Start from a clean cart (an in-memory singleton; reset is idempotent).
  await page.getByTestId("reset").click();

  // Add the Team Seat plan ($26) twice -> one line, qty 2, lineTotal $52.
  await page.getByTestId("add-p1").click();
  await page.getByTestId("add-p1").click();
  await expect(page.getByTestId("line-qty")).toHaveText("2");

  // Invariant: the rolled-up total must equal the sum of the per-line totals.
  const lineTotals = await page.getByTestId("line-total").allTextContents();
  const sumOfLines = lineTotals.reduce((acc, s) => acc + money(s), 0);
  const cartTotal = money(await page.getByTestId("cart-total").textContent());

  expect(cartTotal).toBe(sumOfLines);
  expect(cartTotal).toBe(52); // $52 = 2 × $26; the seeded bug shows $26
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
