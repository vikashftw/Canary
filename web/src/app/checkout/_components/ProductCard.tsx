"use client";

import { Badge } from "@/app/_components/ui";
import type { CatalogProduct } from "./types";

/**
 * A storefront catalog card. The Add button carries the deterministic testid
 * `add-<productId>` the explorer drives. Adding always increments ONE line for
 * this product server-side (qty=1 per click).
 */
export function ProductCard({
  product,
  onAdd,
  pending,
}: {
  product: CatalogProduct;
  onAdd: (productId: string) => void;
  pending: boolean;
}) {
  return (
    <div className="group relative flex flex-col rounded-xl border border-border bg-panel-2/60 p-4 transition-colors hover:border-violet/30">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-medium text-foreground">
            {product.name}
          </div>
          <div className="mt-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-muted">
            sentry · {product.id}
          </div>
        </div>
        <Badge tone={product.tone}>
          ${product.price}
          <span className="opacity-60">/mo</span>
        </Badge>
      </div>

      <p className="mt-3 text-[13px] leading-relaxed text-muted">
        {product.blurb}
      </p>

      <button
        type="button"
        data-testid={`add-${product.id}`}
        onClick={() => onAdd(product.id)}
        disabled={pending}
        className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg border border-violet/30 bg-violet/10 px-3 py-2 font-mono text-[12px] font-medium text-violet transition-colors hover:bg-violet/20 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <PlusGlyph />
        Add to cart
      </button>
    </div>
  );
}

function PlusGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="h-3.5 w-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  );
}
