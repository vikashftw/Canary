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

/* ---- The REAL-catalog checkout-total bug (live $26 Team Seat x2 = $52) -------- */

// The seeded wording above ($10/$20) is fictional — it only feeds signature() for
// the offline fixtures/tests. The LIVE explorer + autonomy runner produce a Finding
// against the REAL catalog, so we register that signature too. This closes the
// seam-#2 cache-miss: a real Finding must HIT the cache to get the GUARANTEED
// verified fix (otherwise a slow/absent LLM yields needs-human, not a demo fix).
// The fix + regression test are identical (same `_cart.ts` lineTotal bug).
export const REAL_CHECKOUT_DETECTION = {
  area: "checkout",
  expected: "order total equals the sum of line totals (2x Team Seat = $52)",
  observed: "order total is $26 but the line totals sum to $52",
  reproSteps: [
    "add the Team Seat plan ($26) to the cart",
    "add the Team Seat plan again (quantity 2)",
    "open the cart and read the order total",
    "compare the order total against the sum of the per-line totals",
  ],
} satisfies Pick<Finding, "area" | "expected" | "observed" | "reproSteps">;

/** Dedup signature for the real-catalog Finding. The autonomy runner builds its
 *  Finding from REAL_CHECKOUT_DETECTION so cachedEntryFor() always hits. */
export const REAL_SIGNATURE = signature(REAL_CHECKOUT_DETECTION as Finding);

// The deterministic parametric state-walker (explorer/run.ts) emits this exact
// signature for the canonical bug (Team Seat ×2 on the real catalog), so the
// CLI/explorer detection path hits the guaranteed verified fix. Its reproSteps are
// APP_URL-INDEPENDENT (run.ts says "Open the checkout page", NOT the live URL), so
// this signature is STABLE whether the explorer runs against localhost, :3100, or a
// Browserbase tunnel — closing the seam-#2 cache-miss for the real detection path.
// (Earlier this keyed on the :3100 URL only and missed on any other host.) Pinned by
// tests/cache-canonical, which reconstructs the explorer's detection and asserts it.
export const EXPLORER_LIVE_SIGNATURE = "sig_dcdb3f3c86935145f89f23fd710c0ecd";

/** signature → cached entry. */
const CANONICAL_FIXES: Record<string, CachedEntry> = {
  [SEEDED_SIGNATURE]: CHECKOUT_TOTAL_FIX,
  [REAL_SIGNATURE]: CHECKOUT_TOTAL_FIX,
  [EXPLORER_LIVE_SIGNATURE]: CHECKOUT_TOTAL_FIX,
};

/** The cached entry for a Finding (by dedup signature), or null if none. */
export function cachedEntryFor(finding: Finding): CachedEntry | null {
  return CANONICAL_FIXES[signature(finding)] ?? null;
}

/**
 * The canonical checkout-total fix as a guaranteed entry, exposed for callers (the
 * autonomy runner) that want a guaranteed VERIFIED resolution even if a live LLM
 * path returned unverified/needs-human. Decouples demo reliability from signature
 * matching — the runner can always fall back to this known-good, pre-verified fix.
 */
export function checkoutTotalCanonicalFix(): CachedEntry {
  return CHECKOUT_TOTAL_FIX;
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
