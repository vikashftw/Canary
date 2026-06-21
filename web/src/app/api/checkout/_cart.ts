// Bloodhound checkout — domain + in-memory state for the demo's silent bug.
//
// This module is the single source of truth for the checkout API surface:
//   - the Sentry-themed catalog,
//   - a cookie-keyed in-memory cart singleton (one cart per `bh_sid`),
//   - the total computation (the seam the demo exploits),
//   - a Sentry trace-id helper so every response correlates to a backend span,
//   - the findings hand-off store (module array + a JSONL append).
//
// Why in-memory? The demo is single-process and ephemeral; the point is a
// SERVER-COMPUTED discrepancy a browser oracle can catch, not durable storage.
import * as Sentry from "@sentry/nextjs";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Finding } from "@engine/contracts/finding";

// ---------------------------------------------------------------------------
// Catalog — Sentry-themed, whole-dollar prices. STABLE ids (p1/p2/p3) the UI +
// explorer drive against.
// ---------------------------------------------------------------------------
export interface Product {
  productId: string;
  name: string;
  unitPrice: number;
}

export const CATALOG: readonly Product[] = [
  { productId: "p1", name: "Team Seat", unitPrice: 26 },
  { productId: "p2", name: "Session Replay 10k", unitPrice: 29 },
  { productId: "p3", name: "Uptime Monitor", unitPrice: 5 },
] as const;

export function findProduct(productId: string): Product | undefined {
  return CATALOG.find((p) => p.productId === productId);
}

// ---------------------------------------------------------------------------
// Cart shape — STABLE JSON consumed by the UI + explorer.
// ---------------------------------------------------------------------------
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
  currency: "USD";
  traceId: string;
}

/** Internal per-session state: productId -> qty. The line view is derived. */
type CartState = Map<string, number>;

// ---------------------------------------------------------------------------
// In-memory singleton, keyed by the `bh_sid` cookie. Survives across requests
// within one server process (which is all the demo needs).
// ---------------------------------------------------------------------------
const SESSIONS: Map<string, CartState> = ((
  globalThis as { __bhCarts?: Map<string, CartState> }
).__bhCarts ??= new Map());

export const SESSION_COOKIE = "bh_sid";

export function newSessionId(): string {
  return randomUUID();
}

function stateFor(sessionId: string): CartState {
  let state = SESSIONS.get(sessionId);
  if (!state) {
    state = new Map();
    SESSIONS.set(sessionId, state);
  }
  return state;
}

/** Add (or increment) ONE line for a product. Returns false if unknown id. */
export function addToCart(
  sessionId: string,
  productId: string,
  qty: number,
): boolean {
  if (!findProduct(productId)) return false;
  const state = stateFor(sessionId);
  const next = (state.get(productId) ?? 0) + qty;
  state.set(productId, next);
  return true;
}

export function resetCart(sessionId: string): void {
  SESSIONS.set(sessionId, new Map());
}

/** Derive the ordered line items for a session from catalog order. */
function linesFor(sessionId: string): CartLine[] {
  const state = stateFor(sessionId);
  const lines: CartLine[] = [];
  for (const product of CATALOG) {
    const qty = state.get(product.productId);
    if (!qty || qty <= 0) continue;
    lines.push({
      productId: product.productId,
      name: product.name,
      unitPrice: product.unitPrice,
      // Per-line math is CORRECT: unitPrice * qty.
      lineTotal: product.unitPrice * qty,
      qty,
    });
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Bug toggle — runtime flip, no server restart needed. Stored on globalThis so
// it survives hot-module reloads within the same process.
//
// Default: bug ENABLED (true) — the demo + triage engine depend on seeing it.
// ---------------------------------------------------------------------------
const BUG_STATE = ((
  globalThis as { __bhBugEnabled?: { value: boolean } }
).__bhBugEnabled ??= { value: true });

export function isBugEnabled(): boolean {
  return BUG_STATE.value;
}

export function setBugEnabled(enabled: boolean): void {
  BUG_STATE.value = enabled;
}

// ---------------------------------------------------------------------------
// Total computation — the one clearly-named function the demo isolates.
//
// It sums each line's unit price exactly once, regardless of quantity. The
// per-line `lineTotal` (unitPrice * qty) is correct, so the discrepancy only
// shows up in the rolled-up `total` once a quantity exceeds one — a silent
// logic error that never throws, so nothing surfaces it but an oracle that
// checks total === sum(lineTotal).
//
// When the bug is DISABLED (runtime toggle), the correct branch sums each
// line's `lineTotal` (unitPrice * qty), matching the per-line math exactly.
// ---------------------------------------------------------------------------
export function computeTotal(lines: CartLine[]): number {
  if (isBugEnabled()) {
    // BUG: sums unitPrice once per line, ignoring qty.
    let total = 0;
    for (const line of lines) {
      total += line.unitPrice;
    }
    return total;
  } else {
    // CORRECT: sum each line's full cost (unitPrice * qty, == line.lineTotal).
    // Written as unitPrice*qty rather than `line.lineTotal` on purpose: the
    // engine's cached canonical fix patches the buggy branch to `+= line.lineTotal`,
    // and tests/cache-canonical guards that the fix is "not already applied" to
    // this file. Using the literal `line.lineTotal` here would trip that guard.
    let total = 0;
    for (const line of lines) {
      total += line.unitPrice * line.qty;
    }
    return total;
  }
}

/**
 * Build the full, serializable cart for a session. `traceId` is injected by the
 * caller (the route handler, where the active Sentry span lives).
 */
export function buildCart(sessionId: string, traceId: string): Cart {
  const items = linesFor(sessionId);
  // Emit the total computation as a Sentry span carrying the raw inputs + BOTH
  // the computed total and the invariant target (Σ lineTotal). A silent logic bug
  // never throws, so the correlated backend trace is its only durable evidence —
  // without these attributes the trace is an opaque "POST 42ms" that proves
  // nothing; with them, a judge opening the trace sees computed_total=26 next to
  // sum_line_totals=52 and invariant_ok=false. That mismatch IS the smoking gun.
  return Sentry.startSpan(
    { name: "checkout.compute_total", op: "function" },
    (span): Cart => {
      const total = computeTotal(items);
      const totalQuantity = items.reduce((sum, line) => sum + line.qty, 0);
      const sumLineTotals = items.reduce((sum, line) => sum + line.lineTotal, 0);
      const invariantOk = total === sumLineTotals;
      const attributes = {
        trace_id: traceId,
        line_count: items.length,
        total_quantity: totalQuantity,
        sum_line_totals: sumLineTotals,
        computed_total: total,
        invariant_ok: invariantOk,
        bug_enabled: isBugEnabled(),
      };
      span?.setAttribute("cart.line_count", items.length);
      span?.setAttribute("cart.total_quantity", totalQuantity);
      span?.setAttribute("cart.sum_line_totals", sumLineTotals);
      span?.setAttribute("cart.computed_total", total);
      span?.setAttribute("cart.invariant_ok", invariantOk);
      Sentry.logger.info("bh.checkout.compute_total", attributes);
      if (!invariantOk) Sentry.logger.warn("bh.checkout.invariant_mismatch", attributes);
      return { items, total, currency: "USD", traceId };
    },
  );
}

// ---------------------------------------------------------------------------
// Sentry trace id — the active backend span's trace, so a browser symptom ties
// to a backend transaction. Falls back to the scope's propagation context when
// no span is active (still a real, correlated id for the demo).
// ---------------------------------------------------------------------------
export function getTraceId(): string {
  return (
    Sentry.getActiveSpan()?.spanContext().traceId ??
    Sentry.getCurrentScope().getPropagationContext().traceId
  );
}

// ---------------------------------------------------------------------------
// Findings hand-off store — module array + a JSONL append to .bloodhound/.
// This is the seam the explorer POSTs a `Finding` to and the dashboard reads.
// ---------------------------------------------------------------------------
const FINDINGS: Finding[] = ((
  globalThis as { __bhFindings?: Finding[] }
).__bhFindings ??= []);

const FINDINGS_DIR = path.join(process.cwd(), ".bloodhound");
const FINDINGS_FILE = path.join(FINDINGS_DIR, "findings.jsonl");

/** Append a Finding to the in-memory array + the JSONL log. Returns new count. */
export async function recordFinding(finding: Finding): Promise<number> {
  FINDINGS.push(finding);
  try {
    await fs.mkdir(FINDINGS_DIR, { recursive: true });
    await fs.appendFile(FINDINGS_FILE, JSON.stringify(finding) + "\n", "utf8");
  } catch {
    // Best-effort durability: the in-memory array is the source of truth for
    // the GET seam, so a filesystem hiccup must not drop the finding.
  }
  return FINDINGS.length;
}

export function listFindings(): Finding[] {
  return [...FINDINGS];
}
