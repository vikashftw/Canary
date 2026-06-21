"use client";

// Bloodhound — checkout cart (the buggy surface the oracles hunt).
//
// A Sentry-styled billing/checkout surface: a catalog of plans you Add to a
// cart, and an order-summary Panel that renders EXACTLY what the server returns.
//
// The page is a thin client: every mutation goes through the server route
// handlers and the UI re-renders from GET /api/checkout/cart — it never computes
// the total itself. That's deliberate: the cart `total` is server-computed and
// carries the seeded silent bug (it sums unitPrice ignoring qty), while each
// `lineTotal` is correct. The browser-agent oracle drives this exact DOM
// (deterministic testids below) and catches the divergence.
//
// The server stamps each response with the active Sentry trace id (also on the
// `x-trace-id` header); we surface it subtly as `trace: <id>` to sell the
// Sentry tie-in.

import Link from "next/link";
import * as Sentry from "@sentry/nextjs";
import { useCallback, useEffect, useState } from "react";
import { Panel, Badge, Stat } from "@/app/_components/ui";
import { ProductCard } from "./_components/ProductCard";
import { CartPanel } from "./_components/CartPanel";
import { CATALOG, type Cart } from "./_components/types";

function recordCheckoutEvidence(cart: Cart, action: string): void {
  const expectedTotal = cart.items.reduce((sum, item) => sum + item.lineTotal, 0);
  const units = cart.items.reduce((sum, item) => sum + item.qty, 0);
  const evidence = {
    action,
    observed_total: cart.total,
    expected_total: expectedTotal,
    invariant_ok: cart.items.length === 0 || expectedTotal === cart.total,
    item_count: cart.items.length,
    units,
    trace_id: cart.traceId,
  };
  Sentry.addBreadcrumb({
    category: "checkout",
    level: "info",
    message: action,
    data: evidence,
  });
  Sentry.logger.info("bh.checkout.evidence", evidence);
  if (cart.items.length === 0 || expectedTotal === cart.total) return;
  Sentry.logger.error("bh.checkout.total_mismatch", evidence);
  Sentry.withScope((scope) => {
    scope.setTag("area", "checkout");
    scope.setTag("source", "checkout-browser");
    scope.setTag("traceId", cart.traceId);
    scope.setContext("checkout", {
      observedTotal: cart.total,
      expectedTotal,
      itemCount: cart.items.length,
      units: cart.items.reduce((sum, item) => sum + item.qty, 0),
    });
    scope.setFingerprint(["checkout-total-mismatch-browser"]);
    Sentry.captureMessage(
      `[checkout] browser saw total $${cart.total} but line items sum to $${expectedTotal}`,
      "error",
    );
  });
}

export default function CheckoutPage() {
  const [cart, setCart] = useState<Cart | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Pull the canonical cart from the server and re-render off it. */
  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/checkout/cart", { cache: "no-store" });
      if (!res.ok) throw new Error(`GET cart ${res.status}`);
      const data = (await res.json()) as Cart;
      recordCheckoutEvidence(data, "GET /api/checkout/cart");
      setCart(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed to load cart");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Initial cart load on mount. `refresh` only updates state inside its async
    // continuations (after the await), never synchronously in this effect body,
    // so it does not cause cascading renders — the rule is a false positive here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const addItem = useCallback(
    async (productId: string) => {
      setPending(true);
      try {
        const res = await fetch("/api/checkout/add", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ productId, qty: 1 }),
        });
        if (!res.ok) throw new Error(`POST add ${res.status}`);
        const data = (await res.json()) as Cart;
        recordCheckoutEvidence(data, `POST /api/checkout/add ${productId}`);
        setCart(data);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "failed to add item");
        // Reconcile against the server's source of truth on failure.
        await refresh();
      } finally {
        setPending(false);
      }
    },
    [refresh],
  );

  const reset = useCallback(async () => {
    setPending(true);
    try {
      const res = await fetch("/api/checkout/reset", { method: "POST" });
      if (!res.ok) throw new Error(`POST reset ${res.status}`);
      const data = (await res.json()) as Cart;
      recordCheckoutEvidence(data, "POST /api/checkout/reset");
      setCart(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed to reset cart");
      await refresh();
    } finally {
      setPending(false);
    }
  }, [refresh]);

  const currency = cart?.currency ?? "USD";
  const traceId = cart?.traceId;
  const lineCount = cart?.items.length ?? 0;
  const unitCount = cart?.items.reduce((n, i) => n + i.qty, 0) ?? 0;

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-10 sm:px-8 sm:py-14">
      {/* ── Header ───────────────────────────────────────────────────────── */}
      <header className="bh-rise flex flex-wrap items-center gap-2.5">
        <BloodhoundMark />
        <span className="font-mono text-[13px] font-semibold tracking-[0.2em] text-foreground">
          CANARY
        </span>
        <span className="font-mono text-[12px] text-muted">/ checkout</span>
        <span className="ml-1 inline-flex items-center gap-1.5 rounded-full border border-muted/30 bg-panel-2 px-2 py-0.5 font-mono text-[10px] text-muted">
          <span className="bh-pulse h-1.5 w-1.5 rounded-full bg-emerald" />
          TRACED
        </span>
        <Link
          href="/"
          className="ml-auto rounded-full border border-border bg-panel-2 px-3 py-1 font-mono text-[11px] text-muted transition-colors hover:border-accent/40 hover:text-foreground"
        >
          ← dashboard
        </Link>
      </header>

      <div className="bh-rise mt-7 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="max-w-xl text-2xl font-semibold leading-tight tracking-tight text-foreground sm:text-[2rem]">
            Sentry billing{" "}
            <span className="text-accent">checkout</span>
          </h1>
          <p className="mt-3 max-w-lg text-[14px] leading-relaxed text-muted">
            Add plans to the cart. Every line total is correct — but the order
            total is{" "}
            <span className="text-foreground">computed on the server</span>,
            and it&apos;s{" "}
            <span className="text-accent font-medium">silently wrong</span>. Nothing throws,
            so error monitoring stays green.
          </p>
        </div>
        <div className="grid grid-cols-3 gap-3 sm:w-auto">
          <Stat value={CATALOG.length} label="plans" tone="violet" />
          <Stat value={lineCount} label="lines" tone="neutral" />
          <Stat value={unitCount} label="units" tone="emerald" />
        </div>
      </div>

      {/* ── Storefront + cart grid ───────────────────────────────────────── */}
      <div className="mt-9 grid grid-cols-1 gap-5 lg:grid-cols-[1.6fr_1fr]">
        {/* Catalog */}
        <Panel label="catalog · sentry plans" accent="neutral">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {CATALOG.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                onAdd={addItem}
                pending={pending}
              />
            ))}
          </div>
        </Panel>

        {/* Cart / order summary */}
        <Panel label="order summary" accent="crimson" className="lg:sticky lg:top-6 self-start">
          <CartPanel
            cart={cart}
            currency={currency}
            onReset={reset}
            pending={pending}
            loading={loading}
          />
        </Panel>
      </div>

      {/* ── Footer: trace + status ───────────────────────────────────────── */}
      <footer className="mt-8 flex flex-col items-start gap-3 border-t border-border pt-5 text-[12px] text-muted sm:flex-row sm:items-center">
        <span className="inline-flex items-center gap-2">
          <Badge tone="neutral">sentry</Badge>
          <TraceLabel traceId={traceId} />
        </span>
        {error && (
          <span className="font-mono text-[11px] text-accent">
            error: {error}
          </span>
        )}
        <span className="font-mono text-[11px] text-muted sm:ml-auto">
          POST /api/checkout/add · GET cart · POST reset
        </span>
      </footer>
    </main>
  );
}

/** Subtle mono/muted trace id — sells the Sentry correlation tie-in. */
function TraceLabel({ traceId }: { traceId?: string }) {
  return (
    <span className="font-mono text-[11px] text-muted">
      trace:{" "}
      <span className="text-foreground/70">{traceId ?? "—"}</span>
    </span>
  );
}

/** Minimal bloodhound/scent mark — a paw-ish target glyph (clay, matches dashboard). */
function BloodhoundMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6 text-accent" fill="none" aria-hidden>
      <circle cx="12" cy="13" r="4.5" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="12" cy="13" r="1.4" fill="currentColor" />
      <circle cx="6.5" cy="7" r="1.5" fill="currentColor" opacity="0.7" />
      <circle cx="12" cy="4.5" r="1.5" fill="currentColor" opacity="0.7" />
      <circle cx="17.5" cy="7" r="1.5" fill="currentColor" opacity="0.7" />
    </svg>
  );
}
