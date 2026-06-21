/**
 * Trace data shapes for triage.
 *
 * When the browser oracle flags a silent bug, triage pulls the correlated Sentry
 * trace by `traceId` (Finding.traceId). Even though nothing *throws*, a
 * server-instrumented action still emits a transaction + spans — and the span
 * `data`/`measurements` are where the wrong computation is visible (e.g. a
 * `computeCartTotal` span showing subtotal=$10 for 2 items). That's the "real
 * trace to pull" the red-team required (validation risk #2).
 *
 * These are a normalized, triage-friendly projection of Sentry's
 * `events-trace` response — not a 1:1 mirror of the API.
 */

export interface TraceError {
  type?: string;
  value?: string;
  level?: string;
  /** span this error was attached to, if known. */
  spanId?: string;
}

export interface TraceSpan {
  spanId: string;
  parentSpanId?: string | null;
  /** Operation, e.g. "http.server", "function", "db.query". */
  op?: string;
  /** Human description, e.g. "POST /api/cart" or "computeCartTotal". */
  description?: string;
  /** Transaction name this span belongs to. */
  transaction?: string;
  /** Project/service slug — which service emitted it. */
  projectSlug?: string;
  /** Span status, e.g. "ok" | "internal_error". */
  status?: string;
  /** Epoch seconds (Sentry convention). */
  startTimestamp?: number;
  endTimestamp?: number;
  tags?: Record<string, string>;
  /**
   * Span data + measurements merged — the gold for root-causing a silent bug.
   * e.g. { "cart.itemCount": 2, "cart.subtotal": 10, "cart.expected": 20 }.
   */
  data?: Record<string, unknown>;
  errors?: TraceError[];
}

export interface TraceData {
  traceId: string;
  /** Flattened span tree (root-first order preserved where possible). */
  spans: TraceSpan[];
  /** All errors across the trace. EMPTY for a silent bug — that's expected. */
  errors: TraceError[];
}

/** Did anything actually throw on this trace? Silent bugs → false. */
export function traceHasErrors(trace: TraceData): boolean {
  return trace.errors.length > 0 || trace.spans.some((s) => (s.errors?.length ?? 0) > 0);
}

/** First span matching a predicate (depth/order as stored). */
export function findSpan(
  trace: TraceData,
  predicate: (s: TraceSpan) => boolean,
): TraceSpan | undefined {
  return trace.spans.find(predicate);
}

/** All spans whose op/description/transaction mention any of the keywords (case-insensitive). */
export function findSpansByKeyword(trace: TraceData, ...keywords: string[]): TraceSpan[] {
  const needles = keywords.map((k) => k.toLowerCase());
  return trace.spans.filter((s) => {
    const hay = `${s.op ?? ""} ${s.description ?? ""} ${s.transaction ?? ""}`.toLowerCase();
    return needles.some((n) => hay.includes(n));
  });
}

/**
 * Compact, deterministic text summary of a trace for the LLM judge (PR #3).
 * Stable ordering + rounded numbers so prompts are reproducible.
 */
export function summarizeTrace(trace: TraceData): string {
  const lines: string[] = [`trace ${trace.traceId} — ${trace.spans.length} span(s), ${trace.errors.length} error(s)`];
  for (const s of trace.spans) {
    const loc = [s.projectSlug, s.transaction].filter(Boolean).join(" / ");
    const head = `  • ${s.op ?? "span"}${s.description ? ` "${s.description}"` : ""}${loc ? ` [${loc}]` : ""}${s.status && s.status !== "ok" ? ` status=${s.status}` : ""}`;
    lines.push(head);
    if (s.data && Object.keys(s.data).length > 0) {
      for (const key of Object.keys(s.data).sort()) {
        lines.push(`      ${key} = ${formatValue(s.data[key])}`);
      }
    }
  }
  for (const e of trace.errors) {
    lines.push(`  ✗ error ${e.type ?? "?"}: ${e.value ?? ""}${e.level ? ` (${e.level})` : ""}`);
  }
  return lines.join("\n");
}

function formatValue(v: unknown): string {
  // Full precision on purpose: this summary feeds the judge, and the tool's whole
  // job is catching math errors — rounding $9.999 to "10.00" would mask a bug.
  // String(number) is already deterministic across runs.
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}
