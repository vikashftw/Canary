// traffic.ts — Case-2 SIMULATED checkout-traffic generator for the Bloodhound demo.
//
// ⚠️ HONESTY DISCLOSURE (read this first):
//   • This is SIMULATED production traffic, NOT real users. Every "order" below is
//     synthesised in-process from a seeded PRNG.
//   • It is SEEDED + REPRODUCIBLE: the series is a pure function of `tick` (no
//     Date.now / Math.random), so the SAME tick ALWAYS yields the SAME window.
//     That is what lets the demo replay identically on the projector.
//   • It is INDEPENDENT of the anomaly detector. This module ONLY models user
//     orders and reports rolled-up totals (orders / revenue / aov). It does NOT
//     decide what is anomalous, does not know the detector's thresholds, and is
//     never tuned against the detector. A SEPARATE module consumes this output and
//     makes the detection call. (Keeps the demo credible: the generator can't be
//     accused of being shaped to make the detector look good.)
//
// THE BUG WE MODEL (the real one in web/src/app/api/checkout/_cart.ts):
//   checkout's computeTotal() sums each line's `unitPrice` ONCE, ignoring qty — a
//   line of qty 2 of a $26 item contributes $26 instead of $52. The per-line math
//   is correct; only the rolled-up order total is wrong, and ONLY when a line's
//   qty > 1. So the discrepancy is silent and quantity-dependent. Below, the same
//   silent rule is applied: when `buggy`, a multi-qty line contributes unitPrice
//   exactly once. It's a TEAM-SEATS product, so MOST orders are multi-quantity,
//   and the bug (charging one seat regardless of qty) craters AOV ~54%.

// ---------------------------------------------------------------------------
// Catalog — HARDCODED. Keep in sync with _cart CATALOG
// (web/src/app/api/checkout/_cart.ts). Inlined on purpose: importing _cart pulls
// in @sentry/nextjs + node:fs and would make this module untestable in isolation.
//   p1 "Team Seat"          $26
//   p2 "Session Replay 10k" $29
//   p3 "Uptime Monitor"     $5
// ---------------------------------------------------------------------------
interface CatalogItem {
  productId: string;
  unitPrice: number;
}

const CATALOG: readonly CatalogItem[] = [
  { productId: "p1", unitPrice: 26 }, // Team Seat
  { productId: "p2", unitPrice: 29 }, // Session Replay 10k
  { productId: "p3", unitPrice: 5 }, // Uptime Monitor
] as const;

// ---------------------------------------------------------------------------
// Seeded PRNG — mulberry32. Deterministic 32-bit generator: from one numeric
// seed it yields a reproducible stream of floats in [0, 1). We derive the seed
// from `tick` so every window is a pure, repeatable function of its tick.
// ---------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Stable per-tick seed. We fold the tick through a constant so adjacent ticks
 * don't produce visually-correlated streams, while staying 100% deterministic.
 */
function seedForTick(tick: number): number {
  // (tick + 1) so tick 0 isn't a degenerate all-zero seed; XOR a fixed salt.
  return ((tick + 1) * 0x9e3779b1) ^ 0x1234567;
}

/** Inclusive integer in [min, max] from a [0,1) draw. */
function intInRange(r: number, min: number, max: number): number {
  return min + Math.floor(r * (max - min + 1));
}

// ---------------------------------------------------------------------------
// Public shape consumed by the (separate) detector / chart layer.
// ---------------------------------------------------------------------------
export interface TrafficWindow {
  /** The window index. Same tick ⇒ same window (seeded + reproducible). */
  tick: number;
  /** Number of simulated checkout orders in this window. */
  orders: number;
  /** Σ of per-order totals (computed the way the app would — see `buggy`). */
  revenue: number;
  /** Average order value = revenue / orders. */
  aov: number;
}

// ---------------------------------------------------------------------------
// Quantity distribution — a TEAM-SEATS product, so a checkout is a team buying N
// seats of a plan and MOST orders are multi-quantity:
//   qty 1 ~25%, qty 2 ~40%, qty 3 ~25%, qty 4 ~10%  ⇒  E[qty] ≈ 2.2.
//
// WHY → the bug loses revenue on EVERY multi-qty line, and unitPrice is independent
// of qty, so:
//   dip = Σ unitPrice·(qty−1) / Σ unitPrice·qty = 1 − 1/E[qty].
// Here 1 − 1/2.2 ≈ 0.54 ⇒ revenue/checkout craters ~54%. Dramatic AND plausible:
// for a seats product, charging one seat regardless of quantity ~halves revenue.
// ---------------------------------------------------------------------------
function pickQuantity(r: number): number {
  if (r < 0.25) return 1; // ~25% single seat
  if (r < 0.65) return 2; // ~40% two seats
  if (r < 0.9) return 3; // ~25% three seats
  return 4; // ~10% four seats
}

/**
 * Simulate one window of checkout traffic and roll it up.
 *
 * Per window: ~30–60 orders. Each order is a team buying N seats of one plan (one
 * catalog line, qty from the team-seats distribution). The order total is summed
 * the way the app computes it:
 *   • correct (buggy=false): Σ unitPrice × qty   (matches per-line math)
 *   • buggy  (buggy=true):   multi-qty lines contribute unitPrice ONCE — the real
 *                            silent _cart bug (qty ignored in the roll-up).
 *
 * Pure + deterministic: identical (tick, buggy) ⇒ identical TrafficWindow.
 */
export function simulateTraffic(tick: number, buggy: boolean): TrafficWindow {
  const rng = mulberry32(seedForTick(tick));

  const orders = intInRange(rng(), 30, 60); // ~30–60 orders / window
  let revenue = 0;

  for (let o = 0; o < orders; o++) {
    const lineCount = 1; // one product/order — a team buys N seats of one plan
    let orderTotal = 0;

    for (let l = 0; l < lineCount; l++) {
      const item = CATALOG[intInRange(rng(), 0, CATALOG.length - 1)]!;
      const qty = pickQuantity(rng());

      if (buggy && qty > 1) {
        // THE BUG: a multi-qty line adds unitPrice exactly once (qty ignored).
        orderTotal += item.unitPrice;
      } else {
        // CORRECT: full line cost = unitPrice × qty.
        orderTotal += item.unitPrice * qty;
      }
    }

    revenue += orderTotal;
  }

  const aov = orders > 0 ? revenue / orders : 0;
  return { tick, orders, revenue, aov };
}

// ---------------------------------------------------------------------------
// BASELINE_AOV — the steady bug-off AOV.
//
// HOW IT'S DERIVED: the long-run mean of simulateTraffic(t, false).aov over many
// ticks. We compute it ONCE at module load by averaging a large, fixed sweep of
// seeded windows (deterministic, so this constant is stable across runs/machines
// — no Date/Math.random anywhere in the path). Using the empirical mean of the
// exact generator (rather than a hand-derived closed form) guarantees
// BASELINE_AOV is consistent with what simulateTraffic actually emits, so a
// bug-off window sits within a small band of this value.
//
// Analytic sanity check: E[order] = E[lines] · E[unitPrice] · E[qty].
//   E[lines] = 1 (one product/order); E[unitPrice] = (26+29+5)/3 = 20;
//   E[qty] = 1·.25 + 2·.40 + 3·.25 + 4·.10 = 2.2  ⇒  E[order] = 1·20·2.2 = 44.
// AOV = E[order] (revenue/orders) ⇒ ~$44, which the empirical sweep matches.
// ---------------------------------------------------------------------------
function computeBaselineAov(sweepTicks: number): number {
  let sum = 0;
  for (let t = 0; t < sweepTicks; t++) {
    sum += simulateTraffic(t, false).aov;
  }
  return sum / sweepTicks;
}

/** Steady bug-off AOV — long-run mean of the seeded generator (see above). */
export const BASELINE_AOV: number = computeBaselineAov(2000);
