/**
 * In-memory single-session checkout cart + product catalog.
 *
 * Monetary values (`unitPrice`, `lineTotal`, `total`) are plain numbers in
 * US dollars (e.g. `10` means $10.00). No cents/integer-minor-unit modeling —
 * this is a demo checkout.
 */

export interface Product {
  productId: string;
  name: string;
  /** Price for a single unit, in USD. */
  unitPrice: number;
}

export interface CartLine {
  productId: string;
  name: string;
  /** Price for a single unit, in USD. */
  unitPrice: number;
  qty: number;
  /** unitPrice * qty, in USD. */
  lineTotal: number;
}

export interface CartResponse {
  items: CartLine[];
  /** Sum of every line's lineTotal, in USD. */
  total: number;
  currency: 'USD';
}

/** Small fixed product catalog. Prices are in USD. */
export const CATALOG: Product[] = [
  { productId: 'p1', name: 'Widget', unitPrice: 10 },
  { productId: 'p2', name: 'Gadget', unitPrice: 25 },
  { productId: 'p3', name: 'Sticker', unitPrice: 3 },
];

export function getProduct(productId: string): Product | undefined {
  return CATALOG.find((p) => p.productId === productId);
}

/**
 * Module-private cart state. One line per product; quantities accumulate.
 * (Single-session demo, so a single in-memory array is sufficient.)
 */
const lines: CartLine[] = [];

/**
 * Add `qty` of `productId` to the cart.
 * If a line for the product already exists, its quantity is incremented
 * (one line per product); otherwise a new line is appended.
 * Returns the up-to-date cart snapshot.
 */
export function addToCart(productId: string, qty = 1): CartResponse {
  const product = getProduct(productId);
  if (!product) {
    throw new ProductNotFoundError(productId);
  }
  const amount = normalizeQty(qty);

  const existing = lines.find((l) => l.productId === productId);
  if (existing) {
    existing.qty += amount;
    existing.lineTotal = existing.unitPrice * existing.qty;
  } else {
    lines.push({
      productId: product.productId,
      name: product.name,
      unitPrice: product.unitPrice,
      qty: amount,
      lineTotal: product.unitPrice * amount,
    });
  }
  return snapshot();
}

/** Clear every line. Returns the (now empty) cart. */
export function resetCart(): CartResponse {
  lines.length = 0;
  return snapshot();
}

/** Current cart snapshot. */
export function getCart(): CartResponse {
  return snapshot();
}

/**
 * Compute the order total from the cart lines, in USD.
 *
 * The total should reflect the full cost of the order across all units.
 */
export function computeTotal(items: CartLine[]): number {
  let total = 0;
  for (const line of items) {
    total += line.unitPrice;
  }
  return total;
}

function snapshot(): CartResponse {
  // Return copies so callers can't mutate internal state.
  const items = lines.map((l) => ({ ...l }));
  return {
    items,
    total: computeTotal(items),
    currency: 'USD',
  };
}

function normalizeQty(qty: unknown): number {
  const n = Number(qty);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}

export class ProductNotFoundError extends Error {
  constructor(public readonly productId: string) {
    super(`Unknown productId: ${productId}`);
    this.name = 'ProductNotFoundError';
  }
}
