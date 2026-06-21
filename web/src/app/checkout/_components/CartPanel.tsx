"use client";

import { Badge, Code } from "@/app/_components/ui";
import type { Cart } from "./types";

/**
 * The order-summary surface — a Sentry-style billing panel.
 *
 * Renders EXACTLY the server payload: each line's lineTotal (correct) and the
 * cart `total` (server-computed; carries the seeded silent bug). It never
 * recomputes the total client-side, so the explorer can observe the divergence.
 *
 * Required testids: cart-total, line-item / line-name / line-qty / line-total.
 */
export function CartPanel({
  cart,
  currency,
  onReset,
  pending,
  loading,
}: {
  cart: Cart | null;
  currency: string;
  onReset: () => void;
  pending: boolean;
  loading: boolean;
}) {
  const items = cart?.items ?? [];
  const isEmpty = items.length === 0;
  const total = cart?.total ?? 0;
  const unitCount = items.reduce((n, i) => n + i.qty, 0);

  return (
    <div className="flex h-full flex-col">
      {/* Line items */}
      <div className="flex-1">
        {isEmpty ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-panel-2/40 px-4 py-10 text-center">
            <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
              {loading ? "loading cart…" : "cart empty"}
            </span>
            <span className="text-[12px] text-muted/70">
              Add a plan to start an order.
            </span>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {items.map((line) => (
              <li
                key={line.productId}
                data-testid="line-item"
                className="flex items-center gap-3 py-3 first:pt-0"
              >
                <div className="min-w-0 flex-1">
                  <div
                    data-testid="line-name"
                    className="truncate text-[14px] text-foreground"
                  >
                    {line.name}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-muted">
                    <span>${line.unitPrice}</span>
                    <span className="opacity-50">×</span>
                    <span data-testid="line-qty" className="text-foreground/70">
                      {line.qty}
                    </span>
                  </div>
                </div>
                <div
                  data-testid="line-total"
                  className="shrink-0 font-mono text-[14px] tabular-nums text-foreground"
                >
                  ${line.lineTotal}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Total + actions */}
      <div className="mt-5 border-t border-border pt-4">
        <div className="flex items-end justify-between">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
              order total
            </div>
            <div className="mt-1 flex items-center gap-2">
              <Code>{currency}</Code>
              {!isEmpty && (
                <span className="font-mono text-[11px] text-muted">
                  {unitCount} {unitCount === 1 ? "unit" : "units"}
                </span>
              )}
            </div>
          </div>
          <div
            data-testid="cart-total"
            className="font-mono text-3xl font-semibold tabular-nums text-accent"
          >
            ${total}
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            disabled
            className="flex-1 cursor-not-allowed rounded-lg border border-border bg-panel-2 px-3 py-2.5 font-mono text-[12px] font-medium text-foreground/60"
            title="Demo surface — checkout is not wired to a payment processor"
          >
            Checkout
          </button>
          <button
            type="button"
            data-testid="reset"
            onClick={onReset}
            disabled={pending}
            className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2.5 font-mono text-[12px] font-medium text-accent transition-colors hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Reset
          </button>
        </div>

        <p className="mt-3 flex items-center gap-1.5 text-[11px] leading-snug text-muted">
          <Badge tone="amber">silent-bug surface</Badge>
          <span className="text-muted/80">
            total is server-computed
          </span>
        </p>
      </div>
    </div>
  );
}
