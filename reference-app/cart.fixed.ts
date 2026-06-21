/**
 * Post-fix reference for `reference-app/cart.ts` — used ONLY to verify that the
 * cached canonical fix produces correct behavior (computeSubtotal honors qty).
 * Identical to cart.ts except the one fixed line. Not imported by the app.
 */
export interface CartLine {
  name: string;
  price: number;
  qty: number;
}

/** Subtotal of a cart, with quantity correctly applied (the fixed version). */
export function computeSubtotal(lines: CartLine[]): number {
  let subtotal = 0;
  for (const item of lines) {
    subtotal += item.price * item.qty;
  }
  return subtotal;
}
