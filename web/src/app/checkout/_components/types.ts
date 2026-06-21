// Shared cart shape — mirrors the STABLE server contract returned by the
// /api/checkout/* route handlers (consumed by both this UI and the explorer):
//
//   { items: [{ productId, name, unitPrice, qty, lineTotal }], total,
//     currency: "USD", traceId }
//
// NOTE: `total` is server-computed and INTENTIONALLY carries the seeded silent
// bug (it sums unitPrice ignoring qty). The UI renders exactly what the server
// returns — it never recomputes — so the browser-agent oracle can catch the
// divergence between the line totals and the cart total.

export interface CartLine {
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
  lineTotal: number;
}

export interface Cart {
  items: CartLine[];
  total: number;
  currency: string;
  traceId?: string;
}

/** Static catalog framing for the storefront cards (display-only). */
export interface CatalogProduct {
  id: string;
  name: string;
  price: number;
  blurb: string;
  tone: "violet" | "crimson" | "emerald";
}

/** Sentry-themed catalog — prices are whole-dollar and match the server. */
export const CATALOG: CatalogProduct[] = [
  {
    id: "p1",
    name: "Team Seat",
    price: 26,
    blurb: "Per-developer access to the org — issues, traces, alerts.",
    tone: "violet",
  },
  {
    id: "p2",
    name: "Session Replay 10k",
    price: 29,
    blurb: "10k replays / mo — watch the silent failure the user hit.",
    tone: "crimson",
  },
  {
    id: "p3",
    name: "Uptime Monitor",
    price: 5,
    blurb: "Cron + endpoint checks with trace-linked downtime alerts.",
    tone: "emerald",
  },
];
