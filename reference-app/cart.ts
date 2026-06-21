/**
 * Canonical system-under-test for the SEEDED checkout-total bug.
 *
 * This is the minimal, pure module that Vikash's CACHED canonical fix patches and
 * the regression test guards — the demo's guaranteed fallback target. It is NOT
 * the demo app: Shashank's real server-computed checkout lives in `web/`. The path
 * (`reference-app/cart.ts`) matches the shared `sample-resolution.json` fixture so
 * the dashboard's displayed diff is real and applicable.
 */
export interface CartLine {
  name: string;
  price: number;
  qty: number;
}

/**
 * Subtotal of a cart. BUG: this adds the unit price once per line, ignoring
 * `qty` — so 2× a $10 item totals $10 instead of $20. The cached fix multiplies
 * by quantity.
 */
export function computeSubtotal(lines: CartLine[]): number {
  let subtotal = 0;
  for (const item of lines) {
    subtotal += item.price;
  }
  return subtotal;
}
